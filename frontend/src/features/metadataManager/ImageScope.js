import React, { useId, useMemo, useState } from 'react';
import OperationsEditor from './operations/OperationsEditor';
import HistoryPanel from './history/HistoryPanel';
import { conventionKeys, operationKeys, operationProblems, toRequestOperation } from './operations/operationModel';
import PreviewPanel from './preview/PreviewPanel';
import usePreview from './preview/usePreview';
import SelectionEditor from './selection/SelectionEditor';
import SelectionSummary from './selection/SelectionSummary';
import { ALL_IMAGES } from './selection/selectionTree';
import { applyImageChanges } from '../../api/metadataManager';
import useSelectionCount from './selection/useSelectionCount';
import useMetadataKeys from './useMetadataKeys';

/** Image metadata: select images, add changes, preview them. */
export default function ImageScope({ projectId, projectConfiguration, canEdit }) {
  const keyListId = useId();
  const keys = useMetadataKeys(projectId);
  const [tree, setTree] = useState(ALL_IMAGES);
  const [operations, setOperations] = useState([]);
  const count = useSelectionCount(projectId, tree);
  const preview = usePreview(projectId);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState('');
  const [applied, setApplied] = useState('');
  const [historyKey, setHistoryKey] = useState(0);

  const problems = [...count.problems, ...operations.flatMap(operationProblems)];
  const request = useMemo(() => (count.selection && operations.length
    ? { selection: count.selection, operations: operations.map(toRequestOperation) }
    : null), [count.selection, operations]);
  const requestKey = request ? JSON.stringify(request) : '';
  const previewCurrent = Boolean(preview.request) && JSON.stringify(preview.request) === requestKey;
  const touchedConvention = useMemo(() => {
    const reserved = conventionKeys(projectConfiguration);
    return [...operationKeys(operations)].filter((key) => reserved.has(key));
  }, [operations, projectConfiguration]);
  const sampleFilename = count.result?.sample?.[0]?.filename || '';
  const canConfirm = previewCurrent && !preview.stale && preview.result?.summary.changed > 0 && !applying;

  const afterChange = () => {
    keys.reload();
    setHistoryKey((n) => n + 1);
  };

  const confirm = async () => {
    setApplying(true);
    setApplyError('');
    try {
      const result = await applyImageChanges(projectId, { ...preview.request, token: preview.result.token });
      setApplied(`Recorded version ${result.batch.version}: ${result.changed} image(s) changed.`);
      preview.reset();
      setOperations([]);
      afterChange();
    } catch (error) {
      setApplyError(error.message || 'The change failed.');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="mm-scope-body">
      <datalist id={keyListId}>
        {keys.keys.map((entry) => <option key={entry.key} value={entry.key} />)}
      </datalist>
      <section className="mm-step" aria-labelledby="mm-step-select">
        <h3 id="mm-step-select">1. Select images</h3>
        {keys.error && <p className="error-message" role="alert">{keys.error}</p>}
        <SelectionEditor tree={tree} onChange={setTree} keys={keys.keys.map((entry) => entry.key)} />
        <SelectionSummary count={count} />
      </section>

      {!canEdit && (
        <p className="muted mm-readonly" role="note">
          Your role can view metadata but not change it. Ask an Engineer or Administrator to make changes.
        </p>
      )}

      {canEdit && (
        <>
          <section className="mm-step" aria-labelledby="mm-step-changes">
            <h3 id="mm-step-changes">2. Add changes</h3>
            <OperationsEditor operations={operations} onChange={setOperations} keyListId={keyListId}
              sampleFilename={sampleFilename} fileNamingScheme={projectConfiguration?.file_naming_scheme} />
            {touchedConvention.length > 0 && (
              <p className="mm-note" role="note">
                {touchedConvention.join(', ')} {touchedConvention.length === 1 ? 'is' : 'are'} used by the filename
                convention or part hierarchy. Changing {touchedConvention.length === 1 ? 'it' : 'them'} can change how
                images are grouped into parts.
              </p>
            )}
          </section>

          <section className="mm-step" aria-labelledby="mm-step-preview">
            <h3 id="mm-step-preview">3. Preview</h3>
            {problems.length > 0 && operations.length > 0 && <p className="muted" role="status">{problems[0]}</p>}
            <div className="mm-actions">
              <button type="button" className="btn btn-primary" disabled={!request || problems.length > 0 || preview.status === 'loading'}
                onClick={() => preview.run(request)}>
                {preview.status === 'loading' ? 'Previewing...' : 'Preview changes'}
              </button>
              {preview.result && !previewCurrent && (
                <span className="muted" role="status">The selection or changes were edited; preview again.</span>
              )}
            </div>
            {preview.error && <p className="error-message" role="alert">{preview.error}</p>}
            {applied && !preview.result && <p className="mm-success" role="status">{applied}</p>}
            <PreviewPanel preview={preview} />
            {preview.result && (
              <div className="mm-actions mm-confirm">
                <button type="button" className="btn btn-primary" disabled={!canConfirm} onClick={confirm}>
                  {applying ? 'Applying...' : `Confirm and apply to ${preview.result.summary.changed} image(s)`}
                </button>
                {preview.result.summary.changed === 0 && <span className="muted">Nothing would change.</span>}
              </div>
            )}
            {applyError && <p className="error-message" role="alert">{applyError}</p>}
          </section>
        </>
      )}

      <HistoryPanel projectId={projectId} canEdit={canEdit} refreshKey={historyKey} onChanged={afterChange} />
    </div>
  );
}
