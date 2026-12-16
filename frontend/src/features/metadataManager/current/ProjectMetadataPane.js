import React, { useEffect, useId, useState } from 'react';
import { fetchProjectMetadata } from '../../../api/metadataManager';
import { CHILD_KEY, linkedIds, PARENT_KEY } from '../project/projectOperations';
import MetadataSections from './MetadataSections';

function useProjectMetadata(projectId, refreshKey) {
  const [state, setState] = useState({ result: null, error: '' });
  useEffect(() => {
    if (!projectId) return undefined;
    const controller = new AbortController();
    fetchProjectMetadata(projectId, { signal: controller.signal })
      .then((result) => setState({ result, error: '' }))
      .catch((error) => {
        if (controller.signal.aborted) return;
        setState({ result: null, error: error.message || 'Could not load the project metadata.' });
      });
    return () => controller.abort();
  }, [projectId, refreshKey]);
  return state;
}

/** Right pane of the project scope: links plus the project's metadata by category. */
export default function ProjectMetadataPane({ projectId, metadata, nameOf, refreshKey, namesError }) {
  const headingId = useId();
  const state = useProjectMetadata(projectId, refreshKey);
  const parents = linkedIds(metadata, PARENT_KEY);
  const children = linkedIds(metadata, CHILD_KEY);
  const entries = (state.result?.entries || []).map((entry) => ({
    key: entry.key,
    category: entry.category,
    content: (
      <span className="mm-current-text" title={entry.value}>
        {entry.value}{entry.truncated ? '...' : ''}
      </span>
    ),
  }));
  return (
    <aside className="mm-pane mm-pane-current" aria-labelledby={headingId}>
      <h3 id={headingId}>Current project metadata</h3>
      {namesError && <p className="error-message" role="alert">{namesError}</p>}
      <dl className="mm-project-links-current" aria-label="Project links">
        <div><dt>Parents</dt><dd>{parents.length ? parents.map(nameOf).join(', ') : <span className="muted">none</span>}</dd></div>
        <div><dt>Children</dt><dd>{children.length ? children.map(nameOf).join(', ') : <span className="muted">none</span>}</dd></div>
      </dl>
      {state.error && <p className="error-message" role="alert">{state.error}</p>}
      {!state.error && !state.result && <p className="muted" role="status">Loading...</p>}
      {state.result && <MetadataSections entries={entries} />}
    </aside>
  );
}
