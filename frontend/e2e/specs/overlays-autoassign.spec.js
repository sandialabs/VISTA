const path = require('path');
const { test, expect } = require('@playwright/test');
const { mockInspectionWorkbenchRoutes } = require('../fixtures/inspectionWorkbenchMocks');

const screenshotPath = path.resolve(__dirname, '../../artifacts/overlays-autoassign-button.png');

test('shows Autoassign on the Overlays tab and assigns filename matches', async ({ page }) => {
  const { projectId } = await mockInspectionWorkbenchRoutes(page, {
    type: 'PT1',
    scenario: 'basic',
    images: [
      { id: 'scan-base-id', filename: 'scan.png' },
      { id: 'scan-overlay-id', filename: 'scan.png' },
      { id: 'camera-base-id', filename: 'camera.png' },
      { id: 'camera-overlay-id', filename: 'camera_overlay.png' },
    ],
    mockParts: [{
      id: 'part-autoassign-001',
      batch_id: 'batch-basic',
      serial_number: 'SN-AUTO-001',
      display_name: 'Autoassign Housing',
      review_state: 'unreviewed',
      metadata: {
        configured_views: ['front'],
        modalities: ['visual'],
        source_images: [
          { filename: 'scan.png', image_id: 'scan-base-id', side: 'front', overlay: false },
          { filename: 'camera.png', image_id: 'camera-base-id', side: 'front', overlay: false },
        ],
      },
    }],
  });

  await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Project Data' }).click();
  await page.getByRole('tab', { name: 'Overlays' }).click();

  const overlaysPanel = page.getByRole('tabpanel', { name: 'Overlays' });
  await expect(overlaysPanel.getByRole('button', { name: 'Autoassign' })).toBeVisible();
  await expect(overlaysPanel).toContainText('scan (1).png');
  await expect(overlaysPanel).toContainText('camera_overlay.png');

  await overlaysPanel.getByRole('button', { name: 'Autoassign' }).click();
  await expect(overlaysPanel.getByRole('status')).toContainText('Autoassigned 2 overlays.');
  await expect(overlaysPanel.getByTestId('overlay-target-camera-base-id').getByRole('button', { name: 'camera_overlay.png' })).toBeVisible();
  await expect(overlaysPanel.getByTestId('overlay-target-scan-base-id').getByRole('button', { name: 'scan (1).png' })).toBeVisible();
  await expect(overlaysPanel.getByTestId('overlays-unassigned-target')).toContainText('No available overlay images.');
  await overlaysPanel.screenshot({ path: screenshotPath });
});

test('clicking an Available overlay thumbnail opens the image viewer without blocking drag', async ({ page }) => {
  const { projectId } = await mockInspectionWorkbenchRoutes(page, {
    type: 'PT1',
    scenario: 'basic',
    images: [
      { id: 'camera-base-id', filename: 'camera.png' },
      { id: 'camera-overlay-id', filename: 'camera_overlay.png' },
    ],
    mockParts: [{
      id: 'part-viewer-001',
      batch_id: 'batch-basic',
      serial_number: 'SN-VIEW-001',
      display_name: 'Viewer Housing',
      review_state: 'unreviewed',
      metadata: {
        configured_views: ['front'],
        modalities: ['visual'],
        source_images: [{ filename: 'camera.png', image_id: 'camera-base-id', side: 'front', overlay: false }],
      },
    }],
  });

  await page.goto(`/project/${projectId}?tab=project_data&dataTab=overlays`, { waitUntil: 'networkidle' });
  const overlaysPanel = page.getByRole('tabpanel', { name: 'Overlays' });
  const available = overlaysPanel.getByTestId('overlays-unassigned-target');
  const thumbnail = overlaysPanel.getByTestId('view-overlay-thumbnail-camera-overlay-id');
  await expect(thumbnail).toBeVisible();
  await expect(thumbnail).toHaveCSS('cursor', 'zoom-in');

  // Filename click: no viewer.
  await available.getByRole('button', { name: 'camera_overlay.png' }).getByText('camera_overlay.png').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Thumbnail click: viewer with the full image.
  await thumbnail.click();
  const dialog = page.getByRole('dialog', { name: 'camera_overlay.png' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('img', { name: 'camera_overlay.png' })).toHaveAttribute('src', '/api/images/camera-overlay-id/content');
  await dialog.screenshot({ path: path.resolve(__dirname, '../../artifacts/overlays-thumbnail-viewer.png') });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Dragging still assigns the overlay.
  const baseTarget = overlaysPanel.getByTestId('overlay-target-camera-base-id');
  await available.getByRole('button', { name: 'camera_overlay.png' }).dragTo(baseTarget);
  await expect(baseTarget.getByRole('button', { name: 'camera_overlay.png' })).toBeVisible();
  await expect(available).toContainText('No available overlay images.');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
