const { test, expect } = require('@playwright/test');
const { mockInspectionWorkbenchRoutes } = require('../fixtures/inspectionWorkbenchMocks');
const { metadataBatch, mockMetadataManager } = require('../fixtures/metadataManagerMocks');
const { mockMyRoles } = require('../fixtures/roleMocks');

async function openManager(page, role, options = {}) {
  const { projectId } = await mockInspectionWorkbenchRoutes(page, { type: 'PT1', scenario: 'basic' });
  const mocks = await mockMetadataManager(page, options);
  await mockMyRoles(page, { groups: ['qa-team'], role });
  await page.goto(`/project/${projectId}?tab=project_data&dataTab=metadata`, { waitUntil: 'networkidle' });
  return mocks;
}

test.describe('Metadata Manager', () => {
  test('an Engineer edits a value in place, previews, confirms and sees the version', async ({ page }) => {
    const { requests } = await openManager(page, 'engineer');
    await expect(page.getByRole('heading', { name: 'Metadata Manager', level: 2 })).toBeVisible();
    await page.getByRole('button', { name: 'Advanced' }).click();
    await page.getByLabel('Selection as text').fill('filename ^= lot7');
    await expect(page.getByRole('status').filter({ hasText: 'images match' })).toContainText('2 of 3 images match');
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    await expect(undo).toBeDisabled();

    await page.getByRole('button', { name: 'grade value A' }).dblclick();
    await page.getByLabel('New value for grade').fill('X');
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Change grade' });
    await dialog.getByRole('button', { name: 'Selected images with grade = A (1)' }).click();
    await expect(page.getByRole('list', { name: 'Staged changes' }))
      .toContainText('Change grade from A to X (selected images where grade is A)');
    await expect(undo).toBeEnabled();

    const preview = page.getByLabel('Metadata after the changes');
    const grade = preview.getByRole('row', { name: /grade/ });
    await expect(grade).toContainText('changed');
    await expect(grade).toContainText('X');
    const operations = [{ op: 'set', key: 'grade', value: 'X', only: { type: 'metadata', key: 'grade', op: 'equals', value: 'A' } }];
    const previewBody = requests.filter((entry) => entry.path === 'preview').pop().body;
    expect(previewBody.operations).toEqual(operations);
    expect(previewBody.selection).toMatchObject({ type: 'filename', op: 'starts_with', value: 'lot7' });

    await page.getByRole('button', { name: 'Confirm and apply to 1 image(s)' }).click();
    await expect(page.getByText('Recorded version 1: 1 image(s) changed.')).toBeVisible();
    const apply = requests.find((entry) => entry.path === 'apply').body;
    expect(apply.token).toBe('preview-token-0001');
    expect(apply.operations).toEqual(operations);
    await expect(undo).toBeDisabled();
    const entry = page.getByRole('listitem', { name: 'Version 1' });
    await expect(entry).toContainText('set grade (where grade is A): 1 changed');
    await expect(entry.getByRole('button', { name: 'Revert this version' })).toBeVisible();
  });

  test('current metadata sits below the selection, by category, and one image can be shown', async ({ page }) => {
    const { requests } = await openManager(page, 'engineer');
    await expect(page.getByRole('table', { name: 'User supplied metadata' })).toContainText('grade');
    await expect(page.getByRole('table', { name: 'Derived metadata' })).toContainText('uint16');
    const selectBox = await page.getByRole('heading', { name: '1. Select images' }).boundingBox();
    const currentBox = await page.getByRole('heading', { name: '2. Current metadata' }).boundingBox();
    expect(currentBox.y).toBeGreaterThan(selectBox.y);
    expect(Math.abs(currentBox.x - selectBox.x)).toBeLessThan(4);

    await page.getByRole('button', { name: 'Advanced' }).click();
    await page.getByLabel('Selection as text').fill('filename ^= lot7');
    await expect(page.getByRole('table', { name: 'Derived metadata' })).not.toContainText('uint16');
    await page.getByLabel('Show').selectOption({ label: 'lot7_B_002.png' });
    await expect(page.getByText(/Changes apply to lot7_B_002\.png/)).toBeVisible();
    await page.getByText('Internal', { exact: true }).click();
    await expect(page.getByRole('table', { name: 'Internal metadata' })).toContainText('storage_status');

    await page.getByRole('button', { name: 'grade value B' }).dblclick();
    await page.getByLabel('New value for grade').fill('C');
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('list', { name: 'Staged changes' })).toContainText('(lot7_B_002.png)');
    await expect(page.getByLabel('Metadata after the changes').getByRole('row', { name: /grade/ })).toContainText('C');
    const preview = requests.filter((entry) => entry.path === 'preview').pop().body;
    expect(preview.view_image_id).toBe('img-2');
    expect(preview.operations[0].only).toEqual({ type: 'images', ids: ['img-2'] });
  });

  test('a project link to a locked project is refused per link', async ({ page }) => {
    await openManager(page, 'engineer');
    await page.getByRole('button', { name: 'Project metadata' }).click();
    await page.getByLabel('Kind of change').selectOption('link');
    await page.getByRole('button', { name: 'Add change' }).click();
    const picker = page.getByLabel('Project to link');
    await expect(picker.locator('option', { hasText: 'Inspection Workbench PT1' })).toHaveCount(0);
    await page.getByLabel('Relation').selectOption('parent');
    await picker.selectOption('proj-locked');
    await page.getByRole('button', { name: 'Preview changes' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Locked Lot is archived.' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm and apply' })).toBeDisabled();
  });

  test('a Viewer reads metadata and history but cannot change them', async ({ page }) => {
    await openManager(page, 'viewer', { history: [metadataBatch(1)] });
    await expect(page.getByRole('note').filter({ hasText: 'Your role can view metadata' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'grade value A' })).toHaveCount(0);
    const entry = page.getByRole('listitem', { name: 'Version 1' });
    await expect(entry).toBeVisible();
    await expect(entry.getByRole('button', { name: 'Revert this version' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Project metadata' }).click();
    await expect(page.getByRole('heading', { name: 'Current project metadata' })).toBeVisible();
    const pane = page.getByRole('complementary', { name: 'Current project metadata' });
    await expect(pane.getByRole('table', { name: 'User supplied metadata' })).toContainText('Acme');
    await expect(pane.getByText('No derived metadata.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add change' })).toHaveCount(0);
  });

  test('a Technologist has no Metadata Manager subtab', async ({ page }) => {
    await openManager(page, 'technologist');
    const subtabs = page.getByRole('tablist', { name: 'Project data sections' }).getByRole('tab');
    await expect(subtabs.first()).toBeVisible();
    await expect(subtabs.filter({ hasText: 'Metadata Manager' })).toHaveCount(0);
  });
});
