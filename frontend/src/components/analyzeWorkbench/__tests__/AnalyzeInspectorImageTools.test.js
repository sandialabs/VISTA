import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import AnalyzeInspectorPanel from '../AnalyzeInspectorPanel';

const CROP = {
  id: 'preprocess.crop',
  name: 'Crop',
  description: 'Crop the image',
  parameters: [
    { name: 'crop_box', label: 'Default Crop Box', type: 'json', default: {} },
    { name: 'crop_boxes', label: 'Per-Image Overrides', type: 'json', default: {} },
  ],
};
const ALIGN = {
  id: 'preprocess.align',
  name: 'Align',
  description: 'Align the image',
  parameters: [
    { name: 'alignment_method', label: 'Alignment Method', type: 'select', default: 'features', options: ['features', 'part_outline'] },
    { name: 'part_polarity', label: 'Part Polarity', type: 'select', default: 'auto', options: ['auto', 'bright', 'dark'] },
    { name: 'reference_image_id', label: 'Reference Image', type: 'string', default: '' },
    { name: 'feature_boxes', label: 'Alignment Boxes', type: 'json', default: [] },
    { name: 'transform', label: 'Transform', type: 'select', default: 'euclidean', options: ['euclidean', 'affine', 'homography'] },
    { name: 'feature_detector', label: 'Feature Detector', type: 'select', default: 'orb', options: ['orb', 'sift'] },
    { name: 'max_features', label: 'Max Features', type: 'integer', default: 3000 },
    { name: 'min_matches', label: 'Min Matches', type: 'integer', default: 10 },
    { name: 'pass_unaligned', label: 'Pass Unaligned Images On', type: 'boolean', default: true },
  ],
};
const RESIZE = {
  id: 'preprocess.resize',
  name: 'Resize',
  description: 'Resize the image',
  parameters: [
    { name: 'default_size', label: 'Default Size', type: 'json', default: {} },
    { name: 'image_sizes', label: 'Image Sizes', type: 'json', default: {} },
    { name: 'same_size_for_all', label: 'Same Size for All Images', type: 'boolean', default: false },
    { name: 'lock_aspect_ratio', label: 'Lock Aspect Ratio', type: 'boolean', default: true },
    { name: 'width', label: 'Width (px)', type: 'integer', default: 0 },
    { name: 'height', label: 'Height (px)', type: 'integer', default: 0 },
  ],
};

function renderInspector({ method, node, values, status = {}, ...extra }) {
  const onOpenImageTool = jest.fn();
  render(
    <AnalyzeInspectorPanel
      selectedNode={node}
      selectedToolboxMethod={node ? null : method}
      selectedMethod={method}
      selectedParameterValues={values}
      selectedMethodCheckpoints={[]}
      stagedImages={[]}
      loadedImages={[]}
      updateSelectedParameter={jest.fn()}
      outputConfig={{}}
      status={status}
      clearStatus={jest.fn()}
      checklistItems={[]}
      statusDetailItems={[]}
      selectedNodeIds={[]}
      removeSelectedNode={jest.fn()}
      onOpenImageTool={onOpenImageTool}
      {...extra}
    />,
  );
  return onOpenImageTool;
}

test('crop blocks open the tool editor instead of showing raw JSON', () => {
  const node = { id: 'crop-1', method_id: CROP.id, label: 'Crop', parameters: {} };
  const onOpen = renderInspector({
    method: CROP,
    node,
    values: { crop_boxes: { 'img-1': { left: 0, top: 0, right: 9, bottom: 9 } } },
  });
  expect(screen.queryByLabelText('Default Crop Box')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Per-Image Overrides')).not.toBeInTheDocument();
  expect(screen.queryByText('No parameters')).not.toBeInTheDocument();
  expect(screen.getByText('No default box: images without an override are not cropped. Overrides: 1 with its own box.'))
    .toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Open Crop tool' }));
  expect(onOpen).toHaveBeenCalledWith('crop-1');
});

test('align settings live only in the Align tool; the inspector shows a summary', () => {
  const node = { id: 'align-1', method_id: ALIGN.id, label: 'Align', parameters: {} };
  renderInspector({ method: ALIGN, node, values: { alignment_method: 'features', transform: 'affine', feature_boxes: [{}] } });
  ['Transform', 'Feature Detector', 'Max Features', 'Min Matches', 'Alignment Boxes', 'Reference Image', 'Pass Unaligned Images On', 'Alignment Method', 'Part Polarity'].forEach((label) => {
    expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
  });
  expect(screen.queryByText('No parameters')).not.toBeInTheDocument();
  expect(screen.getByText('Affine alignment. 1 alignment box on the reference image. Images that fail to align are passed on unaligned.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Open Align tool' })).toBeInTheDocument();
});

test('a toolbox preview explains that the block must be added first', () => {
  renderInspector({ method: CROP, node: null, values: {} });
  expect(screen.queryByRole('button', { name: 'Open Crop tool' })).not.toBeInTheDocument();
  expect(screen.getByText(/Add this block to the workflow/)).toBeInTheDocument();
});

test('resize settings, including the default size, live only in the Resize tool', () => {
  const node = { id: 'resize-1', method_id: RESIZE.id, label: 'Resize', parameters: {} };
  renderInspector({ method: RESIZE, node, values: { default_size: { width: 64, height: 0, lock_aspect_ratio: true } } });
  ['Default Size', 'Per-Image Overrides', 'Image Sizes', 'Same Size for All Images', 'Lock Aspect Ratio', 'Width (px)', 'Height (px)'].forEach((label) => {
    expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
  });
  expect(screen.queryByText('No parameters')).not.toBeInTheDocument();
  expect(screen.getByText('Default size: 64 x incoming px (aspect ratio locked). No overrides.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Open Resize tool' })).toBeInTheDocument();
});

test('a run that left images out shows a warning', () => {
  const skipped = { node_id: 'align-1', status: 'skipped', message: 'Align left out b.png', summary: { image_id: 'b', image_skipped: true, runtime_warning: 'Align left out b.png' } };
  renderInspector({
    method: ALIGN,
    node: null,
    values: {},
    status: { loading: false, message: 'Done', result: { status: 'completed', image_count: 2, node_results: [skipped] } },
  });
  expect(screen.getByTestId('analyze-run-skipped-warning'))
    .toHaveTextContent('1 image was left out of the workflow and not passed to the next block.');
});

test('the Align block panel lists the images it left out of the last run', () => {
  const node = { id: 'align-1', method_id: ALIGN.id, label: 'Align', parameters: {} };
  const skipped = (id) => ({ node_id: 'align-1', status: 'skipped', summary: { image_id: id, filename: `${id}.png`, image_skipped: true } });
  const result = { status: 'completed', image_count: 8, node_results: ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(skipped) };
  renderInspector({ method: ALIGN, node, values: {}, status: { loading: false, message: 'Done', result } });
  const notice = screen.getByTestId('analyze-block-skipped-warning');
  expect(notice).toHaveTextContent('7 images left out in the last run');
  // Every image is listed in a scrolling list.
  const list = screen.getByRole('list', { name: 'Images 7 images left out in the last run' });
  expect(list.querySelectorAll('li')).toHaveLength(7);
  expect(notice).toHaveTextContent('g.png');
  // The notice comes after the block summary.
  const summary = screen.getByText(/^Part outline alignment/);
  expect(summary.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test('other blocks do not show the Align warning', () => {
  const node = { id: 'crop-1', method_id: CROP.id, label: 'Crop', parameters: {} };
  const result = { status: 'completed', node_results: [{ node_id: 'align-1', status: 'skipped', summary: { image_id: 'a', image_skipped: true } }] };
  renderInspector({ method: CROP, node, values: {}, status: { loading: false, message: 'Done', result } });
  expect(screen.queryByTestId('analyze-block-skipped-warning')).not.toBeInTheDocument();
});

test('before a run, the pre-run check lists the images Align cannot match', () => {
  const node = { id: 'align-1', method_id: ALIGN.id, label: 'Align', parameters: {} };
  const entry = { imageId: 'b', filename: 'b.png', warning: 'Alignment failed', kind: 'warning', label: 'not aligned' };
  const skippedByNode = new Map([['align-1', { source: 'check', entries: [entry] }]]);
  renderInspector({ method: ALIGN, node, values: {}, skippedByNode, checkingNodeIds: new Set() });
  const notice = screen.getByTestId('analyze-block-skipped-warning');
  expect(notice).toHaveTextContent('1 image not aligned when run');
  expect(notice).toHaveAttribute('title', expect.stringContaining('Passed to the next block as is'));
  expect(screen.getByText('b.png')).toHaveAttribute('title', 'Alignment failed');
});

test('while the first check runs, the panel says so', () => {
  const node = { id: 'align-1', method_id: ALIGN.id, label: 'Align', parameters: {} };
  renderInspector({ method: ALIGN, node, values: {}, skippedByNode: new Map(), checkingNodeIds: new Set(['align-1']) });
  expect(screen.getByTestId('analyze-block-checking')).toHaveTextContent('Checking images...');
});


test('a check that could not run says why on the Align panel', () => {
  const node = { id: 'align-1', method_id: ALIGN.id, label: 'Align', parameters: {} };
  const skippedByNode = new Map([['align-1', { source: 'check', entries: [], error: 'offline' }]]);
  renderInspector({ method: ALIGN, node, values: {}, skippedByNode, checkingNodeIds: new Set() });
  expect(screen.getByTestId('analyze-block-check-error')).toHaveTextContent('Could not check the images: offline');
});
