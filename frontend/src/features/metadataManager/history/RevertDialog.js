import React, { useEffect, useState } from 'react';
import { applyRevert, previewRevert } from '../../../api/metadataManager';
import { DiffRow } from '../preview/PreviewPanel';
import VirtualList from '../preview/VirtualList';
import Modal from './Modal';

/**
 * Preview a revert, choose what to do with values edited since the change,
 * and confirm. `target` is {type: item|batch|version, ...}.
 */
export default function RevertDialog({ projectId, scope = 'image', target, title, onClose, onReverted }) {
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [policy, setPolicy] = useState('skip');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    previewRevert(projectId, { scope, target, limit: 100 })
      .then((result) => { if (active) setPreview(result); })
      .catch((err) => { if (active) setError(err.message || 'Could not preview the revert.'); });
    return () => { active = false; };
  }, [projectId, scope, target]);

  const confirm = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await applyRevert(projectId, { scope, target, token: preview.token, policy });
      onReverted(result);
    } catch (err) {
      setError(err.message || 'The revert failed.');
      setBusy(false);
    }
  };

  const summary = preview?.summary;
  const unit = scope === 'project' ? 'project' : 'image';
  const plural = (n) => `${unit}${n === 1 ? '' : 's'}`;
  return (
    <Modal title={title} titleId="mm-revert-title" onClose={onClose} wide>
      {!preview && !error && <p role="status">Preparing the revert...</p>}
      {error && <p className="error-message" role="alert">{error}</p>}
      {preview && (
        <>
          <p role="status">
            Restores {summary.changed} {plural(summary.changed)}
            {preview.batches.length > 0 ? ` (version${preview.batches.length === 1 ? '' : 's'} ${preview.batches.join(', ')})` : ''}.
            {preview.deleted > 0 ? ` ${preview.deleted} ${scope === 'project' ? 'project(s) that cannot be changed' : 'deleted image(s)'} will be skipped.` : ''}
          </p>
          {(preview.notes || []).length > 0 && (
            <ul className="mm-conflict" aria-label="Revert notes">
              {preview.notes.map((note) => <li key={note}>{note}</li>)}
            </ul>
          )}
          {summary.conflicts > 0 && (
            <fieldset className="mm-policy">
              <legend>
                {summary.conflicts} {plural(summary.conflicts)} {summary.conflicts === 1 ? 'has' : 'have'} values edited since this change.
              </legend>
              <label className="mm-inline-check">
                <input type="radio" name="mm-revert-policy" value="skip" checked={policy === 'skip'} onChange={() => setPolicy('skip')} />
                Skip edited values (keep the newer edits)
              </label>
              <label className="mm-inline-check">
                <input type="radio" name="mm-revert-policy" value="overwrite" checked={policy === 'overwrite'} onChange={() => setPolicy('overwrite')} />
                Overwrite them with the earlier values
              </label>
            </fieldset>
          )}
          {preview.items.length > 0 && (
            <VirtualList items={preview.items} height={260} label="Values the revert restores" renderRow={(item) => <DiffRow item={item} />} />
          )}
          {preview.item_total > preview.items.length && (
            <p className="muted">Showing the first {preview.items.length} of {preview.item_total} images.</p>
          )}
        </>
      )}
      <div className="modal-actions">
        <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="btn btn-primary" onClick={confirm}
          disabled={!preview || busy || summary.changed === 0}>
          {busy ? 'Reverting...' : 'Revert'}
        </button>
      </div>
    </Modal>
  );
}
