const path = require('path');
const { test, expect } = require('@playwright/test');
const { mockInspectionWorkbenchRoutes } = require('../fixtures/inspectionWorkbenchMocks');

const artifact = (name) => path.resolve(__dirname, '../../artifacts', name);

const baseConfiguration = (defectTypes) => ({
  image_modalities: [{ id: 'visual', label: 'Visual', calibration_required: false }],
  part_views: [{ id: 'front', label: 'Front', required_modalities: ['visual'], source: 'manual' }],
  ...(defectTypes === undefined ? {} : { defect_types: defectTypes }),
  display_settings: { inspection_tile_max_columns: 8 },
});

async function openGeneralConfiguration(page, mockConfiguration) {
  const mocks = await mockInspectionWorkbenchRoutes(page, { scenario: 'basic', mockConfiguration });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/project/${mocks.projectId}`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Project Configuration' }).click();
  const section = page.getByRole('region', { name: 'Defect types' });
  await section.scrollIntoViewIfNeeded();
  return { ...mocks, section };
}

test('a project without defect types shows only the Add Defect Type button', async ({ page }) => {
  // No defect_types key at all, as for a newly created project.
  const { section } = await openGeneralConfiguration(page, baseConfiguration(undefined));
  await expect(section.getByRole('button', { name: 'Add Defect Type' })).toBeVisible();
  await expect(section.getByText('No defect types configured yet.')).toBeVisible();
  await expect(section.getByRole('textbox')).toHaveCount(0);
  await expect(section.getByText('DefectType1')).toHaveCount(0);
  await section.screenshot({ path: artifact('defect-types-empty.png') });
});

test('defect types are compact, color-accented cards that expand to show details', async ({ page }) => {
  const { section, getSavedConfigurations } = await openGeneralConfiguration(page, baseConfiguration([]));
  const add = section.getByRole('button', { name: 'Add Defect Type' });

  const names = ['Crack', 'Corrosion', 'Dent', 'Porosity', 'Scratch'];
  for (const [index, name] of names.entries()) {
    await add.click();
    const nameInput = section.getByLabel(`Defect type name ${index + 1}`);
    await expect(nameInput).toBeFocused();
    await nameInput.fill(name);
    await nameInput.press('Enter');
  }
  await section.getByLabel('Defect type definition 1').waitFor({ state: 'hidden' });

  // Each card gets a distinct palette color.
  const colors = await Promise.all(names.map((_, index) => (
    section.getByLabel(`Defect type color picker ${index + 1}`).inputValue()
  )));
  expect(new Set(colors).size).toBe(names.length);

  // Collapsed cards are a single compact row.
  const firstCard = section.getByTestId('defect-type-card-1');
  await page.getByRole('heading', { name: 'Defect Types' }).click();
  const collapsedBox = await firstCard.boundingBox();
  expect(collapsedBox.height).toBeLessThan(48);
  await expect(section.getByLabel('Defect type definition 1')).toBeHidden();
  await section.screenshot({ path: artifact('defect-types-collapsed.png') });

  // Clicking into a card reveals the hex color and definition.
  await section.getByLabel('Defect type name 1').click();
  await expect(section.getByLabel('Defect type definition 1')).toBeVisible();
  // Text fields save only when they lose focus.
  await section.getByLabel('Defect type definition 1').fill('Linear fracture in the surface');
  await page.waitForTimeout(1000);
  expect(JSON.stringify(getSavedConfigurations())).not.toContain('Linear fracture in the surface');
  await section.getByLabel('Defect type color 1').fill('#7c3aed');
  await expect(section.getByLabel('Defect type color picker 1')).toHaveValue('#ef4444');
  await section.getByLabel('Defect type color 1').press('Enter');
  await expect(section.getByLabel('Defect type color picker 1')).toHaveValue('#7c3aed');
  await expect(firstCard).toHaveCSS('border-left-color', 'rgb(124, 58, 237)');
  await section.screenshot({ path: artifact('defect-types-expanded.png') });

  // The native picker also drives the color; shared colors are allowed.
  await section.getByLabel('Defect type color picker 2').fill('#7c3aed');
  await expect(section.getByText(/Defect type colors must be/)).toHaveCount(0);

  // Leaving the card collapses it and shows a definition preview.
  await page.getByRole('heading', { name: 'Defect Types' }).click();
  await expect(section.getByLabel('Defect type definition 1')).toBeHidden();
  await expect(firstCard.locator('.config-entry-definition-preview')).toHaveText('Linear fracture in the surface');

  // Duplicate names are flagged on the card.
  await section.getByLabel('Defect type name 3').fill('crack');
  await section.getByLabel('Defect type name 3').press('Enter');
  await expect(section.getByText('Name is already used by another defect type.')).toHaveCount(2);
  await section.screenshot({ path: artifact('defect-types-duplicate.png') });
  await section.getByLabel('Defect type name 3').fill('Dent');
  await section.getByLabel('Defect type name 3').blur();

  await section.getByLabel('Remove defect type 4').click();
  const confirm = section.getByRole('button', { name: 'Confirm remove defect type 4' });
  await expect(confirm).toBeVisible();
  await expect(confirm).toHaveCSS('color', 'rgb(255, 255, 255)');
  await section.screenshot({ path: artifact('defect-types-confirm-remove.png'), animations: 'disabled' });
  await confirm.click();
  await expect(section.getByRole('listitem')).toHaveCount(4);

  await expect.poll(() => {
    const config = getSavedConfigurations().at(-1)?.payload?.config;
    return JSON.stringify(config?.defect_types?.map((entry) => [entry.name, entry.color]));
  }).toBe(JSON.stringify([
    ['Crack', '#7c3aed'],
    ['Corrosion', '#7c3aed'],
    ['Dent', colors[2]],
    ['Scratch', colors[4]],
  ]));
});

test('defect type cards stack in one column on narrow screens', async ({ page }) => {
  const { section } = await openGeneralConfiguration(page, baseConfiguration([
    { name: 'Crack', color: '#ef4444', definition: 'Linear fracture' },
    { name: 'A very long defect type name that should be truncated in the compact row', color: '#3b82f6', definition: '' },
  ]));
  await page.setViewportSize({ width: 420, height: 900 });
  await section.scrollIntoViewIfNeeded();
  const first = await section.getByTestId('defect-type-card-1').boundingBox();
  const second = await section.getByTestId('defect-type-card-2').boundingBox();
  expect(second.y).toBeGreaterThan(first.y + first.height - 1);
  const sectionBox = await section.boundingBox();
  expect(second.x + second.width).toBeLessThanOrEqual(sectionBox.x + sectionBox.width + 1);
  await section.screenshot({ path: artifact('defect-types-narrow.png') });
});
