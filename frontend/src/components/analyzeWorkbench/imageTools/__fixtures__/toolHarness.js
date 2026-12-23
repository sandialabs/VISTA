/* global jest */
import React, { useState } from 'react';
import { screen } from '@testing-library/react';
import ImageToolModal from '../ImageToolModal';

// Shared by the image tool tests. Each test file mocks '../../../../api/analyses'
// itself (jest.mock is per file).

// jsdom has no PointerEvent, so pointer events would lose clientX/clientY.
if (typeof window.PointerEvent === 'undefined') {
  class PointerEventPolyfill extends MouseEvent {
    constructor(type, init = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
    }
  }
  window.PointerEvent = PointerEventPolyfill;
}

export const METHODS = new Map([
  ['source.project_part_images', { id: 'source.project_part_images', parameters: [] }],
  ['preprocess.align', {
    id: 'preprocess.align',
    parameters: [
      { name: 'alignment_method', type: 'select', default: 'part_outline', options: ['part_outline', 'features'] },
      { name: 'part_polarity', type: 'select', default: 'auto', options: ['auto', 'bright', 'dark'] },
      { name: 'reference_image_id', type: 'string', default: '' },
      { name: 'feature_boxes', type: 'json', default: [] },
      { name: 'transform', type: 'select', default: 'euclidean', options: ['euclidean', 'affine', 'homography'] },
      { name: 'pass_unaligned', type: 'boolean', default: true },
    ],
  }],
  ['preprocess.crop', {
    id: 'preprocess.crop',
    parameters: [
      { name: 'crop_box', type: 'json', default: {} },
      { name: 'crop_boxes', type: 'json', default: {} },
    ],
  }],
  ['preprocess.resize', {
    id: 'preprocess.resize',
    parameters: [
      { name: 'default_size', type: 'json', default: {} },
      { name: 'image_sizes', type: 'json', default: {} },
      { name: 'same_size_for_all', type: 'boolean', default: false },
      { name: 'lock_aspect_ratio', type: 'boolean', default: true },
      { name: 'width', type: 'integer', default: 0 },
      { name: 'height', type: 'integer', default: 0 },
    ],
  }],
]);
export const IMAGES = [
  { image_id: 'img-1', filename: 'a.png', part_id: 'p1' },
  { image_id: 'img-2', filename: 'b.png', part_id: 'p1' },
];
const INPUT_SOURCE = { source: { image_count: 2, part_count: 1 }, images: IMAGES };
const PIXEL = { content_type: 'image/png', data_base64: 'iVBORw0KGgo=' };

export function image(width, height) {
  return { ...PIXEL, width, height, preview_width: width, preview_height: height };
}

export function Harness({ methodId, parameters = {}, onClose = jest.fn() }) {
  const [nodes, setNodes] = useState([
    { id: 'input-source', method_id: 'source.project_part_images', label: 'Input Images', chain_id: 'chain-1', parameters: {}, x: 0, y: 0 },
    { id: 'tool', method_id: methodId, label: 'Tool block', chain_id: 'chain-1', parameters, x: 200, y: 0 },
  ]);
  const onChangeParameter = (name, value) => setNodes((current) => current.map((node) => (
    node.id === 'tool' ? { ...node, parameters: { ...node.parameters, [name]: value } } : node
  )));
  return (
    <>
      <ImageToolModal
        projectId="proj-1"
        node={nodes[1]}
        nodes={nodes}
        methodById={METHODS}
        inputSource={INPUT_SOURCE}
        images={IMAGES}
        exampleImageId="img-1"
        onChangeParameter={onChangeParameter}
        onClose={onClose}
      />
      <output data-testid="params">{JSON.stringify(nodes[1].parameters)}</output>
    </>
  );
}

export const params = () => JSON.parse(screen.getByTestId('params').textContent);
