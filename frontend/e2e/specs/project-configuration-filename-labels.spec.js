const path = require('path');
const { test, expect } = require('@playwright/test');
const { mockInspectionWorkbenchRoutes } = require('../fixtures/inspectionWorkbenchMocks');

// Image (PT1) is the only project type. Its configuration has no Filename
// Convention subtab (that editor belonged to the removed CT type), no UI
// Configuration subtab, and no 3D view guide card.
const screenshotPath = path.resolve(__dirname, '../../artifacts/project-configuration-subtabs.png');

const IMAGE_SUBTABS = ['General', 'Calibration', 'NCR Configuration'];

// A configuration saved for a legacy CT project: it still carries the removed
// filename convention and 3D view guide settings.
const legacyCtConfiguration = {
  image_modalities: [{ id: 'visual', label: 'Visual', calibration_required: false }],
  part_views: [{ id: 'front', label: 'Front', required_modalities: ['visual'], source: 'manual' }],
  defect_types: [{ name: 'surface', color: '#ef4444', definition: '' }],
  display_settings: {
    inspection_tile_max_columns: 8,
    pt3_3d_guides: { crosshair_transparency_percent: 75, crosshair_line_width_px: 3.5 },
  },
  file_naming_scheme: {
    use_filename_convention: true,
    delimiter: '_',
    hierarchy_levels: [{ id: 'serial_number', label: 'Serial Number', abbreviation: 'S' }],
  },
};

async function openConfigurationSubtabs(page, projectId) {
  await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Project Configuration' }).click();
  const subtabs = page.getByRole('tablist', { name: 'Configuration sections' });
  await expect(subtabs.getByRole('tab', { name: 'General' })).toBeVisible();
  return subtabs;
}

test('Image (PT1) configuration has no Filename Convention, UI Configuration, or guide card', async ({ page }) => {
  const { projectId } = await mockInspectionWorkbenchRoutes(page, { type: 'PT1', scenario: 'basic' });
  await page.setViewportSize({ width: 1440, height: 1100 });
  const subtabs = await openConfigurationSubtabs(page, projectId);

  await expect(subtabs.getByRole('tab')).toHaveText(IMAGE_SUBTABS);
  await expect(subtabs.getByRole('tab', { name: 'Filename Convention' })).toHaveCount(0);
  await expect(subtabs.getByRole('tab', { name: 'UI Configuration' })).toHaveCount(0);
  await expect(page.getByTestId('pt3-guide-configuration-card')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Sides' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Modalities' })).toHaveCount(0);
  await page.locator('.project-configuration-panel').screenshot({ path: screenshotPath });
});

test('a legacy CT (PT3) project configures as an Image project and drops CT-only settings on save', async ({ page }) => {
  const { projectId, getSavedConfigurations } = await mockInspectionWorkbenchRoutes(page, {
    type: 'PT3',
    scenario: 'basic',
    mockConfiguration: legacyCtConfiguration,
  });
  const subtabs = await openConfigurationSubtabs(page, projectId);

  await expect(subtabs.getByRole('tab')).toHaveText(IMAGE_SUBTABS);
  await expect(page.getByText('Type: Image')).toBeVisible();
  await expect(page.getByText(/Type: CT/)).toHaveCount(0);

  await page.getByLabel('Maximum inspection images per row').fill('6');
  await page.getByRole('button', { name: 'Save Configuration' }).click();
  await expect(page.getByText('Configuration saved.')).toBeVisible();
  await expect.poll(() => getSavedConfigurations().length).toBeGreaterThan(0);
  getSavedConfigurations().forEach(({ payload }) => {
    expect(payload.config).not.toHaveProperty('file_naming_scheme');
    expect(payload.config.display_settings || {}).not.toHaveProperty('pt3_3d_guides');
  });
});
