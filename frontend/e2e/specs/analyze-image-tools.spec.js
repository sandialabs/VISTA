const { test, expect } = require('@playwright/test');
const { mockInspectionWorkbenchRoutes } = require('../fixtures/inspectionWorkbenchMocks');

// Align, Crop and Resize tool editors in the Analyze tab: incoming image,
// preview sent to the next block, image navigation, and the tool settings.
const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const IMAGE_A = '11111111-1111-4111-8111-111111111111';
const IMAGE_B = '22222222-2222-4222-8222-222222222222';

const preprocessing = (id, name, parameters) => ({
  id,
  name,
  category: 'Preprocessing',
  description: `${name} block`,
  input_types: ['image'],
  output_types: ['image'],
  parameters,
});

const toolboxPayload = {
  name: 'backend_analyze_toolbox',
  version: '0.1.0',
  contract_version: 'vista-analyze.v1',
  methods: [
    {
      id: 'source.project_part_images',
      name: 'Input Images',
      category: 'Input',
      description: 'Source',
      input_types: ['any'],
      output_types: ['image'],
      parameters: [{ name: 'example_image_id', label: 'Choose Example', type: 'string', default: '' }],
    },
    preprocessing('preprocess.align', 'Align', [
      { name: 'alignment_method', label: 'Alignment Method', type: 'select', default: 'part_outline', options: ['part_outline', 'features'] },
      { name: 'part_polarity', label: 'Part Polarity', type: 'select', default: 'auto', options: ['auto', 'bright', 'dark'] },
      { name: 'reference_image_id', label: 'Reference Image', type: 'string', default: '' },
      { name: 'feature_boxes', label: 'Alignment Boxes', type: 'json', default: [] },
      { name: 'transform', label: 'Transform', type: 'select', default: 'euclidean', options: ['euclidean', 'affine', 'homography'] },
      { name: 'feature_detector', label: 'Feature Detector', type: 'select', default: 'orb', options: ['orb', 'sift'] },
      { name: 'max_features', label: 'Max Features', type: 'integer', default: 3000, min_value: 100, max_value: 50000 },
      { name: 'min_matches', label: 'Min Matches', type: 'integer', default: 10, min_value: 2, max_value: 1000 },
      { name: 'pass_unaligned', label: 'Pass Unaligned Images On', type: 'boolean', default: true },
    ]),
    preprocessing('preprocess.crop', 'Crop', [
      { name: 'crop_box', label: 'Default Crop Box', type: 'json', default: {} },
      { name: 'crop_boxes', label: 'Per-Image Overrides', type: 'json', default: {} },
    ]),
    preprocessing('preprocess.resize', 'Resize', [
      { name: 'default_size', label: 'Default Size', type: 'json', default: {} },
      { name: 'image_sizes', label: 'Per-Image Overrides', type: 'json', default: {} },
      { name: 'same_size_for_all', label: 'Same Size for All Images (legacy)', type: 'boolean', default: false },
      { name: 'lock_aspect_ratio', label: 'Lock Aspect Ratio', type: 'boolean', default: true },
      { name: 'width', label: 'Width (px)', type: 'integer', default: 0, min_value: 0, max_value: 20000 },
      { name: 'height', label: 'Height (px)', type: 'integer', default: 0, min_value: 0, max_value: 20000 },
    ]),
  ],
};

const savedWorkflow = {
  nodes: [
    { id: 'input-source', method_id: 'source.project_part_images', label: 'Input Images', chain_id: 'chain-1', parameters: {}, x: 72, y: 84 },
    { id: 'align', method_id: 'preprocess.align', label: 'Align', chain_id: 'chain-1', parameters: {}, x: 296, y: 84 },
    { id: 'crop', method_id: 'preprocess.crop', label: 'Crop', chain_id: 'chain-1', parameters: {}, x: 520, y: 84 },
    { id: 'resize', method_id: 'preprocess.resize', label: 'Resize', chain_id: 'chain-1', parameters: {}, x: 744, y: 84 },
  ],
  process_image_ids: [IMAGE_A, IMAGE_B],
  example_image_id: IMAGE_A,
};

const previewImage = (width, height) => ({
  content_type: 'image/png', data_base64: PNG_1X1, width, height, preview_width: width, preview_height: height,
});

async function mockAnalyze(page, projectId, previewRequests) {
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/analyze/toolbox', (route) => json(route, toolboxPayload));
  await page.route(`**/api/projects/${projectId}/analyze/input-source`, (route) => json(route, {
    project_id: projectId,
    source: { id: 'all-loaded-part-images', label: 'All images', kind: 'project_parts', project_id: projectId, image_count: 2, part_count: 1 },
    parts: [{ part_id: 'part-1', serial_number: 'P-1', display_name: 'Part 1', image_count: 2 }],
    images: [
      { image_id: IMAGE_A, filename: 'part-a.png', part_id: 'part-1', part_serial_number: 'P-1' },
      { image_id: IMAGE_B, filename: 'part-b.png', part_id: 'part-1', part_serial_number: 'P-1' },
    ],
  }));
  await page.route(`**/api/projects/${projectId}/analyze/checkpoints?scope=*`, (route) => json(route, { checkpoints: [] }));
  await page.route(`**/api/projects/${projectId}/metadata/vista.analyze.workflow`, (route) => (
    route.request().method() === 'PUT'
      ? route.fulfill({ status: 200, contentType: 'application/json', body: route.request().postData() || '{}' })
      : json(route, { key: 'vista.analyze.workflow', value: savedWorkflow })
  ));
  await page.route(`**/api/projects/${projectId}/analyze/workflows/preview`, (route) => {
    const body = route.request().postDataJSON();
    previewRequests.push(body);
    if (body.node_id === 'align' && body.image_id === IMAGE_B) {
      return json(route, {
        node_id: 'align', image_id: IMAGE_B, status: 'completed', input: previewImage(400, 200), output: previewImage(400, 200),
        warning: 'Alignment failed: found 3 matching features, at least 10 are needed. The image was passed to the next block unaligned.',
        summary: { aligned: false, image_warning_label: 'not aligned' },
      });
    }
    const output = body.node_id === 'resize' ? previewImage(200, 100) : previewImage(400, 200);
    return json(route, { node_id: body.node_id, image_id: body.image_id, status: 'completed', input: previewImage(400, 200), output, summary: {} });
  });
  // Pre-run check: Align would leave part-b.png out.
  await page.route(`**/api/projects/${projectId}/analyze/workflows/check`, (route) => {
    const body = route.request().postDataJSON();
    const images = body.node_id === 'align'
      ? [{ image_id: IMAGE_B, filename: 'part-b.png', status: 'warning', label: 'not aligned', message: 'Alignment failed: found 3 matching features.' }]
      : [];
    return json(route, { node_id: body.node_id, status: 'completed', image_count: 2, checked_count: 2, images });
  });
}

async function openTool(page, blockName) {
  await page.getByRole('button', { name: new RegExp(`Workflow block ${blockName}`, 'i') }).click();
  await page.getByRole('button', { name: `Open ${blockName} tool` }).click();
  const dialog = page.getByRole('dialog', { name: `${blockName} tool` });
  await expect(dialog).toBeVisible();
  return dialog;
}

const lastPreview = (requests, nodeId) => [...requests].reverse().find((request) => request.node_id === nodeId);

test('Crop tool uses a default box for all images with per-image overrides', async ({ page }) => {
  const { projectId } = await mockInspectionWorkbenchRoutes(page, { type: 'PT3', scenario: 'basic' });
  const previewRequests = [];
  await mockAnalyze(page, projectId, previewRequests);
  await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Analyze' }).click();

  const dialog = await openTool(page, 'Crop');
  await expect(dialog.getByRole('img', { name: 'Crop preview' })).toBeVisible();
  await expect(dialog.getByTestId('analyze-tool-image-position')).toContainText('Image 1 of 2: part-a.png');
  await expect(dialog.getByLabel('Use default box')).toBeChecked();
  const cropParameters = () => lastPreview(previewRequests, 'crop')?.workflow.nodes.find((node) => node.id === 'crop').parameters;

  // The first box drawn is the default for every image.
  const canvas = dialog.getByRole('application', { name: /Incoming image/ });
  const box = await canvas.boundingBox();
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.25);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.75, { steps: 5 });
  await page.mouse.up();
  await expect(dialog.getByLabel('Left (px)')).toHaveValue('100');
  await expect.poll(() => cropParameters()?.crop_box).toEqual({ left: 100, top: 50, right: 300, bottom: 150 });
  await expect(dialog.getByTestId('analyze-tool-crop-status')).toContainText('This image uses the default box.');

  // The second image shows the default, then gets its own box.
  await dialog.getByRole('button', { name: 'Next image' }).click();
  await expect(dialog.getByTestId('analyze-tool-image-position')).toContainText('Image 2 of 2: part-b.png');
  await expect(dialog.getByLabel('Left (px)')).toHaveValue('100');
  await dialog.getByText('Own box', { exact: true }).click();
  await dialog.getByLabel('Top (px)').fill('20');
  await expect.poll(() => cropParameters()?.crop_boxes?.[IMAGE_B]).toEqual({ left: 100, top: 20, right: 300, bottom: 150 });
  expect(cropParameters().crop_box).toEqual({ left: 100, top: 50, right: 300, bottom: 150 });

  // No crop for this image; the first image still uses the default.
  await dialog.getByText('No crop', { exact: true }).click();
  await expect.poll(() => cropParameters()?.crop_boxes?.[IMAGE_B]).toEqual({ no_crop: true });
  await expect(dialog.getByLabel('Left (px)')).toBeDisabled();
  await dialog.getByRole('button', { name: 'Previous image' }).click();
  await expect(dialog.getByLabel('Use default box')).toBeChecked();
  await expect(dialog.getByLabel('Top (px)')).toHaveValue('50');
  await dialog.getByRole('button', { name: 'Close Crop tool' }).click();
  await expect(page.getByText(
    'Default box: left 100, top 50, right 300, bottom 150 px. Overrides: 1 not cropped.',
  )).toBeVisible();
});

test('Align tool places boxes on the reference image, defaults to Part outline and warns when an image cannot be aligned', async ({ page }) => {
  const { projectId } = await mockInspectionWorkbenchRoutes(page, { type: 'PT3', scenario: 'basic' });
  const previewRequests = [];
  await mockAnalyze(page, projectId, previewRequests);
  await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Analyze' }).click();

  // Nothing is checked before the Align tool has been opened and closed.
  await expect(page.getByTestId('analyze-node-warning-align')).toHaveCount(0);

  const dialog = await openTool(page, 'Align');
  await expect(dialog.getByText('This is the reference image')).toBeVisible();
  await expect(dialog.getByLabel('Method')).toHaveValue('part_outline');
  await expect(dialog.getByLabel('Part polarity')).toHaveValue('auto');
  // Feature matching shows its own settings, Euclidean first.
  await dialog.getByLabel('Method').selectOption('features');
  await expect(dialog.getByLabel('Alignment type')).toHaveValue('euclidean');
  await expect(dialog.getByLabel('Alignment type').locator('option')).toHaveText([
    'Euclidean (rotation and shift)', 'Affine (adds scale and shear)', 'Homography (adds perspective)',
  ]);

  const canvas = dialog.getByRole('application', { name: /Incoming image/ });
  const box = await canvas.boundingBox();
  for (const [x, y] of [[0.05, 0.1], [0.7, 0.6]]) {
    await page.mouse.move(box.x + box.width * x, box.y + box.height * y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * (x + 0.2), box.y + box.height * (y + 0.3), { steps: 4 });
    await page.mouse.up();
  }
  await expect(dialog.getByRole('button', { name: /^Box \d:/ })).toHaveCount(2);
  await expect.poll(() => lastPreview(previewRequests, 'align')?.workflow.nodes.find((node) => node.id === 'align').parameters.feature_boxes.length)
    .toBe(2);

  await expect(dialog.getByLabel('Pass images that fail to align to the next block')).toBeChecked();
  await dialog.getByRole('button', { name: 'Next image' }).click();
  await expect(dialog.getByTestId('analyze-tool-warning')).toContainText('Align failed on this image: Alignment failed');
  await expect(dialog.getByTestId('analyze-tool-warning')).toContainText('passed to the next block unaligned');
  await expect(dialog.getByTestId('analyze-tool-error')).toHaveCount(0);
  // The unaligned image is still sent on.
  await expect(dialog.getByRole('img', { name: 'Align preview' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Show reference' }).click();
  await expect(dialog.getByTestId('analyze-tool-image-position')).toContainText('Image 1 of 2');

  // Closing the tool checks every image, so the warning shows before Run.
  await dialog.getByRole('button', { name: 'Close Align tool' }).click();
  const alignBlock = page.getByRole('button', { name: /Workflow block Align/ });
  await expect(alignBlock).toHaveAccessibleName('Workflow block Align, warning: 1 image not aligned when run');
  await expect(page.getByTestId('analyze-node-warning-align')).toHaveText('!1 image not aligned');
  const notice = page.getByTestId('analyze-block-skipped-warning');
  await expect(notice).toContainText('1 image not aligned when run');
  await expect(notice).toContainText('part-b.png');
});

test('Resize tool uses a default size for all images with per-image overrides', async ({ page }) => {
  const { projectId } = await mockInspectionWorkbenchRoutes(page, { type: 'PT3', scenario: 'basic' });
  const previewRequests = [];
  await mockAnalyze(page, projectId, previewRequests);
  await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Analyze' }).click();

  const dialog = await openTool(page, 'Resize');
  const resizeStatus = dialog.getByTestId('analyze-tool-resize-status');
  await expect(dialog.getByRole('img', { name: 'Resize preview' })).toBeVisible();
  await expect(resizeStatus).toContainText('No default size yet');
  await expect(dialog.getByLabel('Use default size')).toBeChecked();
  await expect(dialog.getByLabel('Lock aspect ratio')).toBeChecked();

  // The first size entered is the default for every image.
  await dialog.getByLabel('Width (px)').fill('200');
  await expect(dialog.getByLabel('Height (px)')).toHaveValue('100');
  await expect(dialog.getByTestId('analyze-tool-resize-summary')).toContainText('Incoming 400 x 200 px, output 200 x 100 px.');
  await expect(resizeStatus).toContainText('This image uses the default size.');
  const resizeParameters = () => lastPreview(previewRequests, 'resize')?.workflow.nodes.find((node) => node.id === 'resize').parameters;
  await expect.poll(() => resizeParameters()?.default_size).toEqual({ width: 200, height: 100, lock_aspect_ratio: true });

  // The next image uses the default; give it its own exact size.
  await dialog.getByRole('button', { name: 'Next image' }).click();
  await expect(dialog.getByLabel('Width (px)')).toHaveValue('200');
  await dialog.getByLabel('Own size').check();
  await expect(resizeStatus).toHaveText('This image has its own size. Other images keep using the default.');
  await dialog.getByLabel('Lock aspect ratio').uncheck();
  await dialog.getByLabel('Height (px)').fill('150');
  await expect.poll(() => Object.values(resizeParameters()?.image_sizes || {}))
    .toEqual([{ width: 200, height: 150, lock_aspect_ratio: false }]);
  await expect.poll(() => resizeParameters()?.default_size).toEqual({ width: 200, height: 100, lock_aspect_ratio: true });

  // Or leave it as is.
  await dialog.getByLabel('No resize').check();
  await expect(resizeStatus).toContainText('This image is not resized.');
  await expect(dialog.getByLabel('Width (px)')).toBeDisabled();
  await expect.poll(() => Object.values(resizeParameters()?.image_sizes || {})).toEqual([{ no_resize: true }]);
  await expect(dialog.getByTestId('analyze-tool-resize-overview'))
    .toHaveText('1 image is resized to the default size, 1 image is set to no resize.');
});
