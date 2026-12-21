import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { assignMetagroupRole, fetchMetagroupRoles, removeMetagroupRole } from '../../api/roles';
import './roles.css';

const DEFAULT_LABEL = 'Engineer (default)';
const HISTORY_LIMIT = 20;

function formatWhen(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}

function RoleSelect({ id, value, roles, roleLabels, onChange, disabled, label }) {
  return (
    <select
      id={id}
      className="form-control roles-select"
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
    >
      {roles.map((role) => <option key={role} value={role}>{roleLabels[role] || role}</option>)}
    </select>
  );
}

function AddAssignmentForm({ roles, roleLabels, busy, onAdd, knownMembers, membershipKnown }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('viewer');
  const submit = async (event) => {
    event.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) return;
    if (await onAdd(trimmed, role)) setEmail('');
  };
  const typed = email.trim().toLowerCase();
  const unknown = membershipKnown && typed && !knownMembers.includes(typed);
  return (
    <form className="roles-add" onSubmit={submit}>
      <label htmlFor="roles-add-email" className="sr-only">User email</label>
      <input
        id="roles-add-email"
        className="form-control"
        type="email"
        placeholder="user@example.com"
        list="roles-known-members"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
      <datalist id="roles-known-members">
        {knownMembers.map((member) => <option key={member} value={member} />)}
      </datalist>
      <RoleSelect
        id="roles-add-role"
        label="Role for new assignment"
        value={role}
        roles={roles}
        roleLabels={roleLabels}
        onChange={setRole}
        disabled={busy}
      />
      <button type="submit" className="btn btn-primary" disabled={busy || !email.trim()}>Assign</button>
      {unknown && (
        <p className="muted roles-add-warning" role="status">
          This address has not been seen in this group. Check the spelling; the role
          applies only once the user is a member.
        </p>
      )}
    </form>
  );
}

function RoleHistory({ history, roleLabels }) {
  if (!history.length) return <p className="muted">No role changes yet.</p>;
  const label = (role) => (role ? roleLabels[role] || role : DEFAULT_LABEL);
  return (
    <ul className="roles-history">
      {history.slice(0, HISTORY_LIMIT).map((entry) => (
        <li key={entry.id}>
          <span className="roles-history-when">{formatWhen(entry.at)}</span>
          {' '}
          {entry.actor} changed {entry.user_email} from {label(entry.from_role)} to {label(entry.to_role)}
        </li>
      ))}
    </ul>
  );
}

/**
 * Administrators assign and remove roles for one access group. Users with no
 * assigned role are Engineers; bootstrap Administrators come from the
 * deployment (ROLE_BOOTSTRAP_ADMINS) and are not listed.
 */
export default function RolesPanel({ groupId, roles, roleLabels, onClose, onChanged }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await fetchMetagroupRoles(groupId));
      setError('');
    } catch (err) {
      setError(err.message || 'Failed to load roles');
    }
  }, [groupId]);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (action) => {
    setBusy(true);
    try {
      setData(await action());
      setError('');
      onChanged?.();
      return true;
    } catch (err) {
      setError(err.message || 'Failed to update roles');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const assignments = data?.assignments || [];
  // Portal to the body: the account menu lives in the dark page header, whose
  // text color and stacking context would otherwise apply to the dialog.
  return createPortal((
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="roles-panel-title">
      <div className="modal-content roles-panel">
        <div className="modal-header">
          <h3 id="roles-panel-title">Roles in {groupId}</h3>
          <button type="button" className="modal-close-btn" aria-label="Close" onClick={onClose}>&times;</button>
        </div>
        <div className="modal-body">
          <p className="muted">
            Users without an assigned role are Engineers in this group. Administrators
            listed by the deployment (ROLE_BOOTSTRAP_ADMINS) are not shown here.
          </p>
          {error && <div className="alert alert-error" role="alert">{error}</div>}
          {!data && !error && <div className="loading-text" role="status">Loading roles...</div>}
          {data && (
            <>
              <table className="roles-table" aria-label="Assigned roles">
                <thead>
                  <tr><th scope="col">User</th><th scope="col">Role</th><th scope="col">Assigned</th><th scope="col"><span className="sr-only">Actions</span></th></tr>
                </thead>
                <tbody>
                  {assignments.length === 0 && (
                    <tr><td colSpan={4} className="muted">No assigned roles. Everyone is an Engineer.</td></tr>
                  )}
                  {assignments.map((entry) => (
                    <tr key={entry.id}>
                      <td>{entry.user_email}</td>
                      <td>
                        <RoleSelect
                          id={`role-${entry.id}`}
                          label={`Role for ${entry.user_email}`}
                          value={entry.role}
                          roles={roles}
                          roleLabels={roleLabels}
                          disabled={busy}
                          onChange={(role) => run(() => assignMetagroupRole(groupId, entry.user_email, role))}
                        />
                      </td>
                      <td className="muted">{entry.assigned_by} {formatWhen(entry.assigned_at)}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-small btn-secondary"
                          aria-label={`Remove role for ${entry.user_email}`}
                          disabled={busy}
                          onClick={() => run(() => removeMetagroupRole(groupId, entry.user_email))}
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <h4 className="roles-subheading">Assign a role</h4>
              <AddAssignmentForm
                roles={roles}
                roleLabels={roleLabels}
                busy={busy}
                knownMembers={data.known_members || []}
                membershipKnown={Boolean(data.membership_known)}
                onAdd={(email, role) => run(() => assignMetagroupRole(groupId, email, role))}
              />
              <h4 className="roles-subheading">Recent changes</h4>
              <RoleHistory history={data.history || []} roleLabels={roleLabels} />
            </>
          )}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  ), document.body);
}
