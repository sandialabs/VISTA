import React, { useId, useMemo, useState } from 'react';
import ProjectDataMetadataTab from '../../../components/ProjectDataMetadataTab';
import { applyProjectChanges, previewProjectChanges } from '../../../api/metadataManager';
import HistoryPanel from '../history/HistoryPanel';
import ProjectOperationsEditor from './ProjectOperationsEditor';
import ProjectPreviewPanel from './ProjectPreviewPanel';
import {
  CHILD_KEY, duplicateLinkProblems, LINK_KEYS, linkedIds, PARENT_KEY, projectOperationProblems, toProjectRequestOperation,
} from './projectOperations';
import useProjectNames from './useProjectNames';
import './project.css';

function show(value) {
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

function CurrentMetadata({ metadata, nameOf }) {
  const entries = Object.entries(metadata || {}).filter(([key]) => !LINK_KEYS.has(key)).sort(([a], [b]) => a.localeCompare(b));
  const parents = linkedIds(metadata, PARENT_KEY);
  const children = linkedIds(metadata, CHILD_KEY);
  return (
    <div className="mm-project-current">
      <dl className="mm-project-links-current" aria-label="Project links">
        <div><dt>Parents</dt><dd>{parents.length ? parents.map(nameOf).join(', ') : <span className="muted">none</span>}</dd></div>
        <div><dt>Children</dt><dd>{children.length ? children.map(nameOf).join(', ') : <span className="muted">none</span>}</dd></div>
      </dl>
      {entries.length === 0 ? <p className="muted">This project has no other metadata keys.</p> : (
        <table className="mm-key-totals" aria-label="Project metadata">
          <thead><tr><th scope="col">Key</th><th scope="col">Value</th></tr></thead>
          <tbody>
            {entries.map(([key, value]) => (
              <tr key={key}><td>{key}</td><td className="mm-project-value" title={show(value)}>{show(value)}</td></tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Project metadata: current values and links, changes, preview, history. */
export default function ProjectScope({ projectId, metadata, parts, canEdit, onAssociationsChanged, setError }) {
  const keyListId = useId();
  const projects = useProjectNames();
  const [operations, setOperations] = useState([]);
  const [preview, setPreview] = useState(null); // {request, result}
  const [status, setStatus] = useState('');
  const [error, setPreviewError] = useState('');
  const [applied, setApplied] = useState('');
  const [historyKey, setHistoryKey] = useState(0);

  const problems = [...operations.flatMap(projectOperationProblems), ...duplicateLinkProblems(operations)];
  const request = useMemo(() => (operations.length ? { operations: operations.map(toProjectRequestOperation) } : null), [operations]);
  const current = Boolean(preview) && JSON.stringify(preview.request) === JSON.stringify(request);
  const result = preview?.result;
  const changeCount = result ? result.changes.length + result.linked_changes.length : 0;

  const reloadMetadata = () => {
    setHistoryKey((n) => n + 1);
    if (onAssociationsChanged) onAssociationsChanged();
  };

  const runPreview = async () => {
    setStatus('previewing');
    setPreviewError('');
    setApplied('');
    try {
      setPreview({ request, result: await previewProjectChanges(projectId, request) });
    } catch (err) {
      setPreviewError(err.message || 'The preview failed.');
    } finally {
      setStatus('');
    }
  };

  const confirm = async () => {
    setStatus('applying');
    setPreviewError('');
    try {
      const applyResult = await applyProjectChanges(projectId, { ...preview.request, token: result.token });
      const linked = applyResult.batch.summary?.linked_projects?.length || 0;
      setApplied(`Recorded version ${applyResult.batch.version}: ${applyResult.changed} value(s) changed`
        + `${linked ? `, including ${linked} linked project(s)` : ''}.`);
      setPreview(null);
      setOperations([]);
      reloadMetadata();
    } catch (err) {
      setPreviewError(err.message || 'The change failed.');
    } finally {
      setStatus('');
    }
  };

  const keys = Object.keys(metadata || {}).filter((key) => !LINK_KEYS.has(key));
  return (
    <div className="mm-scope-body">
      <datalist id={keyListId}>{keys.map((key) => <option key={key} value={key} />)}</datalist>
      <section className="mm-step" aria-labelledby="mm-project-current">
        <h3 id="mm-project-current">Current project metadata</h3>
        {projects.error && <p className="error-message" role="alert">{projects.error}</p>}
        <CurrentMetadata metadata={metadata} nameOf={projects.nameOf} />
      </section>

      {!canEdit && (
        <p className="muted mm-readonly" role="note">
          Your role can view metadata but not change it. Ask an Engineer or Administrator to make changes.
        </p>
      )}

      {canEdit && (
        <>
          <section className="mm-step" aria-labelledby="mm-project-changes">
            <h3 id="mm-project-changes">1. Add changes</h3>
            <ProjectOperationsEditor operations={operations} onChange={setOperations} keyListId={keyListId}
              projectId={projectId} metadata={metadata} projects={projects.projects} nameOf={projects.nameOf} />
            <p className="muted">Links are reciprocal: linking a parent also lists this project as that project's child.</p>
          </section>
          <section className="mm-step" aria-labelledby="mm-project-preview">
            <h3 id="mm-project-preview">2. Preview</h3>
            {problems.length > 0 && <p className="muted" role="status">{problems[0]}</p>}
            <div className="mm-actions">
              <button type="button" className="btn btn-primary" disabled={!request || problems.length > 0 || Boolean(status)}
                onClick={runPreview}>
                {status === 'previewing' ? 'Previewing...' : 'Preview changes'}
              </button>
              {preview && !current && <span className="muted" role="status">The changes were edited; preview again.</span>}
            </div>
            {applied && !preview && <p className="mm-success" role="status">{applied}</p>}
            <ProjectPreviewPanel result={result} nameOf={projects.nameOf} />
            {result && (
              <div className="mm-actions mm-confirm">
                <button type="button" className="btn btn-primary" onClick={confirm}
                  disabled={!current || result.blocking || changeCount === 0 || Boolean(status)}>
                  {status === 'applying' ? 'Applying...' : 'Confirm and apply'}
                </button>
                {changeCount === 0 && !result.blocking && <span className="muted">Nothing would change.</span>}
              </div>
            )}
            {error && <p className="error-message" role="alert">{error}</p>}
          </section>
        </>
      )}

      <HistoryPanel projectId={projectId} scope="project" canEdit={canEdit} refreshKey={historyKey} onChanged={reloadMetadata} />

      <section className="mm-step" aria-labelledby="mm-part-associations">
        <h3 id="mm-part-associations">Metadata sources for parts</h3>
        <ProjectDataMetadataTab projectId={projectId} metadata={metadata} parts={parts}
          onAssociationsChanged={onAssociationsChanged} setError={setError} />
      </section>
    </div>
  );
}
