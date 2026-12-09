import React, { useEffect, useState } from 'react';
import { fetchImageTimeline } from '../../../api/metadataManager';
import { describeChange } from '../preview/PreviewPanel';
import { formatWhen } from './describeBatch';
import Modal from './Modal';

/** Every recorded change of one image, newest first. */
export default function ImageTimeline({ projectId, image, onClose }) {
  const [state, setState] = useState({ items: null, error: '' });
  useEffect(() => {
    let active = true;
    fetchImageTimeline(projectId, image.id)
      .then((result) => { if (active) setState({ items: result.items, error: '' }); })
      .catch((err) => { if (active) setState({ items: [], error: err.message || 'Could not load the timeline.' }); });
    return () => { active = false; };
  }, [projectId, image.id]);

  return (
    <Modal title={`History of ${image.filename}`} titleId="mm-timeline-title" onClose={onClose}>
      {state.error && <p className="error-message" role="alert">{state.error}</p>}
      {!state.items && <p role="status">Loading...</p>}
      {state.items && state.items.length === 0 && <p className="muted">No recorded changes.</p>}
      {state.items && state.items.length > 0 && (
        <ol className="mm-timeline">
          {state.items.map((item) => (
            <li key={item.id}>
              <div className="mm-timeline-head">
                <strong>Version {item.batch_version}</strong>
                <span>{item.batch_kind === 'revert' ? 'Revert' : 'Change'}</span>
                <span className="muted">{item.actor}, {formatWhen(item.at)}</span>
                {item.reverted && <span className="mm-badge">Reverted</span>}
              </div>
              <ul>
                {Object.entries(item.changes).map(([key, change]) => <li key={key}>{describeChange(key, change)}</li>)}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </Modal>
  );
}
