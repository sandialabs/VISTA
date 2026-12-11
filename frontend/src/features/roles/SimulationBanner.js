import React from 'react';
import { useRoles } from './RoleContext';
import './roles.css';

/**
 * Shown on every page while an Administrator previews VISTA as another role.
 * The backend enforces the previewed role, so actions are limited to it.
 */
export default function SimulationBanner() {
  const roles = useRoles();
  if (!roles?.simulatedRole) return null;
  const label = roles.roleLabels[roles.simulatedRole] || roles.simulatedRole;
  return (
    <div className="role-simulation-banner" role="status">
      <span>
        Viewing VISTA as <strong>{label}</strong>. You can only do what that role can do.
      </span>
      <button type="button" className="btn btn-small btn-secondary" onClick={() => roles.setSimulatedRole(null)}>
        Stop viewing as {label}
      </button>
    </div>
  );
}
