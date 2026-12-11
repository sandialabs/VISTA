import React, { useState } from 'react';

/**
 * Move a project to another access group (Administrators only). The project
 * lands at the root of the new group's dashboard, because folders belong to
 * one group. Only groups where the user may create projects are offered.
 */
export default function ChangeGroupDialog({ project, groups, onClose, onSubmit, busy = false }) {
  const options = (groups || []).filter((group) => group !== project.meta_group_id);
  const [target, setTarget] = useState(options[0] || '');
  const [error, setError] = useState('');

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!target) {
      setError('Choose an access group.');
      return;
    }
    const result = await onSubmit(target);
    if (result && result.error) setError(result.error);
  };

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="change-group-title">
      <div className="modal-content">
        <div className="modal-header">
          <h3 id="change-group-title">{`Change access group of "${project.name}"`}</h3>
          <button type="button" className="modal-close-btn" aria-label="Close" onClick={onClose}>&times;</button>
        </div>
        <form className="modal-body" onSubmit={handleSubmit}>
          <p>
            Current group: <strong>{project.meta_group_id}</strong>. Members of the new group get access,
            members of the current group lose it unless they belong to both. The project moves to the
            top level of the new group&apos;s dashboard.
          </p>
          {options.length === 0 ? (
            <p className="muted">You cannot create projects in any other access group.</p>
          ) : (
            <div className="form-group">
              <label htmlFor="change-group-target">New access group</label>
              <select
                id="change-group-target"
                className="form-control"
                value={target}
                onChange={(event) => { setTarget(event.target.value); setError(''); }}
              >
                {options.map((group) => <option key={group} value={group}>{group}</option>)}
              </select>
            </div>
          )}
          {error && <p className="error-message" role="alert">{error}</p>}
          <div className="modal-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={busy || options.length === 0}>
              Change group
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
