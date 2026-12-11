const path = require('path');
const { test, expect } = require('@playwright/test');
const { mockInspectionWorkbenchRoutes } = require('../fixtures/inspectionWorkbenchMocks');

// The per-project "3D View Guides" configuration (UI Configuration subtab) was
// retired. PT3 viewers now always use the fixed defaults from
// src/utils/pt3GuideSettings.js: crosshair 50% transparent at 1.25px, plane
// outlines 0% transparent at 1.25px.
const screenshotPath = path.resolve(
  __dirname,
  '../../artifacts/pt3-3d-guide-defaults.png',
);

// A legacy stored configuration that still carries the retired guide settings.
const legacyGuideConfiguration = {
  image_modalities: [{ id: 'visual', label: 'Visual', calibration_required: false }],
  part_views: [{ id: 'front', label: 'Front', required_modalities: ['visual'], source: 'manual' }],
  defect_types: [{ name: 'surface', color: '#ef4444', definition: '' }],
  display_settings: {
    inspection_tile_max_columns: 8,
    pt3_3d_guides: {
      crosshair_transparency_percent: 75,
      crosshair_line_width_px: 3.5,
      plane_outline_transparency_percent: 40,
      plane_outline_line_width_px: 5,
    },
  },
};

test('PT3 configuration has no UI Configuration subtab or 3D View Guides card', async ({ page }) => {
  const { projectId } = await mockInspectionWorkbenchRoutes(page, {
    type: 'PT3',
    scenario: 'advanced',
    mockConfiguration: legacyGuideConfiguration,
  });

  await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Project Configuration' }).click();
  await expect(page.getByRole('heading', { name: 'Project Configuration' })).toBeVisible();

  const subtabs = page.getByRole('tablist', { name: 'Configuration sections' });
  await expect(subtabs.getByRole('tab', { name: 'General' })).toBeVisible();
  await expect(subtabs.getByRole('tab', { name: 'UI Configuration' })).toHaveCount(0);

  const configurationPanel = page.locator('section[aria-label="Project Configuration"]');
  await expect(configurationPanel.getByText('3D View Guides')).toHaveCount(0);
  await expect(page.getByTestId('pt3-guide-configuration-card')).toHaveCount(0);
  await expect(page.getByTestId('pt3-guide-preview')).toHaveCount(0);
  await expect(page.getByLabel('Crosshair transparency')).toHaveCount(0);
  await expect(page.getByLabel('Plane outline line width')).toHaveCount(0);

  // Walk every remaining subtab: none of them hosts the guide controls.
  const tabNames = await subtabs.getByRole('tab').allTextContents();
  for (const name of tabNames) {
    await subtabs.getByRole('tab', { name: name.trim(), exact: true }).click();
    await expect(page.getByTestId('pt3-guide-configuration-card')).toHaveCount(0);
    await expect(configurationPanel.getByText('3D View Guides')).toHaveCount(0);
  }
});

test('PT3 3D view renders guides with the fixed default appearance', async ({ page }) => {
  const { projectId } = await mockInspectionWorkbenchRoutes(page, {
    type: 'PT3',
    scenario: 'advanced',
    mockConfiguration: legacyGuideConfiguration,
  });

  await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Inspection' }).click();
  await expect(page.getByTestId('mpr-panel')).toBeVisible();
  await expect(page.getByLabel('3D view')).toHaveValue('orientation');

  const volumeModel = page.getByTestId('mpr-pane-3d').locator('.mpr-volume-model');
  await expect(volumeModel).toBeVisible();
  const guideVars = await volumeModel.evaluate((element) => {
    const read = (name) => element.style.getPropertyValue(name).trim();
    return {
      crosshairOpacity: read('--pt3-crosshair-opacity'),
      crosshairWidth: read('--pt3-crosshair-line-width'),
      planeOpacity: read('--pt3-plane-outline-opacity'),
      planeWidth: read('--pt3-plane-outline-line-width'),
    };
  });
  // The retired stored values (75%/3.5px, 40%/5px) are ignored.
  expect(guideVars).toEqual({
    crosshairOpacity: '0.5',
    crosshairWidth: '1.25px',
    planeOpacity: '1',
    planeWidth: '1.25px',
  });
  await page.getByTestId('mpr-pane-3d').screenshot({ path: screenshotPath });
});

test('Image (PT1) configuration has no UI Configuration subtab or guide card', async ({ page }) => {
  const { projectId } = await mockInspectionWorkbenchRoutes(page, { type: 'PT1', scenario: 'basic' });
  await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Project Configuration' }).click();
  const subtabs = page.getByRole('tablist', { name: 'Configuration sections' });
  await expect(subtabs.getByRole('tab', { name: 'General' })).toBeVisible();
  await expect(subtabs.getByRole('tab', { name: 'UI Configuration' })).toHaveCount(0);
  await expect(page.getByTestId('pt3-guide-configuration-card')).toHaveCount(0);
});
