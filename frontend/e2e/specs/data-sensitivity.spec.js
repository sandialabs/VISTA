const path = require('path');
const { test, expect } = require('@playwright/test');
const { mockInspectionWorkbenchRoutes } = require('../fixtures/inspectionWorkbenchMocks');

const artifact = (name) => path.resolve(__dirname, '../../artifacts', name);

const MARKING_TEXT = 'CUI // SENSITIVE';
const IMAGE_ID = 'img-ds-1';
const GROUP_ID = 'grp-ds-1';

const topBanner = (page) => page.getByRole('note', { name: 'Data sensitivity marking (top)' });
const bottomBanner = (page) => page.getByRole('note', { name: 'Data sensitivity marking (bottom)' });

// Registered after the workbench mocks, so these win for the gallery and
// image viewer requests and hand every other request back to them.
async function mockGalleryAndImageRoutes(page, projectId) {
  const image = {
    id: IMAGE_ID,
    project_id: projectId,
    filename: 'sensitive-part.png',
    content_type: 'image/png',
    size_bytes: 1024,
    metadata: {},
    group_id: GROUP_ID,
    deleted_at: null,
    storage_deleted: false,
  };
  await page.route(`**/api/groups/${GROUP_ID}`, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ id: GROUP_ID, project_id: projectId, identifier: 'SN-DS-1', display_name: 'SN-DS-1', image_count: 1 }),
  }));
  await page.route(`**/api/images/${IMAGE_ID}`, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(image),
  }));
  await page.route(`**/api/projects/${projectId}/images?**`, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify([image]),
  }));
}

test('the data sensitivity marking is configured in General and shown on every project page', async ({ page }) => {
  const { projectId, getSavedConfigurations } = await mockInspectionWorkbenchRoutes(page, {
    type: 'PT1',
    scenario: 'basic',
  });
  await mockGalleryAndImageRoutes(page, projectId);
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto('/', { waitUntil: 'networkidle' });
  await expect(page.getByRole('note', { name: /Data sensitivity marking/ })).toHaveCount(0);

  await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
  await expect(page.getByRole('note', { name: /Data sensitivity marking/ })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Project Configuration' }).click();
  const card = page.getByRole('region', { name: 'Data sensitivity' });
  await card.scrollIntoViewIfNeeded();
  await card.getByLabel('Enable data sensitivity marking').check();
  // Pausing mid-word must not save, blur, or disable the field; the text is
  // committed only when focus leaves it.
  const textInput = card.getByLabel('Sensitivity marking text');
  await textInput.click();
  await textInput.pressSequentially(MARKING_TEXT.slice(0, 5));
  await page.waitForTimeout(1200);
  await expect(textInput).toBeFocused();
  await expect(textInput).toBeEnabled();
  await textInput.pressSequentially(MARKING_TEXT.slice(5));
  await expect(textInput).toHaveValue(MARKING_TEXT);
  expect(getSavedConfigurations().some((saved) => saved?.data_sensitivity?.text)).toBe(false);

  // The picker writes the hex value into the text box, and the box drives the picker.
  await card.getByLabel('Banner color picker').fill('#ff8800');
  await expect(card.getByLabel('Banner color', { exact: true })).toHaveValue('#FF8800');
  // Like every configuration text box, the hex box saves when it loses focus.
  await card.getByLabel('Banner color', { exact: true }).fill('#502B85');
  await expect(card.getByLabel('Banner color picker')).toHaveValue('#ff8800');
  await card.getByLabel('Banner color', { exact: true }).press('Enter');
  await expect(card.getByLabel('Banner color picker')).toHaveValue('#502b85');
  await expect(card.getByTestId('data-sensitivity-banner-preview')).toHaveText(MARKING_TEXT);

  await page.getByRole('button', { name: 'Save Configuration' }).click();
  await expect.poll(() => getSavedConfigurations().at(-1)?.data_sensitivity).toEqual({
    enabled: true,
    text: MARKING_TEXT,
    color: '#502B85',
  });

  // The project page shows the marking at the top and bottom as soon as it saves.
  await expect(topBanner(page)).toHaveText(MARKING_TEXT);
  await expect(bottomBanner(page)).toHaveText(MARKING_TEXT);
  await expect(topBanner(page)).toHaveCSS('background-color', 'rgb(80, 43, 133)');
  await expect(topBanner(page)).toHaveCSS('color', 'rgb(255, 255, 255)');
  const topBox = await topBanner(page).boundingBox();
  expect(topBox.y).toBeLessThan(2);
  await page.screenshot({ path: artifact('data-sensitivity-configuration.png'), fullPage: true });

  // Every main tab keeps both banners, Inspection included.
  for (const tabName of ['Inspection', 'Project Data']) {
    const tab = page.getByRole('tab', { name: tabName });
    if (await tab.count()) {
      await tab.first().click();
      await expect(topBanner(page)).toHaveText(MARKING_TEXT);
      await expect(bottomBanner(page)).toHaveText(MARKING_TEXT);
    }
  }

  await page.goto(`/project/${projectId}/group/${GROUP_ID}`, { waitUntil: 'networkidle' });
  await expect(topBanner(page)).toHaveText(MARKING_TEXT);
  await expect(bottomBanner(page)).toHaveText(MARKING_TEXT);

  await page.goto(`/project/${projectId}/ungrouped`, { waitUntil: 'networkidle' });
  await expect(topBanner(page)).toHaveText(MARKING_TEXT);
  await expect(bottomBanner(page)).toHaveText(MARKING_TEXT);

  await page.goto(`/view/${IMAGE_ID}?project=${projectId}`, { waitUntil: 'networkidle' });
  await expect(topBanner(page)).toHaveText(MARKING_TEXT);
  await expect(bottomBanner(page)).toHaveText(MARKING_TEXT);
  await page.screenshot({ path: artifact('data-sensitivity-image-view.png'), fullPage: true });

  // Disabling the marking removes the banners.
  await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Project Configuration' }).click();
  await page.getByRole('region', { name: 'Data sensitivity' }).getByLabel('Enable data sensitivity marking').uncheck();
  await page.getByRole('button', { name: 'Save Configuration' }).click();
  await expect.poll(() => getSavedConfigurations().at(-1)?.data_sensitivity?.enabled).toBe(false);
  await expect(page.getByRole('note', { name: /Data sensitivity marking/ })).toHaveCount(0);
});
