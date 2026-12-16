import { CAP } from '../capabilities';

const ROLE_CAPABILITIES = {
  administrator: Object.values(CAP),
  engineer: Object.values(CAP).filter((cap) => ![
    CAP.PROJECT_DELETE, CAP.PROJECT_CHANGE_GROUP, CAP.ROLES_MANAGE, CAP.ROLES_SIMULATE,
  ].includes(cap)),
  technologist: [
    CAP.PROJECT_VIEW, CAP.PROJECT_CREATE, CAP.DATA_UPLOAD, CAP.INSPECTION_VIEW,
    CAP.INSPECTION_WORK, CAP.ANNOTATIONS_DELETE, CAP.REVIEWS_RESET, CAP.REPORTING_VIEW,
  ],
  operator: [CAP.PROJECT_VIEW, CAP.INSPECTION_VIEW, CAP.INSPECTION_WORK],
  viewer: [
    CAP.PROJECT_VIEW, CAP.CONFIG_VIEW, CAP.METADATA_VIEW, CAP.INSPECTION_VIEW, CAP.REPORTING_VIEW,
  ],
};

// A /api/me/roles body giving `role` in every group, like the debug backend
// (where the mock user is an Administrator).
export function rolesResponse(groups, role = 'administrator', { actualRole = role, email = 'test@example.com' } = {}) {
  return {
    email,
    default_role: 'engineer',
    roles: ['administrator', 'engineer', 'technologist', 'operator', 'viewer'],
    role_labels: {
      administrator: 'Administrator',
      engineer: 'Engineer',
      technologist: 'Technologist',
      operator: 'Operator',
      viewer: 'Viewer',
    },
    simulated_role: role === actualRole ? null : role,
    metagroups: (groups || []).map((group) => ({
      meta_group_id: group,
      role,
      actual_role: actualRole,
      simulated: role !== actualRole,
      source: 'debug',
      capabilities: [...ROLE_CAPABILITIES[role]].sort(),
    })),
  };
}
