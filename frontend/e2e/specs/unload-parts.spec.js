const path = require('path');
const { test, expect } = require('@playwright/test');
const { mockFullInspectionWorkflowRoutes } = require('../fixtures/fullInspectionWorkflowMocks');

const artifact = (name) => path.resolve(__dirname, '../../artifacts', name);
const beforeScreenshotPath = artifact('unload-parts-before.png');
const afterScreenshotPath = artifact('unload-parts-after.png');
const lockedScreenshotPath = artifact('unload-parts-locked.png');

// Images that match the fixture parts' source_images, plus one unassigned image.
const PROJECT_IMAGES = [
  { id: 'img-a-front', filename: 'part-a-front.png', metadata: {} },
  { id: 'img-a-back', filename: 'part-a-back.png', metadata: {} },
  { id: 'img-b-front', filename: 'part-b-front.png', metadata: {} },
  { id: 'img-loose', filename: 'loose-image.png', metadata: {} },
];

async function mockUnloadRoutes(page, { project = null } = {}) {
  const mocks = await mockFullInspectionWorkflowRoutes(page);
  const { projectId, getParts } = mocks;
  const state = {
    visibleParts: [...getParts()],
    bulkDeleteCount: 0,
    partsGetCount: 0,
    summaryGetCount: 0,
    imageRequests: [],
  };

  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname === `/api/projects/${projectId}/images` || pathname === `/api/projects/${projectId}/images-page`) {
      state.imageRequests.push(`${request.method()} ${pathname}`);
    }
  });

  if (project) {
    await page.route(`**/api/projects/${projectId}`, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...project, id: projectId }) });
    });
  }
  await page.route(`**/api/projects/${projectId}/images-page**`, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ items: PROJECT_IMAGES, total: PROJECT_IMAGES.length, next_cursor: null, has_more: false }),
  }));
  await page.route(`**/api/projects/${projectId}/parts`, async (route) => {
    const method = route.request().method();
    if (method === 'DELETE') {
      state.bulkDeleteCount += 1;
      state.visibleParts = [];
      return route.fulfill({ status: 204, body: '' });
    }
    if (method === 'GET') {
      state.partsGetCount += 1;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(state.visibleParts) });
    }
    return route.fallback();
  });
  await page.route(`**/api/projects/${projectId}/data-summary`, async (route) => {
    state.summaryGetCount += 1;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        part_count: state.visibleParts.length,
        active_image_count: PROJECT_IMAGES.length,
        image_metadata_fields: 0,
        overlay_layer_count: 3,
        annotation_count: 1,
      }),
    });
  });

  return { projectId, state };
}

function partsLoadedCount(page) {
  return page.locator('article.summary-card').filter({
    has: page.getByRole('heading', { name: 'Parts Loaded' }),
  }).locator('p');
}

async function freezeAnimations(page) {
  await page.addStyleTag({
    content: '*, *::before, *::after { animation: none !important; transition: none !important; }',
  });
}

test.describe('Unload All Parts from the Images to Parts tab', () => {
  test('the retired Unload Parts tab is gone and its old link falls back safely', async ({ page }) => {
    const { projectId, state } = await mockUnloadRoutes(page);

    await page.goto(`/project/${projectId}?tab=project_data&dataTab=unload_parts`, { waitUntil: 'networkidle' });

    const subtabs = page.getByRole('tablist', { name: 'Project data sections' });
    await expect(subtabs.getByRole('tab', { name: 'Images to Parts' })).toBeVisible();
    await expect(subtabs.getByRole('tab', { name: 'Unload Parts' })).toHaveCount(0);
    await expect(subtabs.getByRole('tab', { name: 'Load Images' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('button', { name: /Unload All Parts/ })).toHaveCount(0);
    expect(state.bulkDeleteCount).toBe(0);
  });

  test('cancels safely and unloads every part with one confirmed request', async ({ page }) => {
    const { projectId, state } = await mockUnloadRoutes(page);

    await page.goto(`/project/${projectId}?tab=project_data&dataTab=images_to_parts`, { waitUntil: 'networkidle' });

    const panel = page.getByRole('tabpanel', { name: 'Images to Parts' });
    const partsHeader = panel.locator('.parts-column-header');
    const autoAssignActions = panel.locator('.auto-assign-actions');
    const unassigned = panel.getByTestId('images-to-parts-unassigned-target');
    const unloadButton = autoAssignActions.getByRole('button', { name: 'Unload All Parts (3)' });

    await expect(page.getByRole('tab', { name: 'Images to Parts' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tab', { name: 'Unload Parts' })).toHaveCount(0);
    await expect(partsHeader.getByRole('button', { name: 'Create new part' })).toBeEnabled();
    await expect(unloadButton).toBeEnabled();
    await expect(partsHeader.getByRole('button', { name: /Unload All Parts/ })).toHaveCount(0);
    // Sits immediately to the right of Assign Parts, on the same row.
    const assignBox = await autoAssignActions.getByRole('button', { name: 'Assign Parts' }).boundingBox();
    const unloadBox = await unloadButton.boundingBox();
    expect(unloadBox.x).toBeGreaterThan(assignBox.x + assignBox.width - 1);
    expect(Math.abs((unloadBox.y + unloadBox.height / 2) - (assignBox.y + assignBox.height / 2))).toBeLessThan(4);
    await expect(panel.getByRole('button', { name: 'Housing E2E A' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Housing E2E C' })).toBeVisible();
    await expect(unassigned.getByRole('button', { name: 'loose-image.png' })).toBeVisible();
    await expect(unassigned.getByRole('button', { name: 'part-a-front.png' })).toHaveCount(0);
    await expect(partsLoadedCount(page)).toHaveText('3');
    expect(state.partsGetCount).toBe(1);
    expect(state.summaryGetCount).toBe(1);
    const imageRequestsBeforeUnload = state.imageRequests.length;

    await freezeAnimations(page);
    await page.screenshot({ path: beforeScreenshotPath, fullPage: true });

    let cancelMessage = '';
    page.once('dialog', async (dialog) => {
      cancelMessage = dialog.message();
      await dialog.dismiss();
    });
    await unloadButton.click();

    expect(cancelMessage).toContain('Unload all 3 parts from this project?');
    expect(cancelMessage).toContain('Images and batches will be preserved.');
    expect(state.bulkDeleteCount).toBe(0);
    expect(state.partsGetCount).toBe(1);
    await expect(panel.getByRole('button', { name: 'Housing E2E A' })).toBeVisible();
    await expect(unloadButton).toBeEnabled();

    let confirmMessage = '';
    page.once('dialog', async (dialog) => {
      confirmMessage = dialog.message();
      await dialog.accept();
    });
    await unloadButton.click();

    expect(confirmMessage).toContain('This cannot be undone.');
    await expect.poll(() => state.bulkDeleteCount).toBe(1);
    await expect.poll(() => state.partsGetCount).toBe(2);
    await expect.poll(() => state.summaryGetCount).toBe(2);
    await expect(partsLoadedCount(page)).toHaveText('0');
    await expect(panel.getByRole('button', { name: 'Housing E2E A' })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Housing E2E C' })).toHaveCount(0);
    for (const image of PROJECT_IMAGES) {
      await expect(unassigned.getByRole('button', { name: image.filename })).toBeVisible();
    }
    await expect(autoAssignActions.getByRole('button', { name: 'Unload All Parts (0)' })).toBeDisabled();
    await expect(page.getByRole('tab', { name: 'Images to Parts' })).toHaveAttribute('aria-selected', 'true');
    expect(state.imageRequests).toHaveLength(imageRequestsBeforeUnload);
    expect(state.bulkDeleteCount).toBe(1);

    await page.screenshot({ path: afterScreenshotPath, fullPage: true });
  });

  test('locked projects show Create new part and Unload All Parts greyed out and inert', async ({ page }) => {
    const { projectId, state } = await mockUnloadRoutes(page, {
      project: {
        name: 'Archived E2E Project',
        meta_group_id: 'qa-team',
        project_type: 'PT1',
        is_archived: true,
      },
    });
    let dialogCount = 0;
    page.on('dialog', async (dialog) => {
      dialogCount += 1;
      await dialog.dismiss();
    });

    await page.goto(`/project/${projectId}?tab=project_data&dataTab=images_to_parts`, { waitUntil: 'networkidle' });

    const lockedPanel = page.getByRole('tabpanel', { name: 'Images to Parts' });
    const createButton = lockedPanel.locator('.parts-column-header').getByRole('button', { name: 'Create new part' });
    const unloadButton = lockedPanel.locator('.auto-assign-actions').getByRole('button', { name: 'Unload All Parts (3)' });
    await expect(createButton).toBeVisible();
    await expect(unloadButton).toBeVisible();
    await expect(createButton).toBeDisabled();
    await expect(unloadButton).toBeDisabled();
    await expect(unloadButton).toHaveAttribute('title', 'This project is read-only.');
    const opacity = await unloadButton.evaluate((node) => Number(getComputedStyle(node).opacity));
    expect(opacity).toBeLessThan(1);
    const createOpacity = await createButton.evaluate((node) => Number(getComputedStyle(node).opacity));
    expect(createOpacity).toBeLessThan(1);

    await createButton.click({ force: true });
    await unloadButton.click({ force: true });
    expect(dialogCount).toBe(0);
    expect(state.bulkDeleteCount).toBe(0);

    await freezeAnimations(page);
    await page.screenshot({ path: lockedScreenshotPath, fullPage: true });
  });
});
