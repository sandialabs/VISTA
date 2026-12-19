const path = require('path');
const { test, expect } = require('@playwright/test');
const { mockInspectionWorkbenchRoutes } = require('../fixtures/inspectionWorkbenchMocks');

// Project configuration has no Filename Convention subtab and no UI
// Configuration subtab.
const screenshotPath = path.resolve(__dirname, '../../artifacts/project-configuration-subtabs.png');

const IMAGE_SUBTABS = ['General', 'Calibration', 'NCR Configuration'];

async function openConfigurationSubtabs(page, projectId) {
  await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Project Configuration' }).click();
  const subtabs = page.getByRole('tablist', { name: 'Configuration sections' });
  await expect(subtabs.getByRole('tab', { name: 'General' })).toBeVisible();
  return subtabs;
}

test('project configuration has no Filename Convention or UI Configuration subtab', async ({ page }) => {
  const { projectId } = await mockInspectionWorkbenchRoutes(page, { scenario: 'basic' });
  await page.setViewportSize({ width: 1440, height: 1100 });
  const subtabs = await openConfigurationSubtabs(page, projectId);

  await expect(subtabs.getByRole('tab')).toHaveText(IMAGE_SUBTABS);
  await expect(subtabs.getByRole('tab', { name: 'Filename Convention' })).toHaveCount(0);
  await expect(subtabs.getByRole('tab', { name: 'UI Configuration' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Sides' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Modalities' })).toHaveCount(0);
  await page.locator('.project-configuration-panel').screenshot({ path: screenshotPath });
});
