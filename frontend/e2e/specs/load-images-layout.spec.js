const path = require('path');
const { test, expect } = require('@playwright/test');
const { mockInspectionWorkbenchRoutes } = require('../fixtures/inspectionWorkbenchMocks');

const artifact = (name) => path.resolve(__dirname, '../../artifacts', name);

async function openLoadImages(page) {
  const { projectId } = await mockInspectionWorkbenchRoutes(page, { type: 'PT1', scenario: 'basic' });
  const batchManifests = [];
  await page.route(`**/api/projects/${projectId}/images/batch`, async (route) => {
    const body = route.request().postDataBuffer().toString('utf8');
    const fieldIndex = body.indexOf('name="manifest"');
    const valueStart = body.indexOf('\r\n\r\n', fieldIndex) + 4;
    const manifest = JSON.parse(body.slice(valueStart, body.indexOf('\r\n--', valueStart)));
    batchManifests.push(manifest);
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({
        uploaded: manifest.map((entry) => ({ client_index: entry.client_index, image: { id: `img-${entry.client_index}`, filename: entry.filename } })),
        failed: [],
      }),
    });
  });
  await page.goto(`/project/${projectId}?tab=project_data&dataTab=load_images`, { waitUntil: 'networkidle' });
  const panel = page.getByRole('tabpanel', { name: 'Load Images' });
  await expect(panel.getByRole('heading', { name: 'Upload Images' })).toBeVisible();
  return { panel, projectId, batchManifests };
}

const files = (names) => names.map((name, index) => ({ name, mimeType: 'image/png', buffer: Buffer.from([index + 1]) }));

test.describe('Load Images layout and filename decoder', () => {
  test('Export Data is its own last tab; Advanced Settings hides S3, metadata and import', async ({ page }) => {
    const { panel } = await openLoadImages(page);
    const subtabs = page.getByRole('tablist', { name: 'Project data sections' }).getByRole('tab');
    await expect(subtabs.last()).toHaveText('Export Data');
    await expect(panel.getByRole('heading', { name: 'Export Data' })).toHaveCount(0);

    // Decoder visible; advanced items hidden; buttons always shown.
    await expect(panel.getByRole('heading', { name: 'Filename Regex & Delimiter Decoder' })).toBeVisible();
    const toggle = panel.getByRole('button', { name: /Advanced Settings/ });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    for (const hidden of ['S3 URL (Optional)', 'Metadata (Optional JSON)', 'Choose project bundle to import']) {
      await expect(panel.getByLabel(hidden)).toHaveCount(0);
    }
    await expect(panel.getByText('Associate Metadata')).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Upload Images' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Load Test Data' })).toBeVisible();

    await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' });
    await panel.screenshot({ path: artifact('load-images-collapsed.png') });

    await toggle.click();
    await expect(panel.getByLabel('S3 URL (Optional)')).toBeVisible();
    await expect(panel.getByText('Associate Metadata')).toBeVisible();
    await expect(panel.getByLabel('Metadata (Optional JSON)')).toBeVisible();
    await expect(panel.getByRole('heading', { name: 'Import Data' })).toBeVisible();
    // S3 sits below the decoder.
    const decoderBox = await panel.getByRole('heading', { name: 'Filename Regex & Delimiter Decoder' }).boundingBox();
    const s3Box = await panel.getByLabel('S3 URL (Optional)').boundingBox();
    expect(s3Box.y).toBeGreaterThan(decoderBox.y);
    await panel.screenshot({ path: artifact('load-images-advanced.png') });

    await page.getByRole('tab', { name: 'Export Data' }).click();
    const exportPanel = page.getByRole('tabpanel', { name: 'Export Data' });
    await expect(exportPanel.getByRole('heading', { name: 'Export Data' })).toBeVisible();
    await expect(exportPanel.getByRole('button', { name: 'Export Project Bundle' })).toBeVisible();
    await expect(exportPanel.getByText('Import Data')).toHaveCount(0);
    await exportPanel.screenshot({ path: artifact('export-data-tab.png') });
  });

  test('Simple, Pattern and Regex decode the previewed filenames into metadata keys', async ({ page }) => {
    const { panel, batchManifests } = await openLoadImages(page);
    await panel.locator('#file-input').setInputFiles(files([
      'D1001_LOT01_SN0001_front.png',
      'MC5007 LOT-06 SN 06001_V1.png',
      'scan-serialAB12C-cam3.png',
    ]));
    const method = panel.getByRole('combobox', { name: 'Parsing method' });
    const sample = panel.getByRole('combobox', { name: 'Sample filename' });
    await expect(method.locator('option')).toHaveText(['Simple (delimiter)', 'Pattern', 'Regex']);
    await expect(sample.locator('option')).toHaveCount(3);

    // Simple: type a delimiter, then a key under the pieces to keep.
    await expect(panel.getByRole('textbox', { name: 'Delimiter' })).toHaveValue('');
    await sample.selectOption('D1001_LOT01_SN0001_front.png');
    await panel.getByRole('textbox', { name: 'Delimiter' }).fill('_');
    await panel.getByRole('textbox', { name: 'Key for Piece 2' }).fill('lot_number');
    await panel.getByRole('textbox', { name: 'Key for Piece 3' }).fill('serial_number');
    const preview = panel.locator('.filename-extractor-json-preview');
    await expect(preview).toContainText('"lot_number": "LOT01"');
    await expect(preview).toContainText('"serial_number": "SN0001"');

    // Pattern: {names} are the keys.
    await method.selectOption('pattern');
    await panel.getByRole('button', { name: /How does this work\?/ }).click();
    await expect(panel.getByRole('note')).toContainText('MC5007 LOT-06 SN 06001_V1.jpg');
    await sample.selectOption('MC5007 LOT-06 SN 06001_V1.png');
    await panel.getByRole('textbox', { name: 'Pattern' }).fill('{design_number} LOT-{lot_number} SN {serial_number}_{side}');
    await expect(preview).toContainText('"serial_number": "06001"');
    await expect(panel.getByText("2 of 3 files don't match and will upload without extracted metadata.")).toBeVisible();
    await panel.screenshot({ path: artifact('load-images-decoder-pattern.png') });

    // Regex: named groups pre-fill their key.
    await method.selectOption('regex');
    await sample.selectOption('scan-serialAB12C-cam3.png');
    await panel.getByRole('textbox', { name: 'Regex' }).fill('serial(?<serial_number>[A-Z0-9]+)-cam(\\d)');
    await expect(panel.getByRole('textbox', { name: 'Key for serial_number' })).toHaveValue('serial_number');
    await panel.getByRole('textbox', { name: 'Key for Group 2' }).fill('camera');
    await expect(preview).toContainText('"camera": "3"');

    await panel.getByRole('button', { name: 'Upload Images' }).click();
    await expect.poll(() => batchManifests.flat().length).toBe(3);
    const byName = Object.fromEntries(batchManifests.flat().map((entry) => [entry.filename, entry.metadata]));
    expect(byName['scan-serialAB12C-cam3.png']).toMatchObject({ serial_number: 'AB12C', camera: '3' });
  });
});
