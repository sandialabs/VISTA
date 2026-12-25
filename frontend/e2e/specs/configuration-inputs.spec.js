const path = require('path');
const { test, expect } = require('@playwright/test');
const { mockInspectionWorkbenchRoutes } = require('../fixtures/inspectionWorkbenchMocks');

const artifact = (name) => path.resolve(__dirname, '../../artifacts', name);

const configuration = {
  image_modalities: [{ id: 'visual', label: 'Visual', calibration_required: false }],
  part_views: [{ id: 'front', label: 'Front', required_modalities: ['visual'], source: 'manual' }],
  defect_types: [{ name: 'Crack', color: '#ef4444', definition: 'Linear fracture' }],
  display_settings: { inspection_tile_max_columns: 8 },
  data_sensitivity: { enabled: true, text: 'CUI', color: '#007A33' },
  ncr_configuration: {
    failure_codes: [{ code: 'FC-01', description: 'Porosity' }],
    disposition_codes: [{ code: 'RWK', description: 'Rework' }],
  },
  calibration: {
    pixels_per_mm: 10,
    pixels_per_inch: 254,
    unit: 'mm',
    rules: [{
      id: 'r1',
      metadata_key: 'modality',
      metadata_value: 'optical',
      unit: 'mm',
      pixels_per_mm: 8,
      pixels_per_inch: 8 * 25.4,
      updated_at: null,
    }],
  },
};

const images = [{
  id: 'img-1',
  project_id: 'proj-inspection',
  filename: 'a.png',
  metadata: { modality: 'optical' },
  deleted_at: null,
}];

async function openConfiguration(page) {
  const mocks = await mockInspectionWorkbenchRoutes(page, {
    scenario: 'basic',
    mockConfiguration: JSON.parse(JSON.stringify(configuration)),
    images,
  });
  await page.route(`**/api/projects/${mocks.projectId}/classes`, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify([{ id: 'ic1', name: 'Porosity', description: 'Gas pockets' }]),
  }));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/project/${mocks.projectId}`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Project Configuration' }).click();
  await page.getByLabel('Image class name 1').waitFor();
  return mocks;
}

const subtab = (page, name) => page.getByRole('tablist', { name: 'Configuration sections' })
  .getByRole('tab', { name, exact: true });

// Every text box, number box, textarea and dropdown on the current subtab.
async function fieldStyles(page) {
  return page.locator('.project-configuration-panel [role="tabpanel"]').evaluate((panel) => (
    [...panel.querySelectorAll('input, textarea, select')]
      .filter((el) => !['checkbox', 'radio', 'color', 'file', 'hidden'].includes(el.type))
      .filter((el) => el.offsetParent !== null)
      .map((el) => {
        const style = getComputedStyle(el);
        return {
          name: el.getAttribute('aria-label') || el.id,
          tag: el.tagName,
          className: el.className,
          height: el.getBoundingClientRect().height,
          borderWidth: style.borderTopWidth,
          radius: style.borderTopLeftRadius,
          fontSize: style.fontSize,
          paddingLeft: style.paddingLeft,
        };
      })
  ));
}

test('every text entry and dropdown in all three configuration tabs shares one style', async ({ page }) => {
  await openConfiguration(page);
  const seen = [];
  for (const name of ['General', 'Calibration', 'NCR Configuration']) {
    await subtab(page, name).click();
    await page.waitForTimeout(150);
    const fields = await fieldStyles(page);
    expect(fields.length, `${name} has fields`).toBeGreaterThan(0);
    for (const field of fields) {
      const where = `${name}: ${field.name}`;
      expect(field.className, where).toContain('config-input');
      expect(field.borderWidth, where).toBe('1px');
      expect(field.radius, where).toBe('6px');
      expect(field.paddingLeft, where).toBe('8px');
      expect(field.fontSize, where).toBe(fields[0].fontSize);
      if (field.tag === 'TEXTAREA') expect(field.height, where).toBeGreaterThanOrEqual(32);
      else expect(Math.round(field.height), where).toBe(32);
    }
    seen.push(...fields.map((field) => `${name}: ${field.name}`));
    await page.locator('.project-configuration-panel').screenshot({
      path: artifact(`configuration-inputs-${name.toLowerCase().replace(/\s+/g, '-')}.png`),
    });
  }
  // The inventory covers every kind of field.
  for (const expected of [
    'General: Defect type name 1', 'General: Maximum inspection images per row', 'General: data-sensitivity-text',
    'General: Source project', 'Calibration: Pixels per millimeter', 'Calibration: Calibration 1 pixels per millimeter',
    'Calibration: Calibration 1 metadata key', 'NCR Configuration: Failure Codes code 1',
  ]) {
    expect(seen.some((entry) => entry.startsWith(expected)), expected).toBe(true);
  }
});

test('focus, invalid, and read-only states look the same everywhere', async ({ page }) => {
  await openConfiguration(page);
  const blueRing = 'rgba(37, 99, 235, 0.15) 0px 0px 0px 2px';
  const focusStyle = async (locator) => {
    await locator.focus();
    await page.waitForTimeout(200);
    return locator.evaluate((el) => {
      const style = getComputedStyle(el);
      return { border: style.borderTopColor, shadow: style.boxShadow };
    });
  };

  const general = [
    page.getByLabel('Maximum inspection images per row'),
    page.locator('#data-sensitivity-text'),
    page.getByLabel('Defect type name 1'),
  ];
  for (const locator of general) {
    expect(await focusStyle(locator)).toEqual({ border: 'rgb(37, 99, 235)', shadow: blueRing });
  }
  // Access Group is grey and read-only.
  const accessGroup = page.getByRole('textbox', { name: 'Access Group' });
  expect(await accessGroup.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(241, 245, 249)');

  await subtab(page, 'Calibration').click();
  // The global calibration scale uses the shared blue focus, not teal.
  expect(await focusStyle(page.getByLabel('Pixels per millimeter', { exact: true })))
    .toEqual({ border: 'rgb(37, 99, 235)', shadow: blueRing });
  const advanced = page.getByLabel('Calibration 1 pixels per millimeter');
  await advanced.fill('-5');
  await advanced.press('Enter');
  await expect(advanced).toHaveAttribute('aria-invalid', 'true');
  await expect.poll(() => advanced.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe('rgb(220, 38, 38)');
  await page.locator('#configuration-calibration-panel').screenshot({ path: artifact('configuration-inputs-calibration-invalid.png') });
  await expect(page.getByRole('button', { name: 'Save Configuration' })).toBeDisabled();
  await advanced.fill('8');
  await advanced.press('Enter');
  await expect(page.getByRole('button', { name: 'Save Configuration' })).toBeEnabled();

  await subtab(page, 'NCR Configuration').click();
  expect(await focusStyle(page.getByLabel('Failure Codes code 1')))
    .toEqual({ border: 'rgb(37, 99, 235)', shadow: blueRing });
});

test('no configuration text entry saves while typing; each saves when it loses focus', async ({ page }) => {
  const { getSavedConfigurations } = await openConfiguration(page);
  const saved = () => getSavedConfigurations().map(({ payload }) => payload?.config).filter(Boolean);
  const latest = () => saved().at(-1);

  const fields = [
    {
      tab: 'General',
      locator: () => page.getByLabel('Maximum inspection images per row'),
      value: '12',
      check: (config) => config?.display_settings?.inspection_tile_max_columns === 12,
    },
    {
      tab: 'General',
      locator: () => page.locator('#data-sensitivity-text'),
      value: 'SECRET',
      check: (config) => config?.data_sensitivity?.text === 'SECRET',
    },
    {
      tab: 'General',
      locator: () => page.locator('#data-sensitivity-color-hex'),
      value: '#502B85',
      check: (config) => config?.data_sensitivity?.color === '#502B85',
    },
    {
      tab: 'General',
      locator: () => page.getByLabel('Defect type name 1'),
      value: 'Hairline crack',
      check: (config) => config?.defect_types?.[0]?.name === 'Hairline crack',
    },
    {
      tab: 'Calibration',
      locator: () => page.getByLabel('Pixels per millimeter', { exact: true }),
      value: '12',
      check: (config) => config?.calibration?.pixels_per_mm === 12,
    },
    {
      tab: 'Calibration',
      locator: () => page.getByLabel('Calibration 1 pixels per millimeter'),
      value: '9',
      check: (config) => config?.calibration?.rules?.[0]?.pixels_per_mm === 9,
    },
    {
      tab: 'NCR Configuration',
      locator: () => page.getByLabel('Failure Codes code 1'),
      value: 'FC-09',
      check: (config) => config?.ncr_configuration?.failure_codes?.[0]?.code === 'FC-09',
    },
    {
      tab: 'NCR Configuration',
      locator: () => page.getByLabel('Disposition Codes description 1'),
      value: 'Rework in place',
      check: (config) => config?.ncr_configuration?.disposition_codes?.[0]?.description === 'Rework in place',
    },
  ];

  for (const field of fields) {
    await subtab(page, field.tab).click();
    const input = field.locator();
    await input.click();
    await input.fill('');
    await input.pressSequentially(field.value, { delay: 30 });
    await page.waitForTimeout(900);
    expect(saved().some(field.check), `${field.value} not saved while typing`).toBe(false);
    await expect(input).toBeFocused();
    await input.blur();
    await expect.poll(() => field.check(latest()), { timeout: 5000, message: `${field.value} saved on blur` }).toBe(true);
  }
});

test('read-only projects disable every configuration text entry', async ({ page }) => {
  const mocks = await mockInspectionWorkbenchRoutes(page, {
    scenario: 'basic',
    mockConfiguration: JSON.parse(JSON.stringify(configuration)),
    images,
  });
  await page.route(`**/api/projects/${mocks.projectId}`, async (route) => {
    if (route.request().method() !== 'GET') { await route.fallback(); return; }
    await route.fulfill({ status: 200, contentType: 'application/json', json: { ...mocks.getProject(), is_archived: true } });
  });
  await page.route(`**/api/projects/${mocks.projectId}/classes`, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: '[]',
  }));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/project/${mocks.projectId}`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Project Configuration' }).click();
  await page.getByLabel('Defect type name 1').waitFor();
  for (const name of ['General', 'Calibration', 'NCR Configuration']) {
    await subtab(page, name).click();
    await page.waitForTimeout(150);
    const editable = await page.locator('.project-configuration-panel [role="tabpanel"]').evaluate((panel) => (
      [...panel.querySelectorAll('input, textarea, select')]
        .filter((el) => !['checkbox', 'radio', 'color', 'file', 'hidden'].includes(el.type))
        .filter((el) => el.offsetParent !== null && !el.disabled && !el.readOnly)
        .map((el) => el.getAttribute('aria-label') || el.id)
    ));
    expect(editable, `${name} editable fields on an archived project`).toEqual([]);
  }
});
