const path = require('path');
const { test, expect } = require('@playwright/test');
const { mockFullInspectionWorkflowRoutes } = require('../fixtures/fullInspectionWorkflowMocks');

const artifact = (name) => path.resolve(__dirname, '../../artifacts', name);

// Enough unassigned images that the page scrolls, so a remount would be visible
// as a jump back to the top.
const IMAGES = Array.from({ length: 60 }, (_, index) => {
  const sn = String((index % 3) + 1);
  return { id: `img-${index + 1}`, filename: `L1_SN${sn}_view${String(index + 1).padStart(2, '0')}.png`, metadata: {} };
});

async function mockAssignmentRoutes(page) {
  const { projectId } = await mockFullInspectionWorkflowRoutes(page);
  const state = {
    parts: [
      { id: 'part-a', serial_number: 'A', display_name: 'Housing A', metadata: { source_images: [] } },
      { id: 'part-b', serial_number: 'B', display_name: 'Housing B', metadata: { source_images: [] } },
    ],
    assignRequests: [],
    partsGets: 0,
    imageListGets: 0,
    navigations: 0,
  };

  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) state.navigations += 1;
  });
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (request.method() === 'GET' && (pathname === `/api/projects/${projectId}/images-page` || pathname === `/api/projects/${projectId}/images`)) {
      state.imageListGets += 1;
    }
  });

  await page.route(`**/api/projects/${projectId}/images-page**`, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ items: IMAGES, total: IMAGES.length, next_cursor: null, has_more: false }),
  }));
  await page.route(`**/api/projects/${projectId}/parts`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    state.partsGets += 1;
    // Slow reload so the test can observe the tab during the background refresh.
    await new Promise((resolve) => { setTimeout(resolve, 400); });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(state.parts) });
  });
  await page.route(`**/api/projects/${projectId}/parts/image-assignments`, async (route) => {
    const body = route.request().postDataJSON();
    state.assignRequests.push(body);
    state.parts = state.parts.map((part) => {
      const sourceImages = part.metadata.source_images.filter((record) => record.image_id !== body.image_id);
      if (part.id === body.to_part_id) sourceImages.push({ image_id: body.image_id, filename: body.filename });
      return { ...part, metadata: { ...part.metadata, source_images: sourceImages } };
    });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ project_id: projectId, filename: body.filename, from_part_id: null, to_part_id: body.to_part_id }),
    });
  });
  await page.route(`**/api/projects/${projectId}/data-summary`, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ part_count: state.parts.length, active_image_count: IMAGES.length, image_metadata_fields: 0, overlay_layer_count: 0, annotation_count: 0 }),
  }));

  return { projectId, state };
}

test.describe('Images to Parts keeps its state while assignments save', () => {
  test('drag and drop does not reload the tab, reset settings, scroll to top or refetch images', async ({ page }) => {
    const { projectId, state } = await mockAssignmentRoutes(page);
    await page.goto(`/project/${projectId}?tab=project_data&dataTab=images_to_parts`, { waitUntil: 'networkidle' });

    const panel = page.getByRole('tabpanel', { name: 'Images to Parts' });
    const unassigned = panel.getByTestId('images-to-parts-unassigned-target');
    const partA = panel.getByTestId('images-to-parts-target-part-a');
    const partB = panel.getByTestId('images-to-parts-target-part-b');
    await expect(unassigned.getByRole('button', { name: 'L1_SN1_view01.png' })).toBeVisible();

    // Record a marker on the panel element: it disappears if React remounts the tab.
    await panel.evaluate((node) => { node.dataset.e2eMountMarker = 'original'; });

    // Customise the autoassign settings and select an image.
    await panel.getByRole('combobox', { name: 'Parsing method' }).selectOption('regex');
    await panel.getByRole('textbox', { name: 'Regex' }).fill('_SN(\\d+)_');
    await panel.getByRole('group', { name: 'Sample filename values' }).getByRole('button', { name: /^Group 1: / }).click();
    await unassigned.getByRole('button', { name: 'L1_SN3_view03.png' }).click();
    await expect(unassigned.getByRole('button', { name: 'L1_SN3_view03.png' })).toHaveClass(/selected/);

    await page.evaluate(() => window.scrollTo(0, 400));
    const scrollBefore = await page.evaluate(() => window.scrollY);
    expect(scrollBefore).toBeGreaterThan(0);
    const navigationsBefore = state.navigations;
    const imageGetsBefore = state.imageListGets;
    const partsGetsBefore = state.partsGets;

    // Fail the test if the loading placeholder ever appears during the saves.
    await page.evaluate(() => {
      window.__sawLoadingPlaceholder = false;
      window.__sawCountsLoading = false;
      new MutationObserver(() => {
        if (document.body.textContent.includes('Loading complete project data...')) window.__sawLoadingPlaceholder = true;
        if (document.body.textContent.includes('Loading data counts')) window.__sawCountsLoading = true;
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });

    await unassigned.getByRole('button', { name: 'L1_SN1_view01.png' }).dragTo(partA);
    await expect(partA.getByRole('button', { name: 'L1_SN1_view01.png' })).toBeVisible();
    // Second drag immediately, while the first parts reload is still in flight.
    await unassigned.getByRole('button', { name: 'L1_SN2_view02.png' }).dragTo(partB);
    await expect(partB.getByRole('button', { name: 'L1_SN2_view02.png' })).toBeVisible();

    await expect.poll(() => state.assignRequests.length).toBe(2);
    await expect.poll(() => state.partsGets).toBeGreaterThan(partsGetsBefore);
    await expect(panel.getByRole('status').filter({ hasText: 'Saving…' })).toHaveCount(0, { timeout: 5000 });

    expect(await page.evaluate(() => window.__sawLoadingPlaceholder)).toBe(false);
    expect(await page.evaluate(() => window.__sawCountsLoading)).toBe(false);
    expect(await panel.evaluate((node) => node.dataset.e2eMountMarker)).toBe('original');
    await expect(panel.getByRole('combobox', { name: 'Parsing method' })).toHaveValue('regex');
    await expect(panel.getByRole('textbox', { name: 'Regex' })).toHaveValue('_SN(\\d+)_');
    await expect(panel.getByRole('group', { name: 'Sample filename values' }).getByRole('button', { name: /^Group 1: / })).toHaveAttribute('aria-pressed', 'true');
    await expect(unassigned.getByRole('button', { name: 'L1_SN3_view03.png' })).toHaveClass(/selected/);
    await expect(partA.getByRole('button', { name: 'L1_SN1_view01.png' })).toBeVisible();
    await expect(partB.getByRole('button', { name: 'L1_SN2_view02.png' })).toBeVisible();
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - scrollBefore)).toBeLessThan(50);
    expect(state.navigations).toBe(navigationsBefore);
    expect(state.imageListGets).toBe(imageGetsBefore);

    await page.screenshot({ path: artifact('images-to-parts-no-reload.png'), fullPage: false });

    // Moving an image back to Unassigned behaves the same way.
    await partA.getByRole('button', { name: 'L1_SN1_view01.png' }).dragTo(unassigned);
    await expect(unassigned.getByRole('button', { name: 'L1_SN1_view01.png' })).toBeVisible();
    await expect.poll(() => state.assignRequests.length).toBe(3);
    expect(state.assignRequests[2]).toMatchObject({ image_id: 'img-1', to_part_id: null });
    await expect(panel.getByRole('status').filter({ hasText: 'Saving…' })).toHaveCount(0, { timeout: 5000 });
    expect(await page.evaluate(() => window.__sawLoadingPlaceholder)).toBe(false);
    expect(await panel.evaluate((node) => node.dataset.e2eMountMarker)).toBe('original');
    expect(state.navigations).toBe(navigationsBefore);
    expect(state.imageListGets).toBe(imageGetsBefore);
  });
});
