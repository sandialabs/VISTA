import React, { useEffect, useState } from 'react';
import { fetchBatchItems } from '../../../api/metadataManager';
import { describeChange } from '../preview/PreviewPanel';
import VirtualList from '../preview/VirtualList';

/** The per-image changes of one batch, with per-image revert and timeline. */
export default function BatchItems({ projectId, scope = 'image', batch, canEdit, onRevertItem, onTimeline, refreshKey }) {
  const [state, setState] = useState({ items: null, total: 0, error: '' });
  useEffect(() => {
    let active = true;
    fetchBatchItems(projectId, batch.id)
      .then((result) => { if (active) setState({ items: result.items, total: result.total, error: '' }); })
      .catch((err) => { if (active) setState({ items: [], total: 0, error: err.message || 'Could not load the changes.' }); });
    return () => { active = false; };
  }, [projectId, batch.id, refreshKey]);

  if (state.error) return <p className="error-message" role="alert">{state.error}</p>;
  if (!state.items) return <p role="status">Loading changes...</p>;
  return (
    <div className="mm-batch-items">
      {state.total > state.items.length && <p className="muted">Showing the first {state.items.length} of {state.total} {scope === 'project' ? 'values' : 'images'}.</p>}
      <VirtualList
        items={state.items.map((item) => ({ ...item, key: item.id }))}
        height={240}
        rowHeight={38}
        label={`Changes in version ${batch.version}`}
        renderRow={(item) => (
          <div className="mm-diff-row">
            <span className="mm-diff-file" title={item.filename}>
              {scope === 'project' ? item.project_name || item.filename : item.filename}
            </span>
            <span className="mm-diff-changes" title={Object.entries(item.changes).map(([k, c]) => describeChange(k, c)).join('; ')}>
              {Object.entries(item.changes).map(([k, c]) => describeChange(k, c)).join('; ')}
            </span>
            {item.reverted && <span className="mm-badge">Reverted</span>}
            {scope === 'image' && (
              <button type="button" className="btn btn-small btn-secondary"
                aria-label={`History of ${item.filename}`}
                onClick={() => onTimeline({ id: item.image_id, filename: item.filename })}>
                History
              </button>
            )}
            {canEdit && batch.kind === 'change' && !item.reverted && (
              <button type="button" className="btn btn-small btn-secondary" aria-label={`Revert ${scope === 'project' ? `${item.project_name || item.filename} ${item.project_key}` : item.filename}`}
                onClick={() => onRevertItem(item)}>
                Revert
              </button>
            )}
          </div>
        )}
      />
    </div>
  );
}
