import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { previewAnalyzeBlock } from '../../../../api/analyses';
import { Harness, image, params } from '../__fixtures__/toolHarness';

jest.mock('../../../../api/analyses', () => ({ previewAnalyzeBlock: jest.fn() }));

const lastRequest = () => previewAnalyzeBlock.mock.calls[previewAnalyzeBlock.mock.calls.length - 1][1];

beforeEach(() => {
  previewAnalyzeBlock.mockImplementation(() => Promise.resolve({
    status: 'completed',
    input: image(200, 100),
    output: image(100, 50),
    summary: {},
  }));
});

test('shows the incoming image and the preview sent to the next block, and navigates images', async () => {
  render(<Harness methodId="preprocess.resize" />);
  expect(await screen.findByTestId('analyze-tool-output-image')).toBeInTheDocument();
  expect(screen.getByTestId('analyze-tool-incoming-image')).toBeInTheDocument();
  expect(screen.getByText('100 x 50 px')).toBeInTheDocument();
  expect(lastRequest()).toMatchObject({ nodeId: 'tool', imageId: 'img-1' });
  expect(lastRequest().workflow.edges).toEqual([
    expect.objectContaining({ source_node: 'input-source', target_node: 'tool' }),
  ]);
  expect(screen.getByTestId('analyze-tool-image-position')).toHaveTextContent('Image 1 of 2');

  fireEvent.click(screen.getByRole('button', { name: 'Next image' }));
  expect(screen.getByTestId('analyze-tool-image-position')).toHaveTextContent('Image 2 of 2');
  await waitFor(() => expect(lastRequest().imageId).toBe('img-2'));
  fireEvent.click(screen.getByRole('button', { name: 'Previous image' }));
  await waitFor(() => expect(lastRequest().imageId).toBe('img-1'));
});

test('the tool closes from the close button or a full click on the backdrop', async () => {
  const onClose = jest.fn();
  render(<Harness methodId="preprocess.crop" onClose={onClose} />);
  await screen.findByTestId('analyze-tool-output-image');
  fireEvent.click(screen.getByRole('button', { name: 'Close Crop tool' }));
  expect(onClose).toHaveBeenCalledTimes(1);

  const backdrop = document.querySelector('.analyze-tool-backdrop');
  // A drag that starts in the tool and ends on the backdrop does not close it.
  fireEvent.mouseDown(screen.getByRole('dialog'));
  fireEvent.click(backdrop);
  expect(onClose).toHaveBeenCalledTimes(1);
  fireEvent.mouseDown(backdrop);
  fireEvent.click(backdrop);
  expect(onClose).toHaveBeenCalledTimes(2);
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(onClose).toHaveBeenCalledTimes(3);
});

test('the first box drawn or typed is the default for every image', async () => {
  render(<Harness methodId="preprocess.crop" />);
  await screen.findByTestId('analyze-tool-output-image');
  expect(screen.getByLabelText('Use default box')).toBeChecked();
  expect(screen.getByTestId('analyze-tool-crop-status')).toHaveTextContent('No default box yet, so this image is not cropped.');
  fireEvent.change(screen.getByLabelText('Left (px)'), { target: { value: '20' } });
  expect(params().crop_box).toEqual({ left: 20, top: 0, right: 200, bottom: 100 });
  expect(params().crop_boxes).toBeUndefined();
  expect(screen.getByTestId('analyze-tool-crop-status'))
    .toHaveTextContent('This image uses the default box. Editing it changes it for all 2 images that use it.');
  expect(screen.getByTestId('analyze-box-0').querySelector('rect')).toHaveClass('default');

  // The next image shows the same default box.
  fireEvent.click(screen.getByRole('button', { name: 'Next image' }));
  expect(screen.getByLabelText('Left (px)')).toHaveValue(20);
  expect(screen.getByTestId('analyze-box-0').querySelector('rect')).toHaveClass('default');
  fireEvent.click(screen.getByRole('button', { name: 'Clear default' }));
  expect(params().crop_box).toEqual({});
  expect(screen.queryByTestId('analyze-box-0')).not.toBeInTheDocument();
});

test('an image can override the default with its own box or no crop', async () => {
  const defaultBox = { left: 10, top: 10, right: 100, bottom: 60 };
  render(<Harness methodId="preprocess.crop" parameters={{ crop_box: defaultBox }} />);
  await screen.findByTestId('analyze-tool-output-image');

  // Own box starts as a copy of the default, and only this image changes.
  fireEvent.click(screen.getByLabelText('Own box'));
  expect(params().crop_boxes).toEqual({ 'img-1': defaultBox });
  expect(screen.getByTestId('analyze-box-0').querySelector('rect')).toHaveClass('own');
  expect(screen.getByRole('group', { name: "This image's box (px)" })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Right (px)'), { target: { value: '150' } });
  expect(params().crop_boxes['img-1']).toEqual({ ...defaultBox, right: 150 });
  expect(params().crop_box).toEqual(defaultBox);

  // The other image keeps the default; set it to no crop.
  fireEvent.click(screen.getByRole('button', { name: 'Next image' }));
  expect(screen.getByLabelText('Use default box')).toBeChecked();
  expect(screen.getByLabelText('Right (px)')).toHaveValue(100);
  fireEvent.click(screen.getByLabelText('No crop'));
  expect(params().crop_boxes['img-2']).toEqual({ no_crop: true });
  expect(screen.queryByTestId('analyze-box-0')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Left (px)')).toBeDisabled();
  expect(screen.getByTestId('analyze-tool-crop-status')).toHaveTextContent('This image is not cropped.');
  expect(screen.getByTestId('analyze-tool-crop-overview'))
    .toHaveTextContent('1 image has its own box, 1 image is set to no crop.');

  // Back to the default removes the override.
  fireEvent.click(screen.getByLabelText('Use default box'));
  expect(params().crop_boxes).toEqual({ 'img-1': { ...defaultBox, right: 150 } });

  // "Make this the default" promotes an image's own box.
  fireEvent.click(screen.getByRole('button', { name: 'Previous image' }));
  fireEvent.click(screen.getByRole('button', { name: 'Make this the default' }));
  expect(params().crop_box).toEqual({ ...defaultBox, right: 150 });
  expect(params().crop_boxes).toEqual({});
  expect(screen.getByLabelText('Use default box')).toBeChecked();
});

test('crop box can be drawn by dragging on the incoming image', async () => {
  render(<Harness methodId="preprocess.crop" />);
  await screen.findByTestId('analyze-tool-output-image');
  const canvas = screen.getByRole('application', { name: /Incoming image/ });
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200 });
  canvas.setPointerCapture = jest.fn();
  fireEvent.pointerDown(canvas, { clientX: 40, clientY: 20, button: 0, pointerId: 1 });
  fireEvent.pointerMove(canvas, { clientX: 240, clientY: 120, pointerId: 1 });
  fireEvent.pointerUp(canvas, { clientX: 240, clientY: 120, pointerId: 1 });
  // 400 px on screen show a 200 px image, so screen coordinates halve. With
  // no default yet, the drawn box becomes the default.
  expect(params().crop_box).toEqual({ left: 20, top: 10, right: 120, bottom: 60 });

  // Dragging the south-east anchor point resizes the box.
  fireEvent.pointerDown(screen.getByTestId('analyze-box-0-handle-se'), { clientX: 240, clientY: 120, button: 0, pointerId: 2 });
  fireEvent.pointerMove(canvas, { clientX: 300, clientY: 160, pointerId: 2 });
  fireEvent.pointerUp(canvas, { pointerId: 2 });
  expect(params().crop_box).toEqual({ left: 20, top: 10, right: 150, bottom: 80 });

  // With "Own box", dragging edits only this image's box.
  fireEvent.click(screen.getByLabelText('Own box'));
  fireEvent.pointerDown(screen.getByTestId('analyze-box-0-handle-se'), { clientX: 300, clientY: 160, button: 0, pointerId: 3 });
  fireEvent.pointerMove(canvas, { clientX: 360, clientY: 180, pointerId: 3 });
  fireEvent.pointerUp(canvas, { pointerId: 3 });
  expect(params().crop_boxes['img-1']).toEqual({ left: 20, top: 10, right: 180, bottom: 90 });
  expect(params().crop_box).toEqual({ left: 20, top: 10, right: 150, bottom: 80 });
});

test('align boxes are edited on the reference image and failures are shown', async () => {
  previewAnalyzeBlock.mockImplementation((_project, { imageId }) => Promise.resolve(imageId === 'img-2'
    ? { status: 'failed', input: image(200, 100), output: null, error: 'Alignment failed: found 3 matching features.', failed_node_id: 'tool', failure_kind: 'image' }
    : { status: 'completed', input: image(200, 100), output: image(200, 100), summary: {} }));
  render(<Harness methodId="preprocess.align" parameters={{ alignment_method: 'features', feature_boxes: [{ x: 10, y: 10, width: 40, height: 30 }] }} />);
  await screen.findByTestId('analyze-tool-output-image');
  expect(screen.getByText('This is the reference image')).toBeInTheDocument();
  expect(screen.getByTestId('analyze-box-0')).toBeInTheDocument();
  expect(screen.getByLabelText('Alignment type')).toHaveValue('euclidean');
  fireEvent.change(screen.getByLabelText('Alignment type'), { target: { value: 'homography' } });
  expect(params().transform).toBe('homography');
  fireEvent.change(screen.getByLabelText('Max features'), { target: { value: '5000' } });
  expect(params().max_features).toBe(5000);

  fireEvent.click(screen.getByRole('button', { name: 'Next image' }));
  expect(await screen.findByTestId('analyze-tool-error')).toHaveTextContent('Align failed on this image: Alignment failed: found 3 matching features.');
  expect(screen.queryByTestId('analyze-box-0')).not.toBeInTheDocument();
  expect(screen.getByText(/Alignment boxes are placed on the reference image/)).toBeInTheDocument();

  // No reference set: the dropdown names the example image it uses.
  const reference = screen.getByLabelText('Reference image');
  expect(reference.value).toBe('');
  expect(reference.selectedOptions[0].textContent).toMatch(/\(Input Images example\)$/);
  expect(reference.selectedOptions[0].textContent).not.toBe('Input Images example');
  fireEvent.click(screen.getByRole('button', { name: 'Use this image as reference' }));
  expect(params().reference_image_id).toBe('img-2');
  expect(screen.getByLabelText('Reference image')).toHaveValue('img-2');
  expect(screen.getByText('This is the reference image')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Delete box 1' }));
  expect(params().feature_boxes).toEqual([]);
});

test('request errors are shown instead of the preview', async () => {
  previewAnalyzeBlock.mockImplementation(() => Promise.reject(Object.assign(new Error('Request failed'), {
    name: 'ApiError',
    payload: { detail: "Block 'tool' is not connected to an Input Images block." },
  })));
  render(<Harness methodId="preprocess.resize" />);
  expect(await screen.findByTestId('analyze-tool-error')).toHaveTextContent('not connected to an Input Images block');
  await act(async () => {});
});

test('an image Align cannot match is passed on unaligned, with a warning', async () => {
  previewAnalyzeBlock.mockImplementation(() => Promise.resolve({
    status: 'completed',
    input: image(200, 100),
    output: image(200, 100),
    warning: 'Alignment failed: found 0 matching features. The image was passed to the next block unaligned.',
  }));
  render(<Harness methodId="preprocess.align" />);
  const warning = await screen.findByTestId('analyze-tool-warning');
  expect(warning).toHaveTextContent('Align failed on this image: Alignment failed: found 0 matching features.');
  expect(warning).toHaveTextContent('passed to the next block unaligned');
  expect(screen.queryByTestId('analyze-tool-error')).not.toBeInTheDocument();
  expect(screen.getByTestId('analyze-tool-output-image')).toBeInTheDocument();
  await act(async () => {});
});

test('an image the block leaves out is shown as a warning, not an error', async () => {
  previewAnalyzeBlock.mockImplementation(() => Promise.resolve({
    status: 'skipped',
    input: image(200, 100),
    output: null,
    warning: 'Alignment failed: found 0 matching features. This image is not passed to the next block.',
    failed_node_id: 'tool',
  }));
  render(<Harness methodId="preprocess.align" />);
  const warning = await screen.findByTestId('analyze-tool-warning');
  expect(warning).toHaveTextContent('Align failed on this image: Alignment failed: found 0 matching features.');
  expect(warning).toHaveTextContent('not passed to the next block');
  expect(screen.queryByTestId('analyze-tool-error')).not.toBeInTheDocument();
  expect(screen.queryByTestId('analyze-tool-output-image')).not.toBeInTheDocument();
  expect(screen.getByRole('application', { name: /Incoming image/ })).toBeInTheDocument();
});

test('an image left out by an earlier block is explained without blaming this tool', async () => {
  previewAnalyzeBlock.mockImplementation(() => Promise.resolve({
    status: 'skipped',
    input: null,
    output: null,
    warning: "Upstream block 'Align' left this image out: Alignment failed. It does not reach this block.",
    failed_node_id: 'align-1',
  }));
  render(<Harness methodId="preprocess.resize" />);
  const warning = await screen.findByTestId('analyze-tool-warning');
  expect(warning).toHaveTextContent("Upstream block 'Align' left this image out");
  expect(warning).not.toHaveTextContent('Resize failed on this image');
});

test('invalid settings on another block are not reported as this tool failing', async () => {
  previewAnalyzeBlock.mockImplementation(() => Promise.resolve({
    status: 'failed',
    input: null,
    output: null,
    error: "Block 'Window / Level' has invalid settings: Node 'wl' parameter 'window' is below the minimum",
    failed_node_id: 'wl',
    failure_kind: 'settings',
  }));
  render(<Harness methodId="preprocess.align" />);
  const alert = await screen.findByTestId('analyze-tool-error');
  expect(alert).toHaveTextContent("Block 'Window / Level' has invalid settings");
  expect(alert).not.toHaveTextContent('Align failed on this image');
});

test('Align passes images that fail to align on by default; unchecking leaves them out', async () => {
  render(<Harness methodId="preprocess.align" />);
  await screen.findByTestId('analyze-tool-output-image');
  const option = screen.getByLabelText('Pass images that fail to align to the next block');
  expect(option).toBeChecked();
  expect(screen.getByTestId('analyze-tool-align-pass-unaligned-hint')).toHaveTextContent('goes on unaligned');
  fireEvent.click(option);
  expect(params().pass_unaligned).toBe(false);
  expect(screen.getByTestId('analyze-tool-align-pass-unaligned-hint')).toHaveTextContent('is left out of the next blocks');
  // The preview request carries the setting.
  await waitFor(() => expect(lastRequest().workflow.nodes[1].parameters.pass_unaligned).toBe(false));
});

test('Part outline is the default method; feature matching swaps in its own settings', async () => {
  render(<Harness methodId="preprocess.align" />);
  await screen.findByTestId('analyze-tool-output-image');
  expect(screen.getByLabelText('Method')).toHaveValue('part_outline');
  expect(screen.queryByLabelText('Feature detector')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Alignment type')).not.toBeInTheDocument();
  expect(screen.getByTestId('analyze-tool-align-outline-hint')).toHaveTextContent('up to 45 degrees');
  expect(screen.getByText('Part to align on (optional)')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Part polarity'), { target: { value: 'dark' } });
  expect(params().part_polarity).toBe('dark');
  fireEvent.change(screen.getByLabelText('Method'), { target: { value: 'features' } });
  expect(params().alignment_method).toBe('features');
  expect(screen.getByLabelText('Feature detector')).toBeInTheDocument();
  expect(screen.queryByLabelText('Part polarity')).not.toBeInTheDocument();
  await waitFor(() => expect(lastRequest().workflow.nodes[1].parameters.alignment_method).toBe('features'));
});
