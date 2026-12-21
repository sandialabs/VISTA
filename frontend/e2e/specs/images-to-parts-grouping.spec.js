const path = require('path');
const { test, expect } = require('@playwright/test');
const { mockFullInspectionWorkflowRoutes } = require('../fixtures/fullInspectionWorkflowMocks');
const { DEMO_FILENAME_SETS, DEMO_UNMATCHED_FILENAMES } = require('../../src/components/imagesToParts/demoFilenames');

const artifact = (name) => path.resolve(__dirname, '../../artifacts', name);

async function openWithImages(page, filenames, metadataFor = () => ({})) {
  const { projectId } = await mockFullInspectionWorkflowRoutes(page);
  const images = filenames.map((filename, index) => ({ id: `demo-${index + 1}`, filename, metadata: metadataFor(filename, index) }));
  await page.route(`**/api/projects/${projectId}/images-page**`, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ items: images, total: images.length, next_cursor: null, has_more: false }),
  }));
  await page.route(`**/api/projects/${projectId}/parts`, (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await page.route('**/api/images/*/thumbnail**', (route) => route.fulfill({
    status: 200,
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#94a3b8"/></svg>',
  }));
  await page.goto(`/project/${projectId}?tab=project_data&dataTab=images_to_parts`, { waitUntil: 'networkidle' });
  const panel = page.getByRole('tabpanel', { name: 'Images to Parts' });
  await expect(panel.getByRole('combobox', { name: 'Parsing method' })).toBeVisible();
  return panel;
}

// Pattern/Regex: click the extracted-piece chip for a field (click order = naming order).
const clickField = (panel, label) => panel.getByRole('group', { name: 'Sample filename values' })
  .getByRole('button', { name: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: `) })
  .click();
// Metadata: pick a key in the trailing "Choose a key…" dropdown.
const addMetadataKey = (panel, key) => panel.getByRole('group', { name: 'Metadata keys' }).getByRole('combobox').last().selectOption(key);
const previewOptions = (panel) => panel.getByRole('combobox', { name: 'Preview part' }).locator('option');
const expectedOptions = (expectedParts) => Object.entries(expectedParts)
  .map(([name, count]) => `Part ${name} (${count} image${count === 1 ? '' : 's'})`);

test.describe('Images to Parts filename grouping methods', () => {
  test('Simple (delimiter) works with any delimiter typed into the text box', async ({ page }) => {
    const sets = ['underscore', 'hyphen', 'space', 'multiChar', 'dot'].map((name) => DEMO_FILENAME_SETS[name]);
    for (const set of sets) {
      const panel = await openWithImages(page, [...set.filenames, ...DEMO_UNMATCHED_FILENAMES]);
      const delimiter = panel.getByRole('textbox', { name: 'Delimiter' });
      await expect(delimiter).toHaveValue('');
      await expect(panel.getByRole('button', { name: 'Assign Parts' })).toBeDisabled();

      // Pick a sample from this set so its pieces are shown.
      await panel.getByRole('combobox', { name: 'Sample filename' }).selectOption(set.filenames[0]);
      await delimiter.fill(set.delimiter);
      for (const position of set.groupByPieces) {
        await panel.getByRole('button', { name: new RegExp(`^Piece ${position}:`) }).click();
      }
      await expect(previewOptions(panel)).toHaveText(expectedOptions(set.expectedParts));
      await expect(panel.getByRole('button', { name: 'Assign Parts' })).toBeEnabled();
    }
  });

  test('Pattern handles mixed spaces, hyphens and underscores; click order sets the part name', async ({ page }) => {
    const set = DEMO_FILENAME_SETS.mixedPattern;
    const panel = await openWithImages(page, [...set.filenames, ...DEMO_UNMATCHED_FILENAMES]);
    await panel.getByRole('combobox', { name: 'Parsing method' }).selectOption('pattern');
    await panel.getByRole('combobox', { name: 'Sample filename' }).selectOption(set.filenames[0]);

    await panel.getByRole('button', { name: /How does this work\?/ }).click();
    await expect(panel.getByRole('note')).toContainText('{model} LOT-{lot} SN {serial}_{view}');

    await panel.getByRole('textbox', { name: 'Pattern' }).fill('{model} LOT-{lot');
    await expect(panel.getByRole('alert')).toContainText('Unclosed "{"');
    await panel.getByRole('textbox', { name: 'Pattern' }).fill(set.pattern);
    const values = panel.getByRole('group', { name: 'Sample filename values' });
    await expect(values.getByRole('button')).toHaveText([/model\s*MC5007/, /lot\s*06/, /serial\s*06001/, /view\s*V1/]);
    await expect(panel.getByText('Group parts by')).toHaveCount(0);

    for (const field of set.groupByFields) await clickField(panel, field);
    await expect(values.getByRole('button', { name: /^lot: / })).toContainText('#1');
    await expect(values.getByRole('button', { name: /^serial: / })).toContainText('#2');
    await expect(panel.locator('.filename-grouping-partname strong')).toHaveText('06-06001');
    await expect(previewOptions(panel)).toHaveText(expectedOptions(set.expectedParts));
    await expect(panel.getByText(`Matched ${set.filenames.length} of ${set.filenames.length + DEMO_UNMATCHED_FILENAMES.length} unassigned images`)).toBeVisible();
    await panel.getByRole('button', { name: `Show ${DEMO_UNMATCHED_FILENAMES.length} unmatched` }).click();
    for (const filename of DEMO_UNMATCHED_FILENAMES) {
      await expect(panel.getByRole('list', { name: 'Unmatched images' })).toContainText(filename);
    }

    await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' });
    await panel.getByRole('region', { name: 'Automatically assign images to parts' }).screenshot({ path: artifact('images-to-parts-grouping-pattern.png') });

    // Unclick lot and click it again: serial now comes first.
    await clickField(panel, 'lot');
    await clickField(panel, 'lot');
    await expect(values.getByRole('button', { name: /^serial: / })).toContainText('#1');
    await expect(previewOptions(panel).first()).toHaveText('Part 06001-06 (2 images)');
  });

  test('Regex shows upload-style validation, named groups and ignore case', async ({ page }) => {
    const set = DEMO_FILENAME_SETS.regex;
    const panel = await openWithImages(page, [...set.filenames, 'scan-2026-12-22T000000Z-SERIALQQ1-cam2.png']);
    await panel.getByRole('combobox', { name: 'Parsing method' }).selectOption('regex');
    const input = panel.getByRole('textbox', { name: 'Regex' });

    await input.fill('serial(?<serial>[A-Z0-9]+');
    await expect(panel.getByRole('alert')).toContainText('Invalid regex:');
    await input.fill(set.regex);
    await clickField(panel, 'serial');
    await expect(previewOptions(panel)).toHaveText(expectedOptions(set.expectedParts));

    await panel.getByRole('checkbox', { name: 'Ignore case' }).check();
    await expect(previewOptions(panel)).toHaveText([...expectedOptions(set.expectedParts), 'Part QQ1 (1 image)']);
    await panel.getByRole('region', { name: 'Automatically assign images to parts' }).screenshot({ path: artifact('images-to-parts-grouping-regex.png') });
  });

  test('settings are remembered after a reload', async ({ page }) => {
    const set = DEMO_FILENAME_SETS.mixedPattern;
    let panel = await openWithImages(page, set.filenames);
    await panel.getByRole('combobox', { name: 'Parsing method' }).selectOption('pattern');
    await panel.getByRole('textbox', { name: 'Pattern' }).fill(set.pattern);
    await clickField(panel, 'serial');
    await page.reload({ waitUntil: 'networkidle' });
    panel = page.getByRole('tabpanel', { name: 'Images to Parts' });
    await expect(panel.getByRole('combobox', { name: 'Parsing method' })).toHaveValue('pattern');
    await expect(panel.getByRole('textbox', { name: 'Pattern' })).toHaveValue(set.pattern);
    await expect(panel.getByRole('group', { name: 'Sample filename values' }).getByRole('button', { name: /^serial: / })).toContainText('#1');
  });
  test('Metadata is the last method, uses the same rows, and groups by several keys', async ({ page }) => {
    const metadata = [
      { lot_number: '06', serial_number: 'SN06001' },
      { lot_number: '06', serial_number: 'sn06001' },
      { lot_number: '07', serial_number: 'SN07001' },
      { lot_number: '07' },
    ];
    const filenames = ['m1.png', 'm2.png', 'm3.png', 'm4.png'];
    const panel = await openWithImages(page, filenames, (_, index) => metadata[index]);
    const method = panel.getByRole('combobox', { name: 'Parsing method' });
    await expect(method.locator('option')).toHaveText(['Simple (delimiter)', 'Pattern', 'Regex', 'Metadata']);
    await expect(panel.getByRole('checkbox', { name: 'Use metadata labels for autoassign' })).toHaveCount(0);

    // Row 3 and row 4 stay in the same vertical position across all four methods.
    const rowTops = async () => {
      const rows = panel.locator('.filename-grouping > .filename-grouping-row, .filename-grouping > .filename-grouping-method');
      return rows.evaluateAll((nodes) => nodes.slice(0, 3).map((node) => Math.round(node.getBoundingClientRect().top)));
    };
    const baseline = await rowTops();
    for (const value of ['pattern', 'regex', 'metadata', 'simple']) {
      await method.selectOption(value);
      expect(await rowTops()).toEqual(baseline);
    }

    await method.selectOption('metadata');
    await expect(panel.getByText('Metadata key', { exact: true })).toBeVisible();
    const keys = panel.getByRole('group', { name: 'Metadata keys' });
    await expect(keys.getByRole('combobox')).toHaveCount(1);
    await expect(keys.getByRole('combobox').first()).toHaveValue('');
    const sample = panel.getByRole('combobox', { name: 'Sample filename' });
    await expect(sample).toHaveValue('m1.png');
    const sampleValues = panel.getByRole('list', { name: 'Sample metadata values' });
    const partName = panel.locator('.filename-grouping-partname strong');

    await addMetadataKey(panel, 'lot_number');
    await expect(keys.getByRole('combobox')).toHaveCount(2);
    await addMetadataKey(panel, 'serial_number');
    await expect(sampleValues.getByRole('listitem')).toHaveText([/lot_number\s*06/, /serial_number\s*SN06001/]);
    await expect(partName).toHaveText('06-SN06001');
    await sample.selectOption('m3.png');
    await expect(partName).toHaveText('07-SN07001');
    await sample.selectOption('m4.png');
    await expect(panel.getByRole('alert')).toContainText('no value for serial_number');
    await expect(partName).toHaveCount(0);
    await sample.selectOption('m1.png');
    await expect(previewOptions(panel)).toHaveText(['Part 06-SN06001 (2 images)', 'Part 07-SN07001 (1 image)']);
    await expect(panel.getByText('Matched 3 of 4 unassigned images')).toBeVisible();

    const ignoreCase = panel.getByRole('checkbox', { name: 'Ignore case' });
    await expect(ignoreCase).toBeChecked();
    await ignoreCase.uncheck();
    await expect(previewOptions(panel)).toHaveText(['Part 06-sn06001 (1 image)', 'Part 06-SN06001 (1 image)', 'Part 07-SN07001 (1 image)']);

    await panel.getByRole('region', { name: 'Automatically assign images to parts' }).screenshot({ path: artifact('images-to-parts-grouping-metadata.png') });

    // Removing the first key shifts serial_number into first place.
    await keys.getByRole('button', { name: 'Remove metadata key lot_number' }).click();
    await expect(keys.getByRole('combobox').first()).toHaveValue('serial_number');
    await expect(partName).toHaveText('SN06001');
  });
});
