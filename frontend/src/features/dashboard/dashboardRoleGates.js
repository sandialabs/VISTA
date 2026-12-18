import { CAP } from '../roles/capabilities';

const ROLE_DENIED = {
  [CAP.PROJECT_CREATE]: 'Your role in this group cannot create projects.',
  [CAP.PROJECT_EDIT]: 'Your role in this group cannot edit projects or folders.',
  [CAP.PROJECT_DELETE]: 'Only an Administrator of this group can delete.',
};

// Returns `can(groupId, capability)`; outside a RoleProvider everything is allowed.
export function makeGroupCan(roles) {
  return (groupId, capability) => !roles || roles.can(groupId, capability);
}

export function roleDeniedReason(capability) {
  return ROLE_DENIED[capability] || 'Your role in this group does not allow this action.';
}

// Gray out a dashboard menu action the role cannot use, keeping it visible.
// An action already disabled for another reason keeps that reason.
function gate(action, allowed, capability) {
  if (allowed || action.disabled) return action;
  return { ...action, disabled: true, title: roleDeniedReason(capability) };
}

const EDIT_LABELS = new Set(['Edit', 'Rename / Edit', 'Move to...', 'Archive', 'Unarchive']);

// Apply the role's capabilities to a row's "..." menu actions.
export function gateRowActions(actions, groupId, can) {
  return actions.map((action) => {
    if (!action) return action;
    if (action.label.startsWith('Delete')) {
      return gate(action, can(groupId, CAP.PROJECT_DELETE), CAP.PROJECT_DELETE);
    }
    if (EDIT_LABELS.has(action.label)) {
      return gate(action, can(groupId, CAP.PROJECT_EDIT), CAP.PROJECT_EDIT);
    }
    return action;
  });
}

// Props for a toolbar button that needs `capability` in `groupId`.
export function gatedButtonProps(groupId, can, capability, { disabled = false, title = '' } = {}) {
  const allowed = can(groupId, capability);
  return {
    disabled: disabled || !allowed,
    title: allowed ? title : roleDeniedReason(capability),
  };
}
