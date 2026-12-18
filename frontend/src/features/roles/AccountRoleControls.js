import React from 'react';
import { useRoles } from './RoleContext';

/**
 * Role entries for the account menu: "Manage roles" for an Administrator of
 * the current access group, and "View as role" for anyone who is an
 * Administrator somewhere (a development aid; the backend enforces it).
 */
export default function AccountRoleControls({ accessGroup, onManageRoles }) {
  const roles = useRoles();
  if (!roles) return null;
  const canManage = Boolean(accessGroup) && roles.isActualAdmin(accessGroup);
  const current = roles.entryFor(accessGroup);
  return (
    <>
      {current && (
        <div className="account-menu-signed-in">
          Role in {accessGroup}: {roles.roleLabels[current.role] || current.role}
        </div>
      )}
      {canManage && (
        <button type="button" role="menuitem" className="account-menu-item" onClick={onManageRoles}>
          Manage roles
        </button>
      )}
      {roles.canSimulate && (
        <div className="account-menu-simulate">
          <label htmlFor="account-simulate-role">View as role</label>
          <select
            id="account-simulate-role"
            className="form-control"
            value={roles.simulatedRole || ''}
            onChange={(event) => roles.setSimulatedRole(event.target.value || null)}
          >
            <option value="">My role</option>
            {roles.roles.filter((role) => role !== 'administrator').map((role) => (
              <option key={role} value={role}>{roles.roleLabels[role] || role}</option>
            ))}
          </select>
        </div>
      )}
    </>
  );
}
