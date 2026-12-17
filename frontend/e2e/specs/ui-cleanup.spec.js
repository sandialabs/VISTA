// End-user regression coverage for the UI cleanup: PT2 and PT3 (CT) retired
// (the only type is "Image" (PT1); legacy PT3 records render as Image
// projects), header share link and phase flow removed,
// Hotkeys / UI Configuration subtabs and several General sections removed,
// inspection hotkeys removed, and ui_sections no longer hides main tabs.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { mockInspectionWorkbenchRoutes } = require('../fixtures/inspectionWorkbenchMocks');
const { mockFullInspectionWorkflowRoutes } = require('../fixtures/fullInspectionWorkflowMocks');

const artifactDir = path.resolve(__dirname, '../../artifacts/ui-cleanup');
fs.mkdirSync(artifactDir, { recursive: true });
const shot = (name) => path.join(artifactDir, name);

// A legacy PT3 (CT) project renders exactly like an Image project.
const TYPE_LABELS = { PT1: 'Image', PT3: 'Image' };
const TYPE_TITLES = { PT1: 'Image (PT1)', PT3: 'Legacy CT (PT3) as Image' };
const MAIN_TABS = ['Project Configuration', 'Project Data', 'Analyze', 'Inspection', 'Report'];
const IMAGE_SUBTABS = ['General', 'Calibration', 'NCR Configuration'];
const EXPECTED_SUBTABS = { PT1: IMAGE_SUBTABS, PT3: IMAGE_SUBTABS };
const REMOVED_GENERAL_TEXT = [
  'Project Owner',
  'Current User',
  'Process Settings',
  'Serial Number Scheme',
  'Project Phase',
  'Default colormap',
  'Anomaly colormap',
  'Use grayscale base image',
  'Configure filename side and modality labels',
];

async function openProject(page, projectId) {
  await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
  await expect(page.getByRole('tablist', { name: 'Project sections' })).toBeVisible();
}

async function openConfiguration(page) {
  await page.getByRole('tablist', { name: 'Project sections' }).getByRole('tab', { name: 'Project Configuration' }).click();
  await expect(page.getByRole('heading', { name: 'Project Configuration' })).toBeVisible();
  return page.getByRole('tablist', { name: 'Configuration sections' });
}

test.describe('Dashboard project types', () => {
  test('create-project modal and type filter offer only Image (no CT)', async ({ page }) => {
    await mockFullInspectionWorkflowRoutes(page);
    await page.goto('/', { waitUntil: 'networkidle' });

    const typeFilter = page.getByRole('combobox', { name: 'Filter by project type' });
    await expect(typeFilter).toBeVisible();
    await expect(typeFilter.locator('option')).toHaveText(['All types', 'Image']);
    expect(await typeFilter.locator('option').evaluateAll((options) => options.map((o) => o.value)))
      .toEqual(['', 'PT1']);
    await page.screenshot({ path: shot('dashboard.png'), fullPage: true });

    await page.getByRole('button', { name: 'Create Your First Project' }).click();
    const typeSelect = page.getByLabel('Project Type *');
    await expect(typeSelect).toBeVisible();
    await expect(typeSelect.locator('option')).toHaveText(['Image']);
    expect(await typeSelect.locator('option').evaluateAll((options) => options.map((o) => o.value)))
      .toEqual(['PT1']);
    await expect(typeSelect).toHaveValue('PT1');
    await expect(typeSelect.locator('option', { hasText: /PT2|PT3|CT/ })).toHaveCount(0);
    await page.screenshot({ path: shot('create-project-modal.png'), fullPage: true });
  });
});

for (const type of ['PT1', 'PT3']) {
  const slug = type.toLowerCase();

  test.describe(`${TYPE_TITLES[type]} project UI cleanup`, () => {
    test(`header shows the type label without share link or phase flow (${type})`, async ({ page }) => {
      const { projectId } = await mockInspectionWorkbenchRoutes(page, { type, scenario: 'basic' });
      await openProject(page, projectId);

      const header = page.locator('header.project-header');
      await expect(header).toContainText(`Type: ${TYPE_LABELS[type]}`);
      await expect(header).not.toContainText(/Type:\s*PT\d/);
      await expect(header).not.toContainText('Type: CT');
      await expect(page.getByRole('button', { name: /Copy session link/i })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /Copy link/i })).toHaveCount(0);
      await expect(page.getByLabel('Project phase flow')).toHaveCount(0);
      await expect(header).not.toContainText('Data Ingestion');
      await expect(header).not.toContainText('Part Inspection');
      await expect(page.getByRole('tablist', { name: 'Project sections' }).getByRole('tab'))
        .toHaveText(MAIN_TABS);
      await page.screenshot({ path: shot(`project-header-${slug}.png`), fullPage: true });
    });

    test(`configuration subtabs and General content are cleaned up (${type})`, async ({ page }) => {
      const { projectId } = await mockInspectionWorkbenchRoutes(page, { type, scenario: 'basic' });
      await openProject(page, projectId);
      const subtabs = await openConfiguration(page);

      await expect(subtabs.getByRole('tab')).toHaveText(EXPECTED_SUBTABS[type]);
      await expect(subtabs.getByRole('tab', { name: 'Hotkeys' })).toHaveCount(0);
      await expect(subtabs.getByRole('tab', { name: 'UI Configuration' })).toHaveCount(0);
      await expect(subtabs.getByRole('tab', { name: 'General' })).toHaveAttribute('aria-selected', 'true');

      const configurationPanel = page.locator('section[aria-label="Project Configuration"]');
      const general = page.getByRole('tabpanel', { name: 'General configuration' });
      await expect(general).toBeVisible();
      for (const text of REMOVED_GENERAL_TEXT) {
        await expect(configurationPanel.getByText(text, { exact: false })).toHaveCount(0);
      }
      for (const heading of ['Access Group', 'Defect Types', 'Image Classes', 'Display Settings', 'Copy Configuration']) {
        await expect(general.getByRole('heading', { name: heading, exact: true })).toBeVisible();
      }
      await expect(general.getByLabel('Maximum inspection images per row')).toBeVisible();
      await expect(general.getByText('No General configuration sections are enabled')).toHaveCount(0);
      await expect(subtabs.getByRole('tab', { name: 'Filename Convention' })).toHaveCount(0);
      await page.screenshot({ path: shot(`config-general-${slug}.png`), fullPage: true });
    });

    test(`inspection workbench has no hotkeys (${type})`, async ({ page }) => {
      const { projectId, getParts } = await mockInspectionWorkbenchRoutes(page, { type, scenario: 'intermediate' });
      const partWrites = [];
      page.on('request', (request) => {
        const { pathname } = new URL(request.url());
        if (
          ['PATCH', 'PUT'].includes(request.method())
          && /\/api\/projects\/[^/]+\/parts\/[^/]+$/.test(pathname)
        ) {
          partWrites.push(`${request.method()} ${pathname}`);
        }
      });

      await openProject(page, projectId);
      await page.getByRole('tablist', { name: 'Project sections' }).getByRole('tab', { name: 'Inspection' }).click();
      const workbench = page.locator('section[aria-label="Inspection Workbench"]');
      await expect(workbench).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Housing Mid 1' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Pass', exact: true })).toBeVisible();
      await expect(page.getByTestId('inspection-layout-grid')).toBeVisible();
      await expect(page.getByTestId('mpr-panel')).toHaveCount(0);
      await expect(page.getByLabel('3D view')).toHaveCount(0);
      await page.waitForLoadState('networkidle');

      await expect(page.getByTestId('inspector-hotkey-hints')).toHaveCount(0);
      await expect(page.getByText('Hotkeys:', { exact: false })).toHaveCount(0);

      // Keys go to the document, not an input, as a user would press them.
      await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
      const reviewStatesBefore = getParts().map((part) => part.review_state);
      for (const key of ['a', 'r', 'h', 'A', 'R', 'H']) {
        await page.keyboard.press(key);
      }
      await page.waitForTimeout(750);
      expect(partWrites).toEqual([]);
      expect(getParts().map((part) => part.review_state)).toEqual(reviewStatesBefore);
      await expect(page.getByTestId('shortcut-help-panel')).toHaveCount(0);
      await expect(page.getByText('Shortcut help', { exact: false })).toHaveCount(0);
      await page.screenshot({ path: shot(`inspection-workbench-${slug}.png`), fullPage: true });
    });

    test(`legacy ui_sections and retired config keys do not hide tabs (${type})`, async ({ page }) => {
      const legacyConfiguration = {
        image_modalities: [{ id: 'visual', label: 'Visual', calibration_required: false }],
        part_views: [{ id: 'front', label: 'Front', required_modalities: ['visual'], source: 'manual' }],
        defect_types: [{ name: 'surface', color: '#ef4444', definition: '' }],
        ui_sections: {
          'main.analyze': false,
          'main.report': false,
          'main.project_data': false,
          'project_configuration.general': false,
          'project_data.summary': false,
          'inspection.ncr': false,
        },
        process_settings: {
          require_disposition_on_submit: true,
          configurable_hotkeys: { accept_classification: 'a', reject_classification: 'r', toggle_shortcut_help: 'h' },
        },
        phase_settings: { data_ingestion: { required_parts: 2 }, inspection: { required_annotations: 1 } },
        project_owner: { name: 'Legacy Owner', email: 'owner@example.com' },
        current_user: { name: 'Legacy User', email: 'user@example.com' },
        serial_number_scheme: { pattern: 'SN-####' },
        display_settings: {
          inspection_tile_max_columns: 8,
          default_colormap: 'magma',
          anomaly_colormap: 'viridis',
          grayscale_base_image: true,
        },
      };
      const { projectId, getSavedConfigurations } = await mockInspectionWorkbenchRoutes(page, {
        type,
        scenario: 'basic',
        mockConfiguration: legacyConfiguration,
      });
      await openProject(page, projectId);

      const mainTabs = page.getByRole('tablist', { name: 'Project sections' });
      await expect(mainTabs.getByRole('tab')).toHaveText(MAIN_TABS);
      for (const name of MAIN_TABS) {
        await expect(mainTabs.getByRole('tab', { name })).toBeVisible();
      }

      const subtabs = await openConfiguration(page);
      await expect(subtabs.getByRole('tab')).toHaveText(EXPECTED_SUBTABS[type]);
      await expect(page.getByRole('tabpanel', { name: 'General configuration' })).toBeVisible();
      const configurationPanel = page.locator('section[aria-label="Project Configuration"]');
      await expect(configurationPanel.getByText('Legacy Owner')).toHaveCount(0);
      await expect(configurationPanel.getByText('No Project Configuration sections are enabled')).toHaveCount(0);

      await mainTabs.getByRole('tab', { name: 'Project Data' }).click();
      await expect(page.getByTestId('project-data-summary')).toBeVisible();
      await mainTabs.getByRole('tab', { name: 'Analyze' }).click();
      await expect(mainTabs.getByRole('tab', { name: 'Analyze' })).toHaveAttribute('aria-selected', 'true');
      await mainTabs.getByRole('tab', { name: 'Report' }).click();
      await expect(mainTabs.getByRole('tab', { name: 'Report' })).toHaveAttribute('aria-selected', 'true');

      // Retired keys from the legacy config are not written back on save.
      await mainTabs.getByRole('tab', { name: 'Project Configuration' }).click();
      await page.getByLabel('Maximum inspection images per row').fill('7');
      await page.getByRole('button', { name: 'Save Configuration' }).click();
      await expect.poll(() => getSavedConfigurations().length).toBeGreaterThan(0);
      const saved = getSavedConfigurations().at(-1).payload.config;
      for (const key of ['ui_sections', 'process_settings', 'phase_settings', 'project_owner', 'current_user', 'serial_number_scheme']) {
        expect(saved).not.toHaveProperty(key);
      }
      expect(saved.display_settings).toEqual({ inspection_tile_max_columns: 7 });
    });
  });
}
