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
  test('an Engineer selects images, previews, confirms and sees the version', async ({ page }) => {
    const { requests } = await openManager(page, 'engineer');
    await expect(page.getByRole('heading', { name: 'Metadata Manager', level: 2 })).toBeVisible();
    await page.getByRole('button', { name: 'Advanced' }).click();
    await page.getByLabel('Selection as text').fill('filename ^= lot7 AND key:grade exists');
    await expect(page.getByRole('status').filter({ hasText: 'images match' })).toContainText('2 of 3 images match');

    await page.getByRole('button', { name: 'Add change' }).click();
    const change = page.getByRole('listitem', { name: 'Change 1: Set a value' });
    await change.getByLabel('Key', { exact: true }).fill('reviewed');
    await change.getByLabel('Value type').selectOption('boolean');
    await page.getByRole('button', { name: 'Preview changes' }).click();
    await expect(page.getByLabel('Preview summary')).toContainText('Images changed2');
    const preview = requests.filter((entry) => entry.path === 'preview').pop();
    expect(preview.body.selection).toEqual({
      type: 'and',
      children: [
        { type: 'filename', op: 'starts_with', value: 'lot7' },
        { type: 'metadata', key: 'grade', op: 'exists' },
      ],
    });
    expect(preview.body.operations).toEqual([{ op: 'set', key: 'reviewed', value: true }]);

    await page.getByRole('button', { name: 'Confirm and apply to 2 image(s)' }).click();
    await expect(page.getByText('Recorded version 1: 2 image(s) changed.')).toBeVisible();
    expect(requests.find((entry) => entry.path === 'apply').body.token).toBe('preview-token-0001');
    const entry = page.getByRole('listitem', { name: 'Version 1' });
    await expect(entry).toContainText('set reviewed: 2 changed');
    await expect(entry.getByRole('button', { name: 'Revert this version' })).toBeVisible();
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
    await expect(page.getByRole('button', { name: 'Add change' })).toHaveCount(0);
    const entry = page.getByRole('listitem', { name: 'Version 1' });
    await expect(entry).toBeVisible();
    await expect(entry.getByRole('button', { name: 'Revert this version' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Project metadata' }).click();
    await expect(page.getByRole('heading', { name: 'Current project metadata' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add change' })).toHaveCount(0);
  });

  test('a Technologist has no Metadata Manager subtab', async ({ page }) => {
    await openManager(page, 'technologist');
    const subtabs = page.getByRole('tablist', { name: 'Project data sections' }).getByRole('tab');
    await expect(subtabs.first()).toBeVisible();
    await expect(subtabs.filter({ hasText: 'Metadata Manager' })).toHaveCount(0);
  });
});
