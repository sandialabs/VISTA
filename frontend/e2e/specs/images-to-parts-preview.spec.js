const path = require('path');
const { test, expect } = require('@playwright/test');
const { mockFullInspectionWorkflowRoutes } = require('../fixtures/fullInspectionWorkflowMocks');

const artifact = (name) => path.resolve(__dirname, '../../artifacts', name);

// 12 parts (more than the old 8-card limit). SN1 has 25 files (one very long name) so the compact
// list needs several columns and a scrollbar. Part "2" already exists.
const IMAGES = [
  ...Array.from({ length: 24 }, (_, index) => ({
    id: `img-1-${index + 1}`,
    filename: `L1_SN1_view${String(index + 1).padStart(2, '0')}.png`,
    metadata: {},
  })),
  ...Array.from({ length: 11 }, (_, index) => ({
    id: `img-${index + 2}`,
    filename: `L1_SN${index + 2}_front.png`,
    metadata: {},
  })),
  {
    id: 'img-1-long',
    filename: 'PROJECTALPHA-Line04-Station12_SN1_camera-left-high-resolution-capture_2026-12-20T101500Z.png',
    metadata: {},
  },
];
const PARTS = [{ id: 'part-2', serial_number: '2', display_name: '2', metadata: { source_images: [] } }];

async function mockPreviewRoutes(page) {
  const { projectId } = await mockFullInspectionWorkflowRoutes(page);
  await page.route(`**/api/projects/${projectId}/images-page**`, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ items: IMAGES, total: IMAGES.length, next_cursor: null, has_more: false }),
  }));
  await page.route(`**/api/projects/${projectId}/parts`, (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(PARTS) });
  });
  await page.route('**/api/images/*/thumbnail**', (route) => route.fulfill({
    status: 200,
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#94a3b8"/></svg>',
  }));
  await page.route('**/api/images/*/content', (route) => route.fulfill({
    status: 200,
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="#334155"/></svg>',
  }));
  return { projectId };
}

test.describe('Images to Parts single-part autoassign preview', () => {
  test('previews one part at a time with dropdown, previous/next, compact list and image viewer', async ({ page }) => {
    const { projectId } = await mockPreviewRoutes(page);
    await page.goto(`/project/${projectId}?tab=project_data&dataTab=images_to_parts`, { waitUntil: 'networkidle' });

    const panel = page.getByRole('tabpanel', { name: 'Images to Parts' });
    await expect(panel.getByText('Thumbnails', { exact: true })).toHaveCount(0);
    await panel.getByRole('combobox', { name: 'Parsing method' }).selectOption('regex');
    await panel.getByRole('textbox', { name: 'Regex' }).fill('_SN(\\d+)_');
    await panel.getByRole('group', { name: 'Sample filename values' }).getByRole('button', { name: /^Group 1: / }).click();

    const preview = panel.getByRole('region', { name: 'Autoassign part preview' });
    const partSelect = preview.getByRole('combobox', { name: 'Preview part' });
    const previous = preview.getByRole('button', { name: 'Previous part' });
    const next = preview.getByRole('button', { name: 'Next part' });
    const files = preview.getByRole('list', { name: /^Files for part / });

    await expect(panel.locator('.auto-assign-preview-list')).toHaveCount(0);
    await expect(panel.locator('.auto-assign-preview-card')).toHaveCount(0);
    await expect(panel.getByText('12 parts will be updated from 36 images.')).toBeVisible();
    await expect(partSelect.locator('option')).toHaveCount(12);
    await expect(preview.getByRole('heading')).toHaveCount(1);
    await expect(preview.getByRole('heading', { name: 'Part 1' })).toBeVisible();
    await expect(preview.getByText('25 images')).toBeVisible();
    await expect(preview.getByText('New', { exact: true })).toBeVisible();
    await expect(preview.getByText('1 of 12')).toBeVisible();
    await expect(previous).toBeDisabled();
    await expect(files.getByRole('button')).toHaveCount(25);
    await expect(files.locator('img.auto-assign-part-preview-thumb')).toHaveCount(25);

    // Long filenames are shown in full, wrapped onto several lines, never cut off.
    const longName = 'PROJECTALPHA-Line04-Station12_SN1_camera-left-high-resolution-capture_2026-12-20T101500Z.png';
    const longLabel = files.getByRole('button', { name: longName }).locator('.auto-assign-part-preview-filename');
    await expect(longLabel).toHaveText(longName);
    const fit = await longLabel.evaluate((node) => {
      const style = getComputedStyle(node);
      const lineHeight = parseFloat(style.lineHeight);
      return {
        overflowsX: node.scrollWidth > node.clientWidth + 1,
        lines: Math.round(node.getBoundingClientRect().height / lineHeight),
        textOverflow: style.textOverflow,
        whiteSpace: style.whiteSpace,
      };
    });
    expect(fit.overflowsX).toBe(false);
    expect(fit.lines).toBeGreaterThan(1);
    expect(fit.textOverflow).not.toBe('ellipsis');
    expect(fit.whiteSpace).toBe('normal');

    // Compact: several columns, capped height with its own scrollbar.
    const layout = await files.evaluate((node) => {
      const tops = new Set(Array.from(node.querySelectorAll('li')).map((li) => li.offsetTop));
      const items = node.querySelectorAll('li').length;
      return { rows: tops.size, items, clientHeight: node.clientHeight, scrollHeight: node.scrollHeight };
    });
    expect(layout.rows).toBeLessThan(layout.items);
    expect(layout.clientHeight).toBeLessThanOrEqual(300);

    await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' });
    await preview.screenshot({ path: artifact('images-to-parts-preview-part1.png') });

    // Next / dropdown navigation.
    await next.click();
    await expect(preview.getByRole('heading', { name: 'Part 10' })).toBeVisible();
    await expect(preview.getByText('2 of 12')).toBeVisible();
    await expect(previous).toBeEnabled();
    await partSelect.selectOption('2');
    await expect(preview.getByRole('heading', { name: 'Part 2' })).toBeVisible();
    await expect(preview.getByText('Existing', { exact: true })).toBeVisible();
    const lastValue = await partSelect.locator('option').last().getAttribute('value');
    await partSelect.selectOption(lastValue);
    await expect(preview.getByText('12 of 12')).toBeVisible();
    await expect(next).toBeDisabled();
    await previous.click();
    await expect(preview.getByText('11 of 12')).toBeVisible();

    // Clicking a filename opens the image viewer with previous/next image.
    await partSelect.selectOption('1');
    await files.getByRole('button', { name: 'L1_SN1_view03.png' }).click();
    let dialog = page.getByRole('dialog', { name: 'L1_SN1_view03.png' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('img', { name: 'L1_SN1_view03.png' })).toHaveAttribute('src', '/api/images/img-1-3/content');
    await expect(dialog.getByText('3 of 25')).toBeVisible();
    await dialog.screenshot({ path: artifact('images-to-parts-preview-modal.png') });
    await dialog.getByRole('button', { name: 'Next image' }).click();
    dialog = page.getByRole('dialog', { name: 'L1_SN1_view04.png' });
    await expect(dialog.getByText('4 of 25')).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('dialog', { name: 'L1_SN1_view02.png' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.screenshot({ path: artifact('images-to-parts-preview-page.png'), fullPage: true });
  });
  test('clicking an Unassigned thumbnail opens the viewer; clicking the filename still selects', async ({ page }) => {
    const { projectId } = await mockPreviewRoutes(page);
    await page.goto(`/project/${projectId}?tab=project_data&dataTab=images_to_parts`, { waitUntil: 'networkidle' });

    const panel = page.getByRole('tabpanel', { name: 'Images to Parts' });
    const unassigned = panel.getByTestId('images-to-parts-unassigned-target');
    const chipA = unassigned.getByRole('button', { name: 'L1_SN1_view01.png' });
    const chipB = unassigned.getByRole('button', { name: 'L1_SN1_view02.png' });
    const thumbA = panel.getByTestId('view-thumbnail-img-1-1');

    // Filename click selects, no viewer.
    await chipB.getByText('L1_SN1_view02.png').click();
    await expect(chipB).toHaveClass(/selected/);
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // Thumbnail click opens the viewer and leaves the selection alone.
    await expect(thumbA).toHaveCSS('cursor', 'zoom-in');
    await thumbA.click();
    const dialog = page.getByRole('dialog', { name: 'L1_SN1_view01.png' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('img', { name: 'L1_SN1_view01.png' })).toHaveAttribute('src', '/api/images/img-1-1/content');
    await dialog.screenshot({ path: artifact('images-to-parts-unassigned-thumbnail-viewer.png') });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(chipA).not.toHaveClass(/selected/);
    await expect(chipB).toHaveClass(/selected/);

    // Clicking the chip padding (right edge) still toggles selection.
    const box = await chipA.boundingBox();
    await page.mouse.click(box.x + box.width - 3, box.y + box.height / 2);
    await expect(chipA).toHaveClass(/selected/);
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // Rubber-band selection on empty space still works.
    await panel.getByRole('button', { name: 'None' }).click();
    const surface = unassigned.locator('.unassigned-selection-surface');
    // Find an empty point on the selection surface (not over any chip) to start from.
    const start = await surface.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      for (let y = rect.bottom - 3; y > rect.top; y -= 6) {
        for (let x = rect.right - 3; x > rect.left; x -= 6) {
          const hit = document.elementFromPoint(x, y);
          if (hit && node.contains(hit) && !hit.closest('button')) return { x, y };
        }
      }
      return null;
    });
    expect(start).not.toBeNull();
    const chipABox = await chipA.boundingBox();
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(chipABox.x + 2, chipABox.y + 2, { steps: 10 });
    await page.mouse.up();
    await expect(chipA).toHaveClass(/selected/);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});
