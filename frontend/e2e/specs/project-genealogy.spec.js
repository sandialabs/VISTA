const { test, expect } = require('@playwright/test');
const { mockInspectionWorkbenchRoutes } = require('../fixtures/inspectionWorkbenchMocks');
const { mockGenealogy } = require('../fixtures/genealogyMocks');
const { mockMyRoles } = require('../fixtures/roleMocks');

const SHOTS = process.env.GENEALOGY_SCREENSHOTS;

async function openGenealogy(page) {
  const { projectId } = await mockInspectionWorkbenchRoutes(page, { scenario: 'basic' });
  const mocks = await mockGenealogy(page);
  await mockMyRoles(page, { groups: ['qa-team'], role: 'engineer' });
  await page.goto(`/project/${projectId}?tab=project_data&dataTab=genealogy`, { waitUntil: 'networkidle' });
  return mocks;
}

async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test.describe('Project genealogy', () => {
  test('the Genealogy subtab draws the links five ways', async ({ page }) => {
    const { requests } = await openGenealogy(page);
    await expect(page.getByRole('tab', { name: 'Genealogy' })).toHaveAttribute('aria-selected', 'true');
    expect(requests[0]).toEqual({ id: 'proj-inspection', depth: 3 });
    await expect(page.getByText('1 link is recorded on one project only')).toBeVisible();

    const tree = page.getByRole('group', { name: 'Vertical genealogy tree' });
    await expect(tree.getByRole('button', { name: 'Casting lot A, ancestor' })).toBeVisible();
    await expect(tree.getByRole('button', { name: 'Restricted project, ancestor' })).toBeVisible();
    await expect(page.getByText('1 related project is not a direct ancestor')).toBeVisible();
    await expect(tree.getByText('Grandparents')).toBeVisible();
    await shot(page, '1-vertical');

    await page.getByRole('radio', { name: 'Horizontal tree' }).click();
    await expect(page.getByRole('group', { name: 'Horizontal genealogy tree' })).toBeVisible();
    await shot(page, '2-horizontal');

    await page.getByRole('radio', { name: 'Ego graph' }).click();
    const ego = page.getByRole('group', { name: 'Ego-centric genealogy graph' });
    await expect(ego.getByRole('button', { name: 'Sister assembly, other relative' })).toBeVisible();
    await shot(page, '3-ego');

    await page.getByRole('radio', { name: 'Outline' }).click();
    await expect(page.getByRole('tree', { name: 'Descendants' })).toContainText('Final assembly');
    await expect(page.getByRole('tree', { name: 'Descendants' })).toContainText('listed above');
    await shot(page, '4-outline');

    await page.getByRole('radio', { name: 'Link matrix' }).click();
    await expect(page.getByRole('table')).toBeVisible();
    await expect(page.getByLabel('Recorded only by the child')).toHaveCount(1);
    await shot(page, '5-matrix');

    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByRole('radio', { name: 'Link matrix' })).toHaveAttribute('aria-checked', 'true');
  });

  test('selecting a project shows its details and can re-center the graph', async ({ page }) => {
    const { requests } = await openGenealogy(page);
    await page.getByRole('group', { name: 'Vertical genealogy tree' }).getByRole('button', { name: 'Casting lot A, ancestor' }).click();
    const details = page.getByRole('complementary', { name: 'Selected project' });
    await expect(details.getByRole('heading', { name: 'Casting lot A' })).toBeVisible();
    await expect(details).toContainText('Parts');
    await expect(details.getByRole('link', { name: 'Open project' })).toHaveAttribute('href', '/project/lot-a?tab=project_data&dataTab=genealogy');
    await details.getByRole('button', { name: 'Center on this project' }).click();
    await expect.poll(() => requests.at(-1)).toEqual({ id: 'lot-a', depth: 3 });
    await expect(page.getByRole('combobox', { name: 'Center on' })).toHaveValue('lot-a');

    await page.getByRole('combobox', { name: 'Depth' }).selectOption('6');
    await expect.poll(() => requests.at(-1)).toEqual({ id: 'lot-a', depth: 6 });
  });
});
