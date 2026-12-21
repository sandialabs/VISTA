const { test, expect } = require('@playwright/test');
const { API_REQUEST } = require('../fixtures/apiRoutes');
const { mockInspectionWorkbenchRoutes } = require('../fixtures/inspectionWorkbenchMocks');
const { mockMyRoles } = require('../fixtures/roleMocks');

const appUrl = process.env.E2E_BASE_URL || '/';
const GROUP = 'roles-group';
const PROJECT = {
  id: 'proj-roles',
  name: 'Role Project',
  meta_group_id: GROUP,
  project_type: 'PT1',
  folder_id: null,
  is_archived: false,
  archived_at: null,
  image_count: 0,
  part_count: 0,
  created_by: 'role-check@example.com',
  created_at: '2026-12-01T00:00:00Z',
  last_activity_at: '2026-12-01T00:00:00Z',
};

const EXPECTED_TABS = {
  administrator: ['Project Configuration', 'Project Data', 'Analyze', 'Inspection', 'Report'],
  engineer: ['Project Configuration', 'Project Data', 'Analyze', 'Inspection', 'Report'],
  technologist: ['Project Data', 'Analyze', 'Inspection', 'Report'],
  operator: ['Inspection'],
  viewer: ['Project Configuration', 'Project Data', 'Inspection', 'Report'],
};

function fulfillJson(route, body) {
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

async function mockDashboard(page, { project = null } = {}) {
  const projects = project ? [project] : [];
  const roleRequests = [];
  const changeRequests = [];
  await page.route(API_REQUEST, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/users/me') return fulfillJson(route, { email: 'role-check@example.com', groups: [GROUP] });
    if (path === '/api/users/me/groups' || path === '/api/users/me/access-groups') return fulfillJson(route, [GROUP]);
    if (path === '/api/projects/') return fulfillJson(route, projects);
    if (path === '/api/folders/tree') {
      return fulfillJson(route, { folders: [], root_project_count: projects.length, total_project_count: projects.length });
    }
    if (path === '/api/dashboard/items') {
      return fulfillJson(route, { folders: [], projects, total_projects: projects.length, total_folders: 0 });
    }
    if (path === `/api/metagroups/${GROUP}/roles`) {
      roleRequests.push(route.request().method());
      return fulfillJson(route, {
        meta_group_id: GROUP,
        default_role: 'engineer',
        membership_known: true,
        known_members: ['operator@example.com', 'seen@example.com'],
        assignments: [{
          meta_group_id: GROUP,
          user_email: 'operator@example.com',
          role: 'operator',
          assigned_by: 'role-check@example.com',
          assigned_at: '2026-12-01T12:00:00Z',
        }],
        history: [{
          meta_group_id: GROUP,
          user_email: 'operator@example.com',
          actor: 'role-check@example.com',
          from_role: null,
          to_role: 'operator',
          at: '2026-12-01T12:00:00Z',
        }],
      });
    }
    if (project && path === `/api/projects/${project.id}/change-group`) {
      changeRequests.push(route.request().postDataJSON());
      return fulfillJson(route, { ...project, meta_group_id: route.request().postDataJSON().meta_group_id });
    }
    return fulfillJson(route, {});
  });
  return { roleRequests, changeRequests };
}

test.describe('user roles', () => {
  for (const [role, tabs] of Object.entries(EXPECTED_TABS)) {
    test(`project tabs for ${role}`, async ({ page }) => {
      const { projectId } = await mockInspectionWorkbenchRoutes(page, { type: 'PT1', scenario: 'basic' });
      await mockMyRoles(page, { groups: ['qa-team'], role });
      await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });

      const tabList = page.getByRole('tablist', { name: 'Project sections' }).first().getByRole('tab');
      await expect(tabList).toHaveText(tabs);
      if (role === 'operator') {
        await expect(page.getByRole('tab', { name: 'Inspection' })).toHaveClass(/active/);
      }
    });
  }

  test('a Viewer cannot create projects or folders on the dashboard', async ({ page }) => {
    await mockDashboard(page);
    await mockMyRoles(page, { groups: [GROUP], role: 'viewer' });
    await page.goto(appUrl, { waitUntil: 'networkidle' });

    await expect(page.getByRole('button', { name: 'New Project' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'New Folder' })).toBeDisabled();

    await page.getByRole('button', { name: 'Account menu' }).click();
    await expect(page.getByText(`Role in ${GROUP}: Viewer`)).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Manage roles' })).toHaveCount(0);
    await expect(page.getByLabel('View as role')).toHaveCount(0);
  });

  test('an Administrator manages roles and views VISTA as another role', async ({ page }) => {
    const { roleRequests } = await mockDashboard(page);
    await mockMyRoles(page, { groups: [GROUP], role: 'administrator' });
    await page.goto(appUrl, { waitUntil: 'networkidle' });
    await expect(page.getByRole('button', { name: 'New Project' })).toBeEnabled();

    await page.getByRole('button', { name: 'Account menu' }).click();
    await expect(page.getByText(`Role in ${GROUP}: Administrator`)).toBeVisible();
    await page.getByRole('menuitem', { name: 'Manage roles' }).click();

    const panel = page.getByRole('dialog', { name: `Roles in ${GROUP}` });
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('table', { name: 'Assigned roles' })).toContainText('operator@example.com');
    await expect(panel.getByRole('button', { name: 'Remove role for operator@example.com' })).toBeVisible();
    expect(roleRequests).toContain('GET');
    const emailField = panel.getByLabel('User email');
    await emailField.fill('typo@example.com');
    await expect(panel.getByText('has not been seen in this group')).toBeVisible();
    await emailField.fill('seen@example.com');
    await expect(panel.getByText('has not been seen in this group')).toHaveCount(0);
    await panel.getByRole('button', { name: 'Close', exact: true }).first().click();

    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByLabel('View as role').selectOption('viewer');

    const banner = page.getByRole('status').filter({ hasText: 'Viewing VISTA as' });
    await expect(banner).toContainText('Viewer');
    await expect(page.getByRole('button', { name: 'New Project' })).toBeDisabled();

    await banner.getByRole('button', { name: 'Stop viewing as Viewer' }).click();
    await expect(banner).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'New Project' })).toBeEnabled();
  });

  test('only an Administrator can change a project\'s access group', async ({ page }) => {
    await mockDashboard(page, { project: PROJECT });
    await mockMyRoles(page, { groups: [GROUP], role: 'engineer' });
    await page.goto(appUrl, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Project options for Role Project' }).click();
    await expect(page.getByRole('menuitem', { name: 'Change access group...' })).toHaveCount(0);
  });

  test('an Administrator changes a project\'s access group', async ({ page }) => {
    const groups = [GROUP, 'other-group'];
    const { changeRequests } = await mockDashboard(page, { project: PROJECT });
    await page.route('**/api/users/me/access-groups', (route) => fulfillJson(route, groups));
    await mockMyRoles(page, { groups, role: 'administrator' });
    await page.goto(appUrl, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Project options for Role Project' }).click();
    await page.getByRole('menuitem', { name: 'Change access group...' }).click();
    const dialog = page.getByRole('dialog', { name: 'Change access group of "Role Project"' });
    await expect(dialog.getByLabel('New access group')).toHaveValue('other-group');
    await dialog.getByRole('button', { name: 'Change group' }).click();
    await expect(page.getByText('Moved "Role Project" to access group other-group.')).toBeVisible();
    expect(changeRequests).toEqual([{ meta_group_id: 'other-group' }]);
  });
});
