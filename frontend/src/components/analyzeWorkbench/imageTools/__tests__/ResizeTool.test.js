import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { previewAnalyzeBlock } from '../../../../api/analyses';
import { Harness, image, params } from '../__fixtures__/toolHarness';

jest.mock('../../../../api/analyses', () => ({ previewAnalyzeBlock: jest.fn() }));

beforeEach(() => {
  previewAnalyzeBlock.mockImplementation(() => Promise.resolve({
    status: 'completed', input: image(200, 100), output: image(100, 50), summary: {},
  }));
});

const status = () => screen.getByTestId('analyze-tool-resize-status');

test('the first size entered is the default for every image', async () => {
  render(<Harness methodId="preprocess.resize" />);
  await screen.findByTestId('analyze-tool-output-image');
  expect(status()).toHaveTextContent('No default size yet');
  expect(screen.getByLabelText('Use default size')).toBeChecked();
  expect(screen.getByRole('button', { name: 'Clear default' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Width (px)'), { target: { value: '50' } });
  expect(params().default_size).toEqual({ width: 50, height: 25, lock_aspect_ratio: true });
  expect(params().image_sizes).toBeUndefined();
  expect(status()).toHaveTextContent('This image uses the default size. Editing it changes it for all 2 images');
  expect(screen.getByRole('group', { name: 'Default size (px), used by 2 images' })).toBeInTheDocument();
  expect(screen.getByTestId('analyze-tool-resize-overview')).toHaveTextContent('2 images are resized to the default size.');

  // The next image uses the same default.
  fireEvent.click(screen.getByRole('button', { name: 'Next image' }));
  expect(screen.getByLabelText('Width (px)')).toHaveDisplayValue('50');

  // Unlocked, exact sizes are kept.
  fireEvent.click(screen.getByLabelText('Lock aspect ratio'));
  fireEvent.change(screen.getByLabelText('Height (px)'), { target: { value: '70' } });
  expect(params().default_size).toEqual({ width: 50, height: 70, lock_aspect_ratio: false });
  fireEvent.click(screen.getByRole('button', { name: 'Clear default' }));
  expect(params().default_size).toEqual({});
  expect(status()).toHaveTextContent('No default size yet');
});

test('an image can override the default with its own size or no resize', async () => {
  render(<Harness methodId="preprocess.resize" parameters={{ default_size: { width: 50, height: 25, lock_aspect_ratio: true } }} />);
  await screen.findByTestId('analyze-tool-output-image');
  fireEvent.click(screen.getByLabelText('Own size'));
  // The own size starts as a copy of the default and editing it leaves the default alone.
  expect(params().image_sizes).toEqual({ 'img-1': { width: 50, height: 25, lock_aspect_ratio: true } });
  fireEvent.change(screen.getByLabelText('Width (px)'), { target: { value: '80' } });
  expect(params().image_sizes['img-1']).toEqual({ width: 80, height: 40, lock_aspect_ratio: true });
  expect(params().default_size).toEqual({ width: 50, height: 25, lock_aspect_ratio: true });
  expect(status()).toHaveTextContent('This image has its own size.');
  expect(screen.getByRole('group', { name: "This image's size (px)" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Next image' }));
  fireEvent.click(screen.getByLabelText('No resize'));
  expect(params().image_sizes['img-2']).toEqual({ no_resize: true });
  expect(status()).toHaveTextContent('This image is not resized.');
  expect(screen.getByLabelText('Width (px)')).toBeDisabled();
  expect(screen.getByTestId('analyze-tool-resize-overview'))
    .toHaveTextContent('1 image has its own size, 1 image is set to no resize.');

  // Make an own size the default.
  fireEvent.click(screen.getByRole('button', { name: 'Previous image' }));
  fireEvent.click(screen.getByRole('button', { name: 'Make this the default' }));
  expect(params().default_size).toEqual({ width: 80, height: 40, lock_aspect_ratio: true });
  expect(params().image_sizes).toEqual({ 'img-2': { no_resize: true } });
  expect(screen.getByLabelText('Use default size')).toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Next image' }));
  fireEvent.click(screen.getByLabelText('Use default size'));
  expect(params().image_sizes).toEqual({});
});

test('legacy same size for all settings become the default on the first edit', async () => {
  render(<Harness methodId="preprocess.resize" parameters={{ same_size_for_all: true, width: 60, height: 0, lock_aspect_ratio: true, image_sizes: { 'img-2': { width: 10 } } }} />);
  await screen.findByTestId('analyze-tool-output-image');
  expect(screen.getByLabelText('Width (px)')).toHaveDisplayValue('60');
  fireEvent.click(screen.getByLabelText('No resize'));
  expect(params()).toMatchObject({
    same_size_for_all: false,
    default_size: { width: 60, height: 0, lock_aspect_ratio: true },
    image_sizes: { 'img-1': { no_resize: true } },
  });
});

test('a cleared pixel field stays empty and typed leading zeros are dropped', async () => {
  render(<Harness methodId="preprocess.resize" parameters={{ default_size: { width: 50, height: 0, lock_aspect_ratio: false } }} />);
  await screen.findByTestId('analyze-tool-output-image');
  const width = screen.getByLabelText('Width (px)');
  fireEvent.change(width, { target: { value: '' } });
  expect(width).toHaveDisplayValue('');
  expect(params().default_size.width).toBe(0);
  fireEvent.change(width, { target: { value: '06' } });
  expect(width).toHaveDisplayValue('6');
  expect(params().default_size.width).toBe(6);
  fireEvent.change(width, { target: { value: '' } });
  fireEvent.blur(width);
  expect(width).toHaveDisplayValue('0');
  await act(async () => {});
});
