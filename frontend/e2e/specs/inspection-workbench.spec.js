const path = require('path');
const { test, expect } = require('@playwright/test');
const { mockInspectionWorkbenchRoutes } = require('../fixtures/inspectionWorkbenchMocks');

const pr09ScreenshotPath = path.resolve(__dirname, '../../artifacts/pr09-inspector-modalities-measurements.png');
const pr11ScreenshotPath = path.resolve(__dirname, '../../artifacts/pr11-project-configuration.png');
const pr14ScreenshotPath = path.resolve(__dirname, '../../artifacts/pr14-report-normalization-advanced.png');
const projectDataLayoutScreenshotPath = path.resolve(__dirname, '../../artifacts/project-data-load-images-layout.png');
const highVolumeUploadScreenshotPath = path.resolve(__dirname, '../../artifacts/high-volume-image-upload-progress.png');
const annotationTransparencyScreenshotPath = path.resolve(__dirname, '../../artifacts/annotation-transparency-50.png');
const annotationDefectTypeScreenshotPath = path.resolve(__dirname, '../../artifacts/annotation-edit-defect-type.png');
const imageSortMenuScreenshotPath = path.resolve(__dirname, '../../artifacts/image-sort-menu.png');
const imageSortMenuNarrowScreenshotPath = path.resolve(__dirname, '../../artifacts/image-sort-menu-narrow.png');
const accessGroupDesktopScreenshotPath = path.resolve(__dirname, '../../artifacts/access-group-project-configuration-desktop.png');
const accessGroupNarrowScreenshotPath = path.resolve(__dirname, '../../artifacts/access-group-project-configuration-narrow.png');
const simulatedUsers = ['basic', 'intermediate', 'advanced'];

function readMultipartJsonFilePart(bodyBuffer, fieldName) {
  const multipartBody = bodyBuffer.toString('utf8');
  const fieldMarker = `name="${fieldName}"`;
  const fieldIndex = multipartBody.indexOf(fieldMarker);
  if (fieldIndex < 0) throw new Error(`Multipart field ${fieldName} was not found`);
  const headerStart = multipartBody.lastIndexOf('\r\n', fieldIndex) + 2;
  const headerEnd = multipartBody.indexOf('\r\n\r\n', fieldIndex);
  const headers = multipartBody.slice(headerStart, headerEnd);
  const valueStart = headerEnd + 4;
  const valueEnd = multipartBody.indexOf('\r\n--', valueStart);
  return {
    headers,
    value: JSON.parse(multipartBody.slice(valueStart, valueEnd)),
  };
}

test.describe('Project Data load images layout', () => {
  test('places Images to Parts before Batches and keeps upload left of compact export', async ({ page }) => {
    const { projectId } = await mockInspectionWorkbenchRoutes(page, { type: 'PT1', scenario: 'basic' });

    await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
    await page.getByRole('tab', { name: 'Project Data' }).click();

    await expect(page.getByRole('tab', { name: 'Load Images', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tab', { name: 'Images to Parts' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Batches' })).toBeVisible();

    const loadImagesTabBox = await page.getByRole('tab', { name: 'Load Images', exact: true }).boundingBox();
    const imagesToPartsTabBox = await page.getByRole('tab', { name: 'Images to Parts' }).boundingBox();
    const batchesTabBox = await page.getByRole('tab', { name: 'Batches' }).boundingBox();
    expect(
      loadImagesTabBox
        && imagesToPartsTabBox
        && batchesTabBox
        && loadImagesTabBox.x < imagesToPartsTabBox.x
        && imagesToPartsTabBox.x < batchesTabBox.x
    ).toBeTruthy();

    await expect(page.getByRole('heading', { name: 'Upload Images' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Filename Regex & Delimiter Decoder' })).toBeVisible();
    await expect(page.getByLabel('Advanced (Regex)')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Export Data' })).toBeVisible();
    const uploadCardBox = await page.locator('.project-data-upload-first .upload-section').boundingBox();
    const exportCardBox = await page.locator('.project-data-upload-first .export-section').boundingBox();
    expect(
      uploadCardBox
        && exportCardBox
        && uploadCardBox.x < exportCardBox.x
        && uploadCardBox.width > exportCardBox.width
    ).toBeTruthy();

    await page.locator('.project-data-tab-panel[aria-label="Load Images"]').screenshot({
      path: projectDataLayoutScreenshotPath,
    });
  });

  test('batches a large local selection with bounded concurrency and refreshes from successes once', async ({ page }) => {
    const { projectId, getIngestValidationRequests } = await mockInspectionWorkbenchRoutes(page, { type: 'PT1', scenario: 'basic' });
    const batchRequests = [];
    const imageListUrls = [];
    const summaryUrls = [];
    const legacyUploadRequests = [];
    const pageErrors = [];
    let activeBatchRequests = 0;
    let maximumActiveBatchRequests = 0;
    let releaseDelayedBatches;
    const delayedBatches = new Promise((resolve) => {
      releaseDelayedBatches = resolve;
    });

    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.route(`**/api/projects/${projectId}/data-summary`, async (route) => {
      summaryUrls.push(new URL(route.request().url()).pathname);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          project_id: projectId,
          active_image_count: 2,
          deleted_image_count: 0,
          total_image_bytes: 2,
          part_count: 1,
          image_metadata_fields: 0,
          annotation_count: 0,
          overlay_layer_count: 0,
        }),
      });
    });

    // Registered after the common fixture so this handler can measure the
    // high-volume path while the fixture continues to serve all other APIs.
    await page.route(`**/api/projects/${projectId}/images**`, async (route) => {
      const request = route.request();
      const requestUrl = new URL(request.url());
      if (request.method() === 'GET') {
        imageListUrls.push(`${requestUrl.pathname}${requestUrl.search}`);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ items: [], total: 0, next_cursor: null, has_more: false }),
        });
        return;
      }
      if (!requestUrl.pathname.endsWith('/images/batch')) {
        legacyUploadRequests.push(requestUrl.pathname);
        await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ detail: 'unexpected legacy upload' }) });
        return;
      }

      const manifestPart = readMultipartJsonFilePart(request.postDataBuffer(), 'manifest');
      expect(manifestPart.headers).toContain('filename="manifest.json"');
      expect(manifestPart.headers.toLowerCase()).toContain('content-type: application/json');
      const manifest = manifestPart.value;
      const requestNumber = batchRequests.length;
      batchRequests.push(manifest);
      activeBatchRequests += 1;
      maximumActiveBatchRequests = Math.max(maximumActiveBatchRequests, activeBatchRequests);

      if (requestNumber === 0) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      } else {
        await delayedBatches;
      }

      const failedClientIndex = 204;
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          uploaded: manifest
            .filter((entry) => entry.client_index !== failedClientIndex)
            .map((entry) => ({
              client_index: entry.client_index,
              image: { id: `image-${entry.client_index}`, filename: entry.filename },
            })),
          failed: manifest
            .filter((entry) => entry.client_index === failedClientIndex)
            .map((entry) => ({
              client_index: entry.client_index,
              filename: entry.filename,
              code: 'validation_failed',
              detail: 'synthetic corrupt image',
            })),
        }),
      });
      activeBatchRequests -= 1;
    });
    await page.goto(`/project/${projectId}?tab=project_data`, { waitUntil: 'networkidle' });
    await expect(page.getByRole('tab', { name: 'Load Images', exact: true })).toHaveAttribute('aria-selected', 'true');
    const initialSummaryRequestCount = summaryUrls.length;
    expect(initialSummaryRequestCount).toBeGreaterThanOrEqual(1);
    expect(imageListUrls).toEqual([]);

    const files = Array.from({ length: 205 }, (_, index) => ({
      name: `D1001_LOT01_SET01_SN${String(index).padStart(4, '0')}_front_visual_false.jpg`,
      mimeType: 'image/jpeg',
      buffer: Buffer.from([index % 251]),
    }));
    await page.locator('#file-input').setInputFiles(files);
    await expect(page.getByText('205 files selected (205 B)')).toBeVisible();
    await expect(page.getByLabel('Delimiter')).toHaveValue('_');
    await expect(page.getByLabel('Keys (comma-separated)')).toHaveValue(
      'design_number, lot_number, set_number, serial_number, side, modality, overlay',
    );

    await page.getByRole('button', { name: 'Upload Images' }).click();
    await expect.poll(() => batchRequests.length).toBe(3);
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
    await expect(page.getByRole('progressbar', { name: 'Image upload data progress' })).toHaveAttribute('aria-valuenow', '49', { timeout: 8_000 });
    await expect(page.getByText('100 B / 205 B uploaded')).toBeVisible();
    await page.locator('.project-data-upload-first .upload-section').screenshot({
      path: highVolumeUploadScreenshotPath,
    });

    releaseDelayedBatches();
    await expect(page.getByText('Upload complete: 204 succeeded, 1 failed out of 205.')).toBeVisible();
    await expect(page.getByText('1 file selected (1 B)')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Upload Images' })).toBeEnabled();
    await expect(page.getByRole('progressbar', { name: 'Image upload data progress' })).toHaveCount(0);

    expect(batchRequests.map((manifest) => manifest.length).sort((left, right) => right - left)).toEqual([100, 100, 5]);
    expect(maximumActiveBatchRequests).toBeLessThanOrEqual(2);
    expect(legacyUploadRequests).toEqual([]);
    expect(getIngestValidationRequests()).toEqual([]);

    await expect.poll(() => summaryUrls.length).toBe(initialSummaryRequestCount + 1);
    expect(imageListUrls).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});

for (const projectType of ['PT1']) {
  for (const simulatedUser of simulatedUsers) {
    test.describe(`Inspection Workbench E2E (${projectType}) ${simulatedUser}`, () => {
      test(`renders project data workflow for ${projectType} ${simulatedUser}`, async ({ page }) => {
        const { projectId, getWorkspaceStates, getIngestValidationRequests } = await mockInspectionWorkbenchRoutes(page, { type: projectType, scenario: simulatedUser });

        await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
        await page.getByRole('tab', { name: 'Project Data' }).click();

        await expect(page.getByTestId('project-data-summary')).toBeVisible();
        await expect(page.getByRole('tab', { name: 'Load Images', exact: true })).toHaveAttribute('aria-selected', 'true');
        await expect(page.getByRole('tab', { name: 'Batches' })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Upload Images' })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Data Validation' })).toBeVisible();
        await page.getByRole('tab', { name: 'Project Data' }).click();
        await page.getByRole('tab', { name: 'Metadata' }).click();
        await expect(page.getByRole('heading', { name: 'Project metadata sources' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'inspection_profile' })).toBeVisible();
        await page.getByRole('tab', { name: 'Load Images', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'Data Validation' })).toBeVisible();
        const summaryBox = await page.getByTestId('project-data-summary').boundingBox();
        const tabsBox = await page.getByRole('tab', { name: 'Load Images', exact: true }).boundingBox();
        expect(summaryBox && tabsBox && summaryBox.y < tabsBox.y).toBeTruthy();
        await page.getByTestId('request-ingest-validation').click();
        await expect(page.getByTestId('ingest-validation-result')).toContainText('Ingest validation complete');

        await page.getByRole('tab', { name: 'Inspection' }).click();
        const inspectionPanel = page.locator('section[aria-label="Inspection Workbench"]');
        await expect(inspectionPanel).toBeVisible();
        await expect(page.getByTestId('inspection-layout-grid')).toBeVisible();
        await expect(inspectionPanel.locator('.flexlayout__tab_button', { hasText: 'Part Summary' }).first()).toBeVisible();
        await expect(inspectionPanel.locator('.flexlayout__tab_button', { hasText: 'View Parts' }).first()).toBeVisible();
        await expect(inspectionPanel.locator('.flexlayout__tab_button', { hasText: 'Image Metadata' }).first()).toBeVisible();
        await expect(inspectionPanel.locator('.flexlayout__tab_button', { hasText: 'Annotations' }).first()).toBeVisible();
        await expect(page.getByLabel('Batch', { exact: true })).toBeVisible();
        await expect(page.getByLabel('Status')).toBeVisible();
        await expect(page.getByLabel('Filter', { exact: true })).toBeVisible();
        await expect(page.getByLabel('Sort')).toBeVisible();

        if (simulatedUser === 'basic') {
          await expect(page.getByText('Batches: 1')).toBeVisible();
          await expect(page.getByText('Parts: 1')).toBeVisible();
        } else if (simulatedUser === 'intermediate') {
          await expect(page.getByText('Batches: 2')).toBeVisible();
          await expect(page.getByText('Parts: 2')).toBeVisible();
        } else {
          await expect(page.getByText('Batches: 2')).toBeVisible();
          await expect(page.getByText('Parts: 3')).toBeVisible();
        }

        if (simulatedUser !== 'basic') {
          const primaryBatch = simulatedUser === 'intermediate' ? 'batch-mid-a' : 'batch-adv-a';
          const primaryPart = simulatedUser === 'intermediate' ? 'Housing Mid 1' : 'Housing Adv 1';
          await page.getByLabel('Batch', { exact: true }).selectOption(primaryBatch);
          await expect(page.getByRole('heading', { name: primaryPart })).toBeVisible();
        }

        await page.getByRole('button', { name: 'Pass', exact: true }).click();
        const expectedPassedCount = simulatedUser === 'advanced' ? 'Passed: 2' : 'Passed: 1';
        await expect(page.getByText(expectedPassedCount)).toBeVisible();

        await expect(page.getByTestId('selected-image-panel')).toBeVisible();
        if (simulatedUser === 'advanced') {
          const closeFullscreenIfOpen = async () => {
            const closeButton = page.getByRole('button', { name: 'Close fullscreen image' });
            if (await closeButton.isVisible().catch(() => false)) {
              await closeButton.click();
              await expect(page.locator('.inspection-fullscreen-modal')).toHaveCount(0);
            }
          };
          const topViewButton = inspectionPanel.getByRole('button', { name: 'top', exact: true }).first();
          await topViewButton.click();
          // View toggles mark selection with the Bootstrap 'active' class; 'selected' is the
          // part-row convention and never appears on these buttons.
          await expect(topViewButton).toHaveClass(/\bactive\b/);
          await closeFullscreenIfOpen();
          const frontViewButton = inspectionPanel.getByRole('button', { name: 'front', exact: true }).first();
          await frontViewButton.click();
          await expect(frontViewButton).toHaveClass(/\bactive\b/);
          await closeFullscreenIfOpen();
        }
        await expect(page.getByTestId('annotation-controls')).toBeVisible();
        await page.getByRole('button', { name: 'Other', exact: true }).click();
        await page.getByLabel('Annotation defect type').selectOption('Other');
        await page.getByPlaceholder('annotation modality').fill('visual');
        await page.getByPlaceholder('annotation comment').fill(`${simulatedUser}-surface-note`);
        await page.getByRole('button', { name: 'Save annotation' }).click();
        await expect(page.getByTestId('annotation-list')).toContainText(`${simulatedUser}-surface-note`);

        await expect.poll(() => getWorkspaceStates().length).toBeGreaterThan(0);
        // Multi-image tiles have no zoom or pan (zoom lives in the fullscreen view),
        // so the saved inspector workspace no longer carries a viewport transform.
        await expect.poll(() => {
          const states = getWorkspaceStates();
          const inspector = states[states.length - 1]?.state?.inspector;
          return inspector ? Object.prototype.hasOwnProperty.call(inspector, 'viewport_transform') : null;
        }).toBe(false);
        await expect.poll(() => getIngestValidationRequests().length).toBeGreaterThan(0);
      });
    });
  }
}

test('image sort dropdown persists a full ordered sequence across an inspection rerender', async ({ page }) => {
  const orderedPart = {
    id: 'part-image-order',
    batch_id: 'batch-basic',
    serial_number: 'SN-IMAGE-ORDER',
    display_name: 'Image Order Housing',
    review_state: 'in_review',
    metadata: {
      configured_views: ['front', 'back'],
      modalities: ['visual'],
      source_images: [
        {
          filename: 'order-front.png',
          image_id: 'order-front-id',
          side: 'front',
          modality: 'visual',
        },
        {
          filename: 'order-back.png',
          image_id: 'order-back-id',
          side: 'back',
          modality: 'visual',
        },
      ],
      analysis_outputs: [
        {
          filename: 'order-overlay.png',
          image_id: 'order-overlay-id',
          label: 'Porosity overlay',
          analysis_output: true,
          overlay: true,
        },
      ],
    },
  };
  const images = [
    { id: 'order-front-id', filename: 'order-front.png', metadata: {} },
    { id: 'order-back-id', filename: 'order-back.png', metadata: {} },
    { id: 'order-overlay-id', filename: 'order-overlay.png', metadata: {} },
  ];
  const {
    projectId: mockedProjectId,
    getImageDisplayOrderRequests,
  } = await mockInspectionWorkbenchRoutes(page, {
    type: 'PT1',
    scenario: 'basic',
    mockParts: [orderedPart],
    mockBatches: [{ id: 'batch-basic', name: 'Batch Basic' }],
    images,
  });

  await page.goto(`/project/${mockedProjectId}`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Inspection' }).click();
  const viewBoard = page.locator('.view-board');
  await expect(viewBoard.locator('.view-cell-title span')).toHaveText([
    'order-front.png',
    'order-back.png',
    'order-overlay.png',
  ]);
  await expect(viewBoard.locator('.view-cell')).toHaveCount(3);

  const sortButton = page.getByRole('button', { name: 'Sort images' });
  await sortButton.click();
  const sortMenu = page.getByRole('dialog', { name: 'Image sorting options' });
  await expect(sortMenu).toBeVisible();
  await expect(sortButton).toHaveAttribute('aria-expanded', 'true');
  const primarySort = sortMenu.getByRole('combobox', { name: 'Primary image sort' });
  // The three static sorts always lead the list; metadata-derived sorts ("Metadata: <key>",
  // there is no fixed View sort) are appended from whatever keys the loaded images expose,
  // so only the static prefix is fixed.
  const staticSortLabels = ['Filename A-Z', 'Filename Z-A', 'Image type'];
  await expect.poll(async () => (await primarySort.locator('option').allTextContents()).slice(0, staticSortLabels.length))
    .toEqual(staticSortLabels);
  await sortMenu.screenshot({ path: imageSortMenuScreenshotPath });

  await page.setViewportSize({ width: 430, height: 900 });
  await expect(primarySort).toBeVisible();
  await expect(sortMenu.getByRole('button', { name: 'Apply sort' })).toBeVisible();
  const narrowMenuBox = await sortMenu.boundingBox();
  expect(narrowMenuBox).not.toBeNull();
  expect(narrowMenuBox.x).toBeGreaterThanOrEqual(0);
  expect(narrowMenuBox.x + narrowMenuBox.width).toBeLessThanOrEqual(430);
  await sortMenu.screenshot({ path: imageSortMenuNarrowScreenshotPath });

  await primarySort.selectOption({ label: 'Filename Z-A' });
  await sortMenu.getByRole('button', { name: 'Apply sort' }).click();
  await expect(sortMenu).toHaveCount(0);
  await expect.poll(() => sortButton.evaluate((element) => element === document.activeElement)).toBe(true);
  await expect.poll(() => getImageDisplayOrderRequests().length).toBe(1);
  expect(getImageDisplayOrderRequests()[0]).toEqual({
    partId: 'part-image-order',
    payload: {
      image_refs: ['order-overlay-id', 'order-front-id', 'order-back-id'],
    },
  });

  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Inspection' }).click();
  const persistedViewBoard = page.locator('.view-board');
  await expect(persistedViewBoard.locator('.view-cell-title span')).toHaveText([
    'order-overlay.png',
    'order-front.png',
    'order-back.png',
  ]);
  await page.getByRole('button', { name: 'Sort images' }).click();
  const persistedMenu = page.getByRole('dialog', { name: 'Image sorting options' });
  const persistedSort = persistedMenu.getByRole('combobox', { name: 'Primary image sort' });
  await expect.poll(async () => (await persistedSort.locator('option').allTextContents()).slice(0, staticSortLabels.length))
    .toEqual(staticSortLabels);
});


test('All inspection row aggregates views and modalities across visible parts', async ({ page }) => {
  const allParts = [
    {
      id: 'part-all-e2e-a',
      batch_id: 'batch-all-e2e',
      serial_number: 'SN-ALL-E2E-A',
      display_name: 'All E2E Part A',
      review_state: 'unreviewed',
      metadata: {
        configured_views: ['top', 'side'],
        modalities: ['optical', 'thermal'],
        source_images: [
          { filename: 'all-e2e-a-top-optical.png', image_id: 'all-e2e-a-top-optical', side: 'top', modality: 'optical', overlay: false },
          { filename: 'all-e2e-a-side-thermal.png', image_id: 'all-e2e-a-side-thermal', side: 'side', modality: 'thermal', overlay: false },
        ],
        annotations: [],
      },
    },
    {
      id: 'part-all-e2e-b',
      batch_id: 'batch-all-e2e',
      serial_number: 'SN-ALL-E2E-B',
      display_name: 'All E2E Part B',
      review_state: 'pass',
      metadata: {
        configured_views: ['top', 'side'],
        modalities: ['optical', 'thermal'],
        source_images: [
          { filename: 'all-e2e-b-top-optical.png', image_id: 'all-e2e-b-top-optical', side: 'top', modality: 'optical', overlay: false },
          { filename: 'all-e2e-b-side-thermal.png', image_id: 'all-e2e-b-side-thermal', side: 'side', modality: 'thermal', overlay: false },
        ],
        annotations: [],
      },
    },
  ];
  const images = allParts.flatMap((part) => part.metadata.source_images.map((image) => ({
    id: image.image_id,
    filename: image.filename,
    metadata: {},
  })));
  const { projectId, getWorkspaceStates, getImageDisplayOrderRequests } = await mockInspectionWorkbenchRoutes(page, {
    type: 'PT1',
    scenario: 'basic',
    mockParts: allParts,
    mockBatches: [{ id: 'batch-all-e2e', name: 'Batch All E2E' }],
    images,
    mockWorkspaceState: {
      selected_batch_id: 'batch-all-e2e',
      selected_part_id: '__all_parts__',
      inspector: { image_enabled: true, modalities: ['optical'], view_name: 'top' },
    },
    mockConfiguration: {
      image_modalities: [
        { id: 'optical', label: 'Optical', calibration_required: false },
        { id: 'thermal', label: 'Thermal', calibration_required: false },
      ],
      part_views: [
        { id: 'top', label: 'Top', required_modalities: ['optical'], source: 'manual' },
        { id: 'side', label: 'Side', required_modalities: ['thermal'], source: 'manual' },
      ],
      defect_types: [{ name: 'Surface', color: '#ef4444', definition: 'Synthetic defect' }],
    },
  });

  await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Inspection' }).click();

  const inspectionPanel = page.locator('section[aria-label="Inspection Workbench"]');
  await expect(inspectionPanel).toBeVisible();
  // The aggregate row lives in its own View All Images subtab, which replaces the
  // per-part summary list rather than adding an extra row to it.
  const viewAllImagesTab = inspectionPanel
    .locator('.flexlayout__tab_button', { hasText: 'View All Images' })
    .first();
  await viewAllImagesTab.click();
  await expect(viewAllImagesTab).toHaveClass(/flexlayout__tab_button--selected/);
  const allRow = inspectionPanel.locator('article.workbench-part-row-all');
  await expect(allRow).toContainText('All Images');
  await expect(allRow).toContainText('2 parts');
  await expect(allRow).toHaveClass(/selected/);
  await expect(inspectionPanel.getByAltText(/top-optical\.png view/)).toHaveCount(2);
  await expect(inspectionPanel.getByText('All E2E Part A').first()).toBeVisible();
  await expect(inspectionPanel.getByText('All E2E Part B').first()).toBeVisible();

  // View and modality toggles are "show only this value" filters that intersect, and
  // each part maps top to optical and side to thermal.
  const viewToggles = allRow.locator('[aria-label="All Images view toggles"]');
  const modalityToggles = allRow.locator('[aria-label="All Images modality toggles"]');

  await modalityToggles.getByRole('button', { name: 'THERMAL' }).click();
  await expect(inspectionPanel.getByAltText(/side-thermal\.png view/)).toHaveCount(2);
  await expect(inspectionPanel.getByAltText(/top-optical\.png view/)).toHaveCount(0);

  await viewToggles.getByRole('button', { name: 'TOP' }).click();
  await modalityToggles.getByRole('button', { name: 'OPTICAL' }).click();
  await expect(inspectionPanel.getByAltText(/top-optical\.png view/)).toHaveCount(2);
  await expect(inspectionPanel.getByAltText(/side-thermal\.png view/)).toHaveCount(0);

  await viewToggles.getByRole('button', { name: 'ALL' }).click();
  await modalityToggles.getByRole('button', { name: 'ALL' }).click();
  await expect(inspectionPanel.getByAltText(/top-optical\.png view/)).toHaveCount(2);
  await expect(inspectionPanel.getByAltText(/side-thermal\.png view/)).toHaveCount(2);

  await allRow.getByRole('button', { name: 'Collapse row' }).click();
  await expect(allRow).toHaveClass(/collapsed/);
  await expect(allRow.locator('[aria-label="All Images view toggles"]')).toHaveCount(0);
  await expect(allRow.getByRole('button', { name: 'Expand row' })).toBeVisible();

  await expect.poll(() => getWorkspaceStates().some((payload) => (
    payload.state?.selected_part_id === '__all_parts__'
  ))).toBeTruthy();
  expect(getImageDisplayOrderRequests()).toEqual([]);
});

test.describe('PR-09 annotation controls screenshot artifact', () => {
  test('edits the defect type for annotations created by every 2D tool', async ({ page }) => {
    const toolAnnotations = [
      ['measurement', 'Measurement', 'Measure annotation'],
      ['annotation', 'Bounding Box', 'Box annotation'],
      ['annotation', 'Crop', 'Crop annotation'],
      ['annotation', 'Other', 'Other annotation'],
    ].map(([annotation_kind, defect_class, comment], index) => ({
      id: `annotation-tool-${index}`,
      annotation_kind,
      defect_class,
      comment,
      disposition: 'open',
      hidden: false,
      measurements: {},
      geometry: {},
      metadata: {},
      created_by: 'qa@example.com',
      created_at: '2026-07-27T12:00:00Z',
    }));
    const { projectId } = await mockInspectionWorkbenchRoutes(page, {
      type: 'PT1',
      scenario: 'advanced',
      seededAnnotations: toolAnnotations,
    });
    const patchBodies = [];
    page.on('request', (request) => {
      if (request.method() === 'PATCH' && request.url().includes('/annotations/')) {
        patchBodies.push(request.postDataJSON());
      }
    });

    await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
    await page.getByRole('tab', { name: 'Inspection' }).click();

    for (const annotation of toolAnnotations) {
      await page.getByRole('button', { name: `Edit annotation ${annotation.comment}`, exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Edit annotation' });
      const defectType = dialog.getByLabel('Edit annotation defect type');
      await expect(defectType).toHaveValue(annotation.defect_class);
      await expect(defectType.locator('option')).toHaveText([
        'Defect type',
        'advanced-surface',
        annotation.defect_class === 'Other' ? 'Other' : annotation.defect_class,
        ...(annotation.defect_class === 'Other' ? [] : ['Other']),
      ]);
      await defectType.selectOption('advanced-surface');
      await dialog.getByRole('button', { name: 'Save' }).click();
      await expect(dialog).not.toBeVisible();
    }

    expect(patchBodies).toHaveLength(toolAnnotations.length);
    expect(patchBodies.every((body) => body.defect_class === 'advanced-surface')).toBe(true);

    await page.getByRole('button', { name: 'Edit annotation Measure annotation', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit annotation' });
    await dialog.getByLabel('Edit annotation defect type').selectOption('');
    await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
    await dialog.screenshot({ path: annotationDefectTypeScreenshotPath });
  });

  test('captures PT1 annotation controls screenshot', async ({ page }) => {
    const { projectId } = await mockInspectionWorkbenchRoutes(page, { type: 'PT1', scenario: 'advanced' });
    await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
    await page.getByRole('tab', { name: 'Inspection' }).click();
    await expect(page.getByTestId('annotation-controls')).toBeVisible();
    await page.getByRole('button', { name: 'Other', exact: true }).click();
    await page.getByLabel('Annotation defect type').selectOption('Other');
    await page.getByPlaceholder('annotation comment').fill('qa-length review note');
    const panel = page.locator('section[aria-label="Inspection Workbench"]');
    await expect(panel).toBeVisible();
    await panel.screenshot({ path: pr09ScreenshotPath });
  });

  test('configures annotation transparency locally without mutating annotations', async ({ page }) => {
    const transparencyAnnotation = {
      id: 'annotation-transparency-1',
      annotation_kind: 'annotation',
      defect_class: 'Bounding Box',
      comment: 'Transparency review note',
      disposition: 'open',
      hidden: false,
      measurements: {},
      geometry: {},
      metadata: { annotation_fill_opacity: 1 },
      created_by: 'qa@example.com',
      created_at: '2026-07-27T12:00:00Z',
    };
    const { projectId } = await mockInspectionWorkbenchRoutes(page, {
      type: 'PT1',
      scenario: 'advanced',
      seededAnnotations: [transparencyAnnotation],
    });
    const annotationMutationRequests = [];
    page.on('request', (request) => {
      const requestUrl = new URL(request.url());
      if (
        requestUrl.pathname.includes('/annotations')
        && ['POST', 'PATCH', 'DELETE'].includes(request.method())
      ) {
        annotationMutationRequests.push(`${request.method()} ${requestUrl.pathname}`);
      }
    });

    await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
    await page.getByRole('tab', { name: 'Inspection' }).click();
    const controls = page.getByTestId('annotation-controls');
    await expect(controls).toBeVisible();

    // Transparency is a per-annotation property edited in the Edit annotation dialog,
    // so the draft stays local until Save issues the PATCH.
    await page.getByRole('button', {
      name: `Edit annotation ${transparencyAnnotation.comment}`,
      exact: true,
    }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit annotation' });
    const transparencyInput = dialog.getByRole('spinbutton', {
      name: 'Edit annotation overlay transparency percent',
    });
    await expect(transparencyInput).toHaveValue('0');
    await expect(transparencyInput).toHaveAttribute('min', '0');
    await expect(transparencyInput).toHaveAttribute('max', '100');
    await expect(transparencyInput).toHaveAttribute('step', '1');

    await transparencyInput.fill('120');
    await expect(transparencyInput).toHaveValue('100');
    await transparencyInput.fill('50');
    await expect(transparencyInput).toHaveValue('50');
    await dialog.screenshot({ path: annotationTransparencyScreenshotPath });

    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    expect(annotationMutationRequests).toEqual([]);
  });
});

for (const projectType of ['PT1']) {
  for (const simulatedUser of simulatedUsers) {
    test.describe(`PR-11 project configuration E2E (${projectType}) ${simulatedUser}`, () => {
      test(`saves, edits, and copies configuration for ${projectType} ${simulatedUser}`, async ({ page }) => {
        const { projectId, getSavedConfigurations } = await mockInspectionWorkbenchRoutes(page, {
          type: projectType,
          scenario: simulatedUser,
        });
        const defectLabel = `Escalated ${projectType} ${simulatedUser}`;

        await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
        await page.getByRole('tab', { name: 'Project Configuration' }).click();

        await expect(page.getByRole('heading', { name: 'Project Configuration' })).toBeVisible();
        await expect(page.getByRole('tablist', { name: 'Configuration sections' })).toBeVisible();

        await page.getByRole('button', { name: 'Add Defect Type' }).click();
        const newDefectIndex = 2;
        await page.getByLabel(`Defect type name ${newDefectIndex}`).fill(defectLabel);
        await page.getByLabel(`Defect type color ${newDefectIndex}`).fill('#0ea5e9');
        await page.getByLabel(`Defect type definition ${newDefectIndex}`).fill('Synthetic E2E defect type update');

        const tileColumns = simulatedUser === 'basic' ? '4' : '6';
        await page.getByLabel('Maximum inspection images per row').fill(tileColumns);
        await page.getByRole('button', { name: 'Save Configuration' }).click();
        await expect(page.getByText('Configuration saved.')).toBeVisible();

        await page.getByLabel('Source project').selectOption('proj-copy');
        await page.getByRole('button', { name: 'Copy from Project' }).click();
        await expect(page.getByText(/Configuration copied from/)).toBeVisible();
        await expect(page.getByLabel('Defect type name 1')).toHaveValue(`${simulatedUser}-copied-defect`);

        await expect.poll(() => getSavedConfigurations().length).toBeGreaterThanOrEqual(2);
        await expect.poll(() => getSavedConfigurations().some(
          ({ payload }) => JSON.stringify(payload).includes(defectLabel),
        )).toBeTruthy();
        const savedWithDefect = getSavedConfigurations().find(
          ({ payload }) => JSON.stringify(payload).includes(defectLabel),
        );
        expect(savedWithDefect.payload.config.display_settings.inspection_tile_max_columns).toBe(Number(tileColumns));
        // Retired configuration sections are never persisted.
        for (const retiredKey of ['process_settings', 'phase_settings', 'project_owner', 'current_user', 'ui_sections', 'serial_number_scheme']) {
          expect(savedWithDefect.payload.config).not.toHaveProperty(retiredKey);
        }
        expect(savedWithDefect.payload.config.display_settings).not.toHaveProperty('default_colormap');
      });
    });
  }
}

test.describe('Project Configuration Access Group', () => {
  test('shows the Access Group read-only; projects never change access group', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const {
      projectId,
      getProjectUpdateRequests,
      getSavedConfigurations,
    } = await mockInspectionWorkbenchRoutes(page, {
      type: 'PT1',
      scenario: 'intermediate',
    });

    await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
    await page.getByRole('tab', { name: 'Project Configuration' }).click();
    await expect(page.getByRole('tab', { name: 'General' })).toHaveAttribute('aria-selected', 'true');

    const accessGroupInput = page.getByRole('textbox', { name: 'Access Group', exact: true });
    const accessGroupCard = page.getByRole('heading', { name: 'Access Group', exact: true }).locator('..');
    await expect(accessGroupInput).toHaveValue('qa-team');
    await expect(accessGroupInput).toHaveAttribute('readonly', '');
    await expect(page.getByRole('button', { name: 'Update Access Group' })).toHaveCount(0);
    await expect(accessGroupCard).toContainText('fixed when the project is created');
    await page.waitForTimeout(750);
    expect(getSavedConfigurations()).toEqual([]);
    expect(getProjectUpdateRequests()).toEqual([]);
    await accessGroupCard.screenshot({
      path: accessGroupDesktopScreenshotPath,
      animations: 'disabled',
    });

    await page.setViewportSize({ width: 430, height: 900 });
    const narrowAccessGroupCard = page.getByRole('heading', { name: 'Access Group', exact: true }).locator('..');
    await expect(narrowAccessGroupCard).toBeVisible();
    await narrowAccessGroupCard.screenshot({
      path: accessGroupNarrowScreenshotPath,
      animations: 'disabled',
    });
  });
});

test.describe('PR-11 project configuration screenshot artifact', () => {
  test('captures PT1 advanced project configuration screenshot', async ({ page }) => {
    const { projectId } = await mockInspectionWorkbenchRoutes(page, { type: 'PT1', scenario: 'advanced' });
    await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
    await page.getByRole('tab', { name: 'Project Configuration' }).click();
    await expect(page.getByRole('heading', { name: 'Project Configuration' })).toBeVisible();
    await page.getByRole('button', { name: 'Add Defect Type' }).click();
    await page.getByLabel('Defect type name 2').fill('Screenshot Defect');
    const panel = page.locator('section[aria-label="Project Configuration"]');
    await expect(panel).toBeVisible();
    await panel.screenshot({ path: pr11ScreenshotPath });
  });
});

test.describe('Project Data metadata hierarchy screenshot artifact', () => {
  test('captures PT1 advanced project metadata hierarchy screenshot', async ({ page }) => {
    const { projectId } = await mockInspectionWorkbenchRoutes(page, { type: 'PT1', scenario: 'advanced' });
    await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
    await page.getByRole('tab', { name: 'Project Data' }).click();
    await page.getByRole('tab', { name: 'Metadata' }).click();
    await expect(page.getByRole('button', { name: 'inspection_profile' })).toBeVisible();
    const panel = page.locator('.project-data-metadata-panel');
    await expect(panel).toBeVisible();
    await panel.screenshot({ path: pr14ScreenshotPath });
  });
});

