// Builds /api/me/roles bodies for Playwright specs and installs a route that
// answers them, honoring the X-Simulate-Role header like the backend does
// (simulation applies only when the actual role is Administrator).
const ROLE_LABELS = {
  administrator: 'Administrator',
  engineer: 'Engineer',
  technologist: 'Technologist',
  operator: 'Operator',
  viewer: 'Viewer',
};

const ALL = [
  'project.view', 'project.create', 'project.edit', 'project.delete', 'project.change_group',
  'roles.manage', 'roles.simulate', 'config.view', 'config.edit', 'data.upload', 'data.unload',
  'metadata.view', 'metadata.manager', 'inspection.view', 'inspection.work',
  'annotations.delete', 'reviews.reset', 'reporting.view',
];
const ADMIN_ONLY = ['project.delete', 'project.change_group', 'roles.manage', 'roles.simulate'];

const ROLE_CAPABILITIES = {
  administrator: ALL,
  engineer: ALL.filter((cap) => !ADMIN_ONLY.includes(cap)),
  technologist: [
    'project.view', 'project.create', 'data.upload', 'inspection.view', 'inspection.work',
    'annotations.delete', 'reviews.reset', 'reporting.view',
  ],
  operator: ['project.view', 'inspection.view', 'inspection.work'],
  viewer: ['project.view', 'config.view', 'metadata.view', 'inspection.view', 'reporting.view'],
};

function rolesBody(groups, actualRole, simulatedRole) {
  const simulated = actualRole === 'administrator' && simulatedRole && ROLE_CAPABILITIES[simulatedRole]
    ? simulatedRole
    : null;
  const role = simulated || actualRole;
  return {
    email: 'role-check@example.com',
    default_role: 'engineer',
    roles: Object.keys(ROLE_LABELS),
    role_labels: ROLE_LABELS,
    simulated_role: simulated,
    metagroups: groups.map((group) => ({
      meta_group_id: group,
      role,
      actual_role: actualRole,
      simulated: Boolean(simulated),
      source: 'assigned',
      capabilities: [...ROLE_CAPABILITIES[role]].sort(),
    })),
  };
}

// Register after any catch-all API mock: Playwright tries the newest route first.
async function mockMyRoles(page, { groups, role }) {
  await page.route('**/api/me/roles', (route) => {
    const header = route.request().headers()['x-simulate-role'];
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(rolesBody(groups, role, header)),
    });
  });
}

module.exports = { ROLE_CAPABILITIES, mockMyRoles, rolesBody };
