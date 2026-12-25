const path = require('path');
const { test, expect } = require('@playwright/test');
const { mockInspectionWorkbenchRoutes } = require('../fixtures/inspectionWorkbenchMocks');

const artifact = (name) => path.resolve(__dirname, '../../artifacts', name);

// In-memory image class API, registered after the workbench mocks so these
// routes win for /classes requests.
async function mockImageClassRoutes(page, projectId, initial = []) {
  let classes = initial.map((entry) => ({ ...entry }));
  let nextId = 1;
  const requests = [];
  await page.route(`**/api/projects/${projectId}/classes`, async (route) => {
    const method = route.request().method();
    if (method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(classes) });
      return;
    }
    if (method === 'POST') {
      const body = route.request().postDataJSON();
      requests.push({ method, body });
      if (classes.some((entry) => entry.name.toLowerCase() === body.name.toLowerCase())) {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ detail: `An image class named '${body.name}' already exists in this project` }),
        });
        return;
      }
      const created = { id: `ic-${nextId}`, project_id: projectId, name: body.name, description: body.description };
      nextId += 1;
      classes = [...classes, created];
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) });
      return;
    }
    await route.fallback();
  });
  await page.route('**/api/classes/*', async (route) => {
    const method = route.request().method();
    const id = route.request().url().split('/').at(-1);
    if (method === 'PATCH') {
      const body = route.request().postDataJSON();
      requests.push({ method, id, body });
      classes = classes.map((entry) => (entry.id === id ? { ...entry, ...body } : entry));
      const updated = classes.find((entry) => entry.id === id);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(updated) });
      return;
    }
    if (method === 'DELETE') {
      requests.push({ method, id });
      classes = classes.filter((entry) => entry.id !== id);
      await route.fulfill({ status: 204, body: '' });
      return;
    }
    await route.fallback();
  });
  return { requests, getClasses: () => classes };
}

async function openGeneral(page, initialClasses = []) {
  const mocks = await mockInspectionWorkbenchRoutes(page, { scenario: 'basic' });
  const api = await mockImageClassRoutes(page, mocks.projectId, initialClasses);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/project/${mocks.projectId}`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Project Configuration' }).click();
  const section = page.getByRole('region', { name: 'Image classes' });
  await section.scrollIntoViewIfNeeded();
  return { ...mocks, ...api, section };
}

test('Image Classes starts with only the Add Image Class button and no status line', async ({ page }) => {
  const { section } = await openGeneral(page);
  await expect(section.getByRole('button', { name: 'Add Image Class' })).toBeVisible();
  await expect(section.getByText('No image classes defined yet.')).toBeVisible();
  await expect(section.getByRole('textbox')).toHaveCount(0);
  await expect(section.locator('input[type="color"]')).toHaveCount(0);
  await section.screenshot({ path: artifact('image-classes-empty.png') });
});

test('image classes are compact cards: add, edit on blur, and remove with a red confirmation', async ({ page }) => {
  const { section, requests, getClasses } = await openGeneral(page);
  const add = section.getByRole('button', { name: 'Add Image Class' });

  // Add three classes. Each draft is created when its name is committed.
  const names = ['Porosity', 'Crack', 'Inclusion'];
  for (const [index, name] of names.entries()) {
    await add.click();
    const nameInput = section.getByLabel(`Image class name ${index + 1}`);
    await expect(nameInput).toBeFocused();
    await expect(add).toBeDisabled();
    await nameInput.fill(name);
    await nameInput.press('Enter');
    await expect(add).toBeEnabled();
  }
  await expect(section.getByLabel('3 image classes')).toBeVisible();
  expect(getClasses().map((entry) => entry.name)).toEqual(names);

  // A blank draft is discarded when focus leaves it.
  await add.click();
  await expect(section.getByRole('listitem')).toHaveCount(4);
  await page.getByRole('heading', { name: 'Image Classes' }).click();
  await expect(section.getByRole('listitem')).toHaveCount(3);

  // Collapsed cards are single compact rows.
  const firstCard = section.getByTestId('image-class-card-1');
  const collapsed = await firstCard.boundingBox();
  expect(collapsed.height).toBeLessThan(48);
  await expect(section.getByLabel('Image class definition 1')).toBeHidden();
  await section.screenshot({ path: artifact('image-classes-collapsed.png') });

  // Editing sends nothing until the field loses focus.
  await section.getByLabel('Image class name 1').click();
  const definition = section.getByLabel('Image class definition 1');
  await expect(definition).toBeVisible();
  await definition.fill('Gas pockets in the casting');
  await page.waitForTimeout(700);
  expect(requests.filter((entry) => entry.method === 'PATCH')).toHaveLength(0);
  await section.screenshot({ path: artifact('image-classes-expanded.png') });
  await page.getByRole('heading', { name: 'Image Classes' }).click();
  await expect.poll(() => requests.filter((entry) => entry.method === 'PATCH').length).toBe(1);
  expect(requests.at(-1).body).toEqual({ description: 'Gas pockets in the casting' });
  await expect(firstCard.locator('.config-entry-definition-preview')).toHaveText('Gas pockets in the casting');

  // Duplicate names are blocked on the card and the text stays.
  const second = section.getByLabel('Image class name 2');
  await second.fill('porosity');
  await second.press('Enter');
  await expect(section.getByTestId('image-class-card-2').getByText('A class with this name already exists.')).toBeVisible();
  await section.screenshot({ path: artifact('image-classes-duplicate.png') });
  await second.fill('Hairline crack');
  await second.blur();
  await expect.poll(() => getClasses()[1].name).toBe('Hairline crack');

  // Remove asks for a red inline confirmation.
  await section.getByLabel('Remove image class 3').click();
  const confirm = section.getByRole('button', { name: 'Confirm remove image class 3' });
  await expect(confirm).toBeVisible();
  await expect(confirm).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(section.getByText('It is also removed from every image it is applied to.')).toBeVisible();
  await section.screenshot({ path: artifact('image-classes-confirm-remove.png') });
  await section.getByRole('button', { name: 'Cancel' }).click();
  await expect(section.getByRole('listitem')).toHaveCount(3);
  await section.getByLabel('Remove image class 3').click();
  await confirm.click();
  await expect(section.getByRole('listitem')).toHaveCount(2);
  expect(getClasses().map((entry) => entry.name)).toEqual(['Porosity', 'Hairline crack']);

  // No success status line at any point.
  await expect(section.getByText(/^(Added|Saved|Removed) image class/)).toHaveCount(0);

  // Defect Types and Image Classes cards line up the same way.
  const defectTypes = page.getByRole('region', { name: 'Defect types' });
  await expect(defectTypes.locator('.config-entry-list')).toBeVisible();
  await page.getByRole('tabpanel', { name: 'General configuration' }).screenshot({
    path: artifact('general-defect-types-and-image-classes.png'),
  });
});

test('image class cards stack in one column on narrow screens', async ({ page }) => {
  const { section } = await openGeneral(page, [
    { id: 'a', name: 'Porosity', description: 'Gas pockets' },
    { id: 'b', name: 'A very long image class name that should be truncated in the compact row', description: null },
  ]);
  await page.setViewportSize({ width: 420, height: 900 });
  await section.scrollIntoViewIfNeeded();
  const first = await section.getByTestId('image-class-card-1').boundingBox();
  const second = await section.getByTestId('image-class-card-2').boundingBox();
  expect(second.y).toBeGreaterThan(first.y + first.height - 1);
  const sectionBox = await section.boundingBox();
  expect(second.x + second.width).toBeLessThanOrEqual(sectionBox.x + sectionBox.width + 1);
  await section.screenshot({ path: artifact('image-classes-narrow.png') });
});

test('Defect Types and Image Classes titles sit level with their Add buttons at every width', async ({ page }) => {
  await openGeneral(page, [{ id: 'a', name: 'Porosity', description: null }]);
  await page.getByLabel('Image class name 1').waitFor();
  for (const width of [1920, 1600, 1440, 1280, 1024, 768, 420, 360, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [label, button] of [['Defect types', 'Add Defect Type'], ['Image classes', 'Add Image Class']]) {
      const section = page.getByRole('region', { name: label });
      const title = await section.getByRole('heading', { level: 3 }).first().boundingBox();
      const add = await section.getByRole('button', { name: button }).boundingBox();
      const sectionBox = await section.boundingBox();
      const titleMiddle = title.y + title.height / 2;
      const addMiddle = add.y + add.height / 2;
      expect(Math.abs(titleMiddle - addMiddle), `${label} at ${width}px`).toBeLessThan(2);
      expect(add.x + add.width, `${label} button inside card at ${width}px`).toBeLessThanOrEqual(sectionBox.x + sectionBox.width);
    }
  }
});
