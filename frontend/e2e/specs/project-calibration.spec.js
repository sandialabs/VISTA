const path = require('path');
const { test, expect } = require('@playwright/test');
const { mockInspectionWorkbenchRoutes } = require('../fixtures/inspectionWorkbenchMocks');

const artifact = (name) => path.resolve(__dirname, `../../artifacts/${name}`);

const opticalImageId = 'calibration-optical-1000';
const acousticImageId = 'calibration-acoustic-1000';
const opticalFilename = 'coupon_front_optical.svg';
const acousticFilename = 'coupon_front_acoustic.svg';
const svgFor = (label) => `
  <svg xmlns="http://www.w3.org/2000/svg" width="1000" height="500" viewBox="0 0 1000 500">
    <rect width="1000" height="500" fill="#e2e8f0"/>
    <path d="M0 250H1000M500 0V500" stroke="#64748b" stroke-width="4"/>
    <circle cx="250" cy="250" r="18" fill="#0f766e"/>
    <circle cx="750" cy="250" r="18" fill="#0f766e"/>
    <text x="500" y="80" text-anchor="middle" font-family="sans-serif" font-size="34" fill="#0f172a">
      ${label}: 500 px span
    </text>
  </svg>
`;

async function setupProject(page, { configuration } = {}) {
  const mockPart = {
    id: 'part-calibration-001',
    batch_id: 'batch-basic',
    serial_number: 'SN-CAL-001',
    display_name: 'Calibration Coupon',
    review_state: 'unreviewed',
    metadata: {
      configured_views: ['front'],
      modalities: ['optical', 'acoustic'],
      source_images: [
        { filename: opticalFilename, image_id: opticalImageId, side: 'front', modality: 'optical' },
        { filename: acousticFilename, image_id: acousticImageId, side: 'front', modality: 'acoustic' },
      ],
    },
  };
  const mocks = await mockInspectionWorkbenchRoutes(page, {
    type: 'PT2',
    scenario: 'basic',
    images: [
      { id: opticalImageId, filename: opticalFilename, size: 1000, metadata: { modality: 'optical', view: 'front' } },
      { id: acousticImageId, filename: acousticFilename, size: 1000, metadata: { modality: 'Acoustic', view: 'front' } },
    ],
    mockParts: [mockPart],
    ...(configuration ? { mockConfiguration: configuration } : {}),
  });
  for (const [imageId, label] of [[opticalImageId, 'optical'], [acousticImageId, 'acoustic']]) {
    // eslint-disable-next-line no-await-in-loop
    await page.route(`**/api/images/${imageId}/content`, (route) => route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: svgFor(label),
    }));
  }
  return { ...mocks, mockPart };
}

async function waitForImage(image) {
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((element) => ({
    complete: element.complete,
    naturalWidth: element.naturalWidth,
  }))).toEqual({ complete: true, naturalWidth: 1000 });
}

async function drawTileLine(page, image) {
  await waitForImage(image);
  await image.scrollIntoViewIfNeeded();
  const box = await image.boundingBox();
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.5, { steps: 8 });
  await page.mouse.up();
}

const baseConfiguration = {
  image_modalities: [
    { id: 'optical', label: 'Optical', calibration_required: false },
    { id: 'acoustic', label: 'Acoustic', calibration_required: false },
  ],
  part_views: [{ id: 'front', label: 'Front', required_modalities: ['optical'], source: 'manual' }],
  defect_types: [{ name: 'surface', color: '#ef4444', definition: '' }],
  process_settings: {
    require_disposition_on_submit: true,
    require_measurement_for_critical: false,
    require_second_reviewer_for_reject: false,
    configurable_hotkeys: { accept_classification: 'a', reject_classification: 'r', toggle_shortcut_help: 'h' },
  },
  display_settings: { default_colormap: 'grayscale', anomaly_colormap: 'viridis', grayscale_base_image: true },
};

test.describe('Project calibration: simple and advanced', () => {
  test('configures per-modality calibrations, measures with each, and blocks conflicts', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const { projectId, getAnnotations, getSavedConfigurations, mockPart } = await setupProject(page, {
      configuration: baseConfiguration,
    });

    await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
    await page.getByRole('tab', { name: 'Project Configuration' }).click();
    // Project Calibration has its own Calibration subtab, not part of General.
    await expect(page.locator('#configuration-general-panel')).toBeVisible();
    await expect(page.locator('.project-calibration-card')).toHaveCount(0);
    await page.getByRole('tab', { name: 'Calibration', exact: true }).click();
    const card = page.locator('.project-calibration-card');
    await expect(card).toBeVisible();
    await expect(card.getByText('NOT SET', { exact: true })).toBeVisible();
    await expect(card.getByRole('heading', { name: /Advanced Calibration/ })).toBeVisible();
    await page.locator('#configuration-calibration-panel')
      .screenshot({ path: artifact('project-calibration-tab-empty.png') });

    // Simple calibration: 1 in = 254 px (10 px/mm) is the fallback.
    await page.getByLabel('Project calibration unit').selectOption('inches');
    await page.getByLabel('Pixels per inch', { exact: true }).fill('254');
    // The scale is applied (and autosaved) once the user finishes typing.
    await page.getByLabel('Pixels per inch', { exact: true }).press('Enter');
    await expect(card.getByText('1 in = 254 px')).toBeVisible();

    await card.getByRole('button', { name: 'Add Calibration' }).click();
    // Every metadata key on the project's images is offered, with nothing preselected.
    await expect(card.getByLabel('Calibration 1 metadata key')).toHaveValue('');
    expect(await card.getByLabel('Calibration 1 metadata key').locator('option').allInnerTexts())
      .toEqual(['Select a metadata key', 'modality', 'view']);
    await card.getByLabel('Calibration 1 metadata key').selectOption('modality');
    await card.getByLabel('Calibration 1 metadata value').selectOption('optical');
    await card.getByLabel('Calibration 1 pixels per millimeter').fill('8');
    await expect(card.getByTestId('advanced-calibration-rule-1')).toContainText('1 image matched');

    await card.getByRole('button', { name: 'Add Calibration' }).click();
    await card.getByLabel('Calibration 2 unit').selectOption('inches');
    await card.getByLabel('Calibration 2 metadata key').selectOption('modality');
    await card.getByLabel('Calibration 2 metadata value').selectOption('Acoustic');
    await card.getByLabel('Calibration 2 pixels per inch').fill('101.6');
    await expect(card.getByTestId('advanced-calibration-rule-2')).toContainText('1 image matched');

    // A third rule that also matches the optical image is a conflict.
    await card.getByRole('button', { name: 'Add Calibration' }).click();
    await card.getByLabel('Calibration 3 metadata key').selectOption('view');
    await card.getByLabel('Calibration 3 metadata value').selectOption('front');
    await card.getByLabel('Calibration 3 pixels per millimeter').fill('3');
    await expect(card.getByText(/2 images match more than one/)).toBeVisible();
    await expect(card.getByText('CONFLICT', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save Configuration' })).toBeDisabled();
    const savesDuringConflict = getSavedConfigurations().length;
    await page.waitForTimeout(900);
    expect(getSavedConfigurations().length).toBe(savesDuringConflict);
    await card.screenshot({ path: artifact('project-calibration-conflict.png') });

    await card.getByRole('button', { name: 'Remove Calibration 3' }).click();
    await expect(card.getByText(/match more than one/)).toHaveCount(0);
    await page.getByRole('button', { name: 'Save Configuration' }).click();
    await expect.poll(() => getSavedConfigurations().at(-1)?.payload.config.calibration?.rules?.length).toBe(2);
    const savedCalibration = getSavedConfigurations().at(-1).payload.config.calibration;
    expect(savedCalibration).toEqual(expect.objectContaining({ pixels_per_mm: 10, unit: 'inches' }));
    expect(savedCalibration.rules).toEqual([
      expect.objectContaining({ metadata_key: 'modality', metadata_value: 'optical', pixels_per_mm: 8, unit: 'mm' }),
      expect.objectContaining({ metadata_key: 'modality', metadata_value: 'Acoustic', pixels_per_mm: 4, unit: 'inches' }),
    ]);
    await card.evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await card.screenshot({ path: artifact('project-calibration-configuration.png') });

    // Inspection: each image uses the calibration for its modality.
    await page.getByRole('tab', { name: 'Inspection' }).click();
    const workbench = page.locator('section[aria-label="Inspection Workbench"]');
    await expect(workbench).toBeVisible();
    await expect(page.getByTestId('calibration-notice-banner')).toHaveCount(0);
    await page.getByRole('button', { name: 'Measure on tiles' }).click();
    await drawTileLine(page, page.getByAltText(`${opticalFilename} view`));
    await expect.poll(() => (getAnnotations()[mockPart.id] || []).length).toBe(1);
    // Measure stays selected after each line.
    await expect(page.getByRole('button', { name: 'Measure on tiles' })).toHaveClass(/active/);
    await drawTileLine(page, page.getByAltText(`${acousticFilename} view`));
    await expect.poll(() => (getAnnotations()[mockPart.id] || []).length).toBe(2);
    const saved = getAnnotations()[mockPart.id];
    const opticalLine = saved.find((annotation) => annotation.image_id === opticalImageId);
    const acousticLine = saved.find((annotation) => annotation.image_id === acousticImageId);
    expect(opticalLine).toBeTruthy();
    expect(opticalLine.measurements.length_px).toBeCloseTo(500, 0);
    expect(opticalLine.measurements.length_mm).toBeCloseTo(62.5, 1);
    expect(acousticLine).toBeTruthy();
    expect(acousticLine.measurements.length_mm).toBeCloseTo(125, 1);
    await expect(page.getByTestId('annotation-list')).toContainText('62.50 mm');
    await expect(page.getByTestId('annotation-list')).toContainText('4.921"');
    await expect(page.getByRole('dialog', { name: 'Measurement calibration required' })).toHaveCount(0);
    await workbench.screenshot({ path: artifact('project-calibration-measurement.png') });
    expect(pageErrors).toEqual([]);
  });

  test('measures in pixels without calibration, with a dismissible-by-setting banner', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const { projectId, getAnnotations, getSavedConfigurations, mockPart } = await setupProject(page, {
      configuration: baseConfiguration,
    });

    await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
    await page.getByRole('tab', { name: 'Inspection' }).click();
    const opticalImage = page.getByAltText(`${opticalFilename} view`);
    await waitForImage(opticalImage);
    await expect(page.getByRole('status', { name: `No calibration for ${opticalFilename}` }))
      .toHaveText('No calibration — measurements shown in px');
    await expect(page.getByTestId('calibration-notice-banner')).toHaveCount(2);

    await page.getByRole('button', { name: 'Measure on tiles' }).click();
    await drawTileLine(page, opticalImage);
    await expect.poll(() => (getAnnotations()[mockPart.id] || []).length).toBe(1);
    const [line] = getAnnotations()[mockPart.id];
    expect(line.measurements.length_px).toBeCloseTo(500, 0);
    expect(line.measurements.length_mm).toBeUndefined();
    await expect(page.getByTestId('annotation-list')).toContainText('px');
    await expect(page.getByRole('dialog', { name: 'Measurement calibration required' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Set Calibration' })).toHaveCount(0);
    await page.locator('section[aria-label="Inspection Workbench"]')
      .screenshot({ path: artifact('project-calibration-uncalibrated-banner.png') });

    // Fullscreen shows the banner too. Turn the sticky Measure tool off first.
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Measure on tiles' })).not.toHaveClass(/active/);
    await opticalImage.click({ position: { x: 5, y: 5 } });
    await expect(page.getByLabel('Close fullscreen image')).toBeVisible();
    const fullscreenBanner = page.locator('.inspection-calibration-banner--fullscreen');
    await expect(fullscreenBanner).toHaveText('No calibration — measurements shown in px');
    await page.waitForTimeout(400);
    await page.locator('.inspection-fullscreen-modal-content')
      .screenshot({ path: artifact('project-calibration-fullscreen-banner.png') });
    await page.getByLabel('Close fullscreen image').click();
    await expect(page.getByLabel('Close fullscreen image')).toHaveCount(0);

    // Disable the warning in Project Calibration while an unfinished advanced
    // calibration is open: the checkbox saves on its own right away.
    await page.getByRole('tab', { name: 'Project Configuration' }).click();
    await page.getByRole('tab', { name: 'Calibration', exact: true }).click();
    const card = page.locator('.project-calibration-card');
    await card.getByRole('button', { name: 'Add Calibration' }).click();
    await page.getByRole('checkbox', { name: /Disable the missing-calibration warning/ }).check();
    await expect.poll(() => getSavedConfigurations().at(-1)?.payload.config.calibration_settings)
      .toEqual({ suppress_missing_calibration_warning: true });
    await card.getByRole('button', { name: 'Remove Calibration 1' }).click();
    await page.getByRole('tab', { name: 'Inspection' }).click();
    const suppressedImage = page.getByAltText(`${opticalFilename} view`);
    await waitForImage(suppressedImage);
    await expect(page.getByTestId('calibration-notice-banner')).toHaveCount(0);
    await suppressedImage.click({ position: { x: 5, y: 5 } });
    await expect(page.getByLabel('Close fullscreen image')).toBeVisible();
    await expect(page.getByTestId('calibration-notice-banner')).toHaveCount(0);
    await page.getByLabel('Close fullscreen image').click();
    expect(pageErrors).toEqual([]);
  });
});
