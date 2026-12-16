import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { applyImageChanges } from '../../api/metadataManager';
import useSelectionMetadata from './current/useSelectionMetadata';
import CurrentMetadataEditor from './edit/CurrentMetadataEditor';
import PreviewMetadata from './edit/PreviewMetadata';
import ShowPicker from './edit/ShowPicker';
import StagedList from './edit/StagedList';
import { changedKeys, changeRequest } from './edit/stagedChanges';
import HistoryPanel from './history/HistoryPanel';
import { conventionKeys } from './operations/operationModel';
import PreviewPanel from './preview/PreviewPanel';
import usePreview from './preview/usePreview';
import SelectionEditor from './selection/SelectionEditor';
import SelectionSummary from './selection/SelectionSummary';
import { ALL_IMAGES } from './selection/selectionTree';
import useSelectionCount from './selection/useSelectionCount';
import useMetadataKeys from './useMetadataKeys';
import './edit/edit.css';

const PREVIEW_DELAY_MS = 400;

function withoutView({ view_image_id: _view, ...request }) {
  return request;
}

/**
 * Image metadata, one column: select images; change values by double-clicking
 * them in Current metadata (each change is staged); check the Preview, which
 * is the metadata as it will be; confirm to write every staged change as one
 * version.
 */
export default function ImageScope({ projectId, projectConfiguration, canEdit }) {
  const keyListId = useId();
  const keys = useMetadataKeys(projectId);
  const [tree, setTree] = useState(ALL_IMAGES);
  const count = useSelectionCount(projectId, tree);
  const [imageId, setImageId] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [staged, setStaged] = useState([]);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState('');
  const [applied, setApplied] = useState('');
  const preview = usePreview(projectId);

  const sample = Array.isArray(count.result?.sample) ? count.result.sample : [];
  const matchedCount = Number(count.result?.matched) || 0;
  const activeId = sample.some((image) => image.id === imageId) ? imageId : '';
  const current = useSelectionMetadata(projectId, count.selection, activeId, refreshKey);
  const shownImage = current.result?.image || null;
  const view = { single: Boolean(shownImage), image: shownImage, matched: Number(current.result?.matched) || 0 };
  const proposalFilename = shownImage?.filename || sample[0]?.filename || '';

  const request = useMemo(() => {
    const body = changeRequest(count.selection, staged);
    return body && activeId ? { ...body, view_image_id: activeId } : body;
  }, [count.selection, staged, activeId]);
  const requestKey = request ? JSON.stringify(request) : '';
  const previewCurrent = Boolean(preview.request) && JSON.stringify(preview.request) === requestKey;

  const runPreview = useRef(preview.run);
  const resetPreview = useRef(preview.reset);
  runPreview.current = preview.run;
  resetPreview.current = preview.reset;
  useEffect(() => {
    if (!requestKey) {
      resetPreview.current();
      return undefined;
    }
    const timer = setTimeout(() => runPreview.current(JSON.parse(requestKey)), PREVIEW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [requestKey]);

  const touchedConvention = useMemo(() => {
    const reserved = conventionKeys(projectConfiguration);
    return [...changedKeys(staged)].filter((key) => reserved.has(key));
  }, [staged, projectConfiguration]);
  const summary = preview.result?.summary;
  const canConfirm = previewCurrent && !preview.stale && summary?.changed > 0 && !applying;

  const stage = (change) => {
    setApplied('');
    setApplyError('');
    setStaged((list) => [...list, change]);
  };
  const undo = () => setStaged((list) => list.slice(0, -1));

  const confirm = async () => {
    setApplying(true);
    setApplyError('');
    try {
      const result = await applyImageChanges(projectId, { ...withoutView(preview.request), token: preview.result.token });
      setApplied(`Recorded version ${result.batch.version}: ${result.changed} image(s) changed.`);
      setStaged([]);
      keys.reload();
      setRefreshKey((n) => n + 1);
    } catch (error) {
      setApplyError(error.message || 'The change failed.');
    } finally {
      setApplying(false);
    }
  };

  const afterHistoryChange = () => {
    keys.reload();
    setRefreshKey((n) => n + 1);
  };

  let currentBody;
  if (!count.selection) currentBody = <p className="muted" role="status">Fix the selection to see its metadata.</p>;
  else if (current.error) currentBody = <p className="error-message" role="alert">{current.error}</p>;
  else if (!current.result) currentBody = <p className="muted" role="status">Loading...</p>;
  else if (view.matched === 0) currentBody = <p className="muted" role="status">No images match the selection.</p>;
  else {
    currentBody = (
      <CurrentMetadataEditor result={current.result} view={view} canEdit={canEdit} keyListId={keyListId}
        proposalFilename={proposalFilename} stagedCount={staged.length} onStage={stage} onUndo={undo} />
    );
  }

  return (
    <div className="mm-scope-body mm-single">
      <datalist id={keyListId}>
        {keys.keys.map((entry) => <option key={entry.key} value={entry.key} />)}
      </datalist>
      <section className="mm-step" aria-labelledby="mm-step-select">
        <h3 id="mm-step-select">1. Select images</h3>
        {keys.error && <p className="error-message" role="alert">{keys.error}</p>}
        <SelectionEditor tree={tree} onChange={setTree} keys={keys.keys.map((entry) => entry.key)} />
        <SelectionSummary count={count} />
      </section>

      <section className="mm-step" aria-labelledby="mm-step-current" aria-busy={current.loading}>
        <h3 id="mm-step-current">2. Current metadata</h3>
        {!canEdit && (
          <p className="muted mm-readonly" role="note">
            Your role can view metadata but not change it. Ask an Engineer or Administrator to make changes.
          </p>
        )}
        <ShowPicker sample={sample} matched={matchedCount} value={activeId} onChange={setImageId} />
        {currentBody}
        <StagedList changes={staged} />
        {applied && staged.length === 0 && <p className="mm-success" role="status">{applied}</p>}
      </section>

      {canEdit && (
        <section className="mm-step" aria-labelledby="mm-step-preview">
          <h3 id="mm-step-preview">3. Preview</h3>
          {staged.length === 0 ? (
            <p className="muted">Stage a change above to see the metadata as it will be.</p>
          ) : (
            <>
              {preview.status === 'loading' && <p className="muted" role="status">Updating the preview...</p>}
              {preview.error && <p className="error-message" role="alert">{preview.error}</p>}
              {touchedConvention.length > 0 && (
                <p className="mm-note" role="note">
                  {touchedConvention.join(', ')} {touchedConvention.length === 1 ? 'is' : 'are'} used by the filename
                  convention or part hierarchy. Changing {touchedConvention.length === 1 ? 'it' : 'them'} can change how
                  images are grouped into parts.
                </p>
              )}
              {preview.result && previewCurrent && (
                <PreviewMetadata beforeKeys={current.result?.keys} afterKeys={preview.result.after_keys} view={view} />
              )}
              <div className="mm-actions mm-confirm">
                <button type="button" className="btn btn-primary" disabled={!canConfirm} onClick={confirm}>
                  {applying ? 'Applying...' : `Confirm and apply to ${summary?.changed ?? 0} image(s)`}
                </button>
                {previewCurrent && summary?.changed === 0 && <span className="muted">Nothing would change.</span>}
              </div>
              {applyError && <p className="error-message" role="alert">{applyError}</p>}
              {preview.result && (
                <details className="mm-preview-details">
                  <summary>Changes per image</summary>
                  <PreviewPanel preview={preview} />
                </details>
              )}
            </>
          )}
        </section>
      )}

      <HistoryPanel projectId={projectId} canEdit={canEdit} refreshKey={refreshKey} onChanged={afterHistoryChange} />
    </div>
  );
}
