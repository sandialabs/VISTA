import React, { useCallback, useEffect, useState } from 'react';
import { fetchHistory } from '../../../api/metadataManager';
import BatchItems from './BatchItems';
import { describeBatch, formatWhen } from './describeBatch';
import ImageTimeline from './ImageTimeline';
import RevertDialog from './RevertDialog';
import './history.css';

/**
 * Recorded changes, newest first. Each version can be inspected, reverted
 * as a whole, reverted for one image, or used as the point to go back to.
 */
export default function HistoryPanel({ projectId, scope = 'image', canEdit, refreshKey, onChanged }) {
  const noun = scope === 'project' ? 'value' : 'image';
  const [state, setState] = useState({ batches: null, total: 0, error: '' });
  const [open, setOpen] = useState(null);
  const [revert, setRevert] = useState(null); // {target, title}
  const [timeline, setTimeline] = useState(null);
  const [message, setMessage] = useState('');
  const [reloads, setReloads] = useState(0);

  const load = useCallback(async () => {
    try {
      const page = await fetchHistory(projectId, { scope, limit: 50 });
      setState({ batches: page.batches, total: page.total, error: '' });
    } catch (err) {
      setState({ batches: [], total: 0, error: err.message || 'Could not load the history.' });
    }
  }, [projectId, scope]);
  useEffect(() => { load(); }, [load, refreshKey, reloads]);

  const handleReverted = (result) => {
    setRevert(null);
    setMessage(`Recorded version ${result.batch.version}: ${result.changed} ${noun}(s) restored`
      + `${result.skipped ? `, ${result.skipped} edited value(s) kept` : ''}.`);
    setReloads((n) => n + 1);
    if (onChanged) onChanged();
  };

  const own = (batch) => !batch.project_id || batch.project_id === String(projectId);
  const latest = state.batches?.find(own)?.version;
  return (
    <section className="mm-step" aria-labelledby="mm-history-title">
      <h3 id="mm-history-title">History</h3>
      {message && <p className="mm-success" role="status">{message}</p>}
      {state.error && <p className="error-message" role="alert">{state.error}</p>}
      {state.batches && state.batches.length === 0 && <p className="muted">No metadata changes recorded yet.</p>}
      {state.batches && state.batches.length > 0 && (
        <ol className="mm-history" aria-label="Recorded versions">
          {state.batches.map((batch) => (
            <li key={batch.id} className="mm-history-entry" aria-label={`Version ${batch.version}`}>
              <div className="mm-history-head">
                <strong>{own(batch) ? '' : `${batch.project_name || 'Linked project'} `}Version {batch.version}</strong>
                <span className="mm-history-what">{describeBatch(batch)}</span>
                {!own(batch) && <span className="mm-badge">Made in the linked project</span>}
                <span className="muted">{batch.actor}, {formatWhen(batch.at)}</span>
                {batch.reverted_by.length > 0 && (
                  <span className="mm-badge">Reverted by version {batch.reverted_by.join(', ')}</span>
                )}
              </div>
              <div className="mm-node-controls">
                <button type="button" className="btn btn-small btn-secondary" aria-expanded={open === batch.id}
                  onClick={() => setOpen(open === batch.id ? null : batch.id)}>
                  {open === batch.id ? 'Hide changes' : `Show changes (${batch.item_count})`}
                </button>
                {canEdit && batch.kind === 'change' && batch.reverted_by.length === 0 && (
                  <button type="button" className="btn btn-small btn-secondary"
                    onClick={() => setRevert({ target: { type: 'batch', batch_id: batch.id }, title: `Revert version ${batch.version}${own(batch) ? '' : ` of ${batch.project_name}`}` })}>
                    Revert this version
                  </button>
                )}
                {canEdit && own(batch) && batch.version !== latest && (
                  <button type="button" className="btn btn-small btn-secondary"
                    onClick={() => setRevert({ target: { type: 'version', version: batch.version }, title: `Go back to version ${batch.version}` })}>
                    Go back to this version
                  </button>
                )}
              </div>
              {open === batch.id && (
                <BatchItems projectId={projectId} scope={scope} batch={batch} canEdit={canEdit} refreshKey={reloads}
                  onTimeline={setTimeline}
                  onRevertItem={(item) => setRevert({
                    target: { type: 'item', item_id: item.id },
                    title: `Revert ${scope === 'project' ? `${item.project_name || item.filename} ${item.project_key}` : item.filename} in version ${batch.version}`,
                  })} />
              )}
            </li>
          ))}
        </ol>
      )}
      {canEdit && state.batches && state.batches.length > 0 && (
        <button type="button" className="btn btn-small btn-secondary"
          onClick={() => setRevert({ target: { type: 'version', version: 0 }, title: 'Undo every recorded change' })}>
          Undo every recorded change
        </button>
      )}
      {state.total > (state.batches?.length || 0) && (
        <p className="muted">Showing the latest {state.batches.length} of {state.total} versions.</p>
      )}
      {revert && (
        <RevertDialog projectId={projectId} scope={scope} target={revert.target} title={revert.title}
          onClose={() => setRevert(null)} onReverted={handleReverted} />
      )}
      {timeline && <ImageTimeline projectId={projectId} image={timeline} onClose={() => setTimeline(null)} />}
    </section>
  );
}
