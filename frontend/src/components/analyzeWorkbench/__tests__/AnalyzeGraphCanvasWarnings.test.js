import React from 'react';
import { render, screen } from '@testing-library/react';
import AnalyzeGraphCanvas from '../AnalyzeGraphCanvas';

const NODES = [
  { id: 'input-source', method_id: 'source.project_part_images', label: 'Input Images', x: 0, y: 0 },
  { id: 'align-1', method_id: 'preprocess.align', label: 'Align', x: 200, y: 0 },
];
const METHODS = new Map([
  ['source.project_part_images', { id: 'source.project_part_images', category: 'Source' }],
  ['preprocess.align', { id: 'preprocess.align', category: 'Preprocessing' }],
]);
const skipped = (imageId) => ({
  node_id: 'align-1',
  status: 'skipped',
  message: 'Align left out an image',
  summary: { image_id: imageId, filename: `${imageId}.png`, image_skipped: true, runtime_warning: 'Alignment failed' },
});

function renderCanvas(result, extra = {}) {
  const noop = jest.fn();
  render(
    <AnalyzeGraphCanvas
      status={{ loading: false, result }}
      exampleImageId="a"
      nodes={NODES}
      onValidate={noop}
      onRunExample={noop}
      onRun={noop}
      onStop={noop}
      graphRef={{ current: null }}
      onDragOver={noop}
      onDrop={noop}
      onPointerDownMarquee={noop}
      onPointerMoveMarquee={noop}
      onPointerUpMarquee={noop}
      graphBounds={{ width: 800, height: 400 }}
      edges={[]}
      methodById={METHODS}
      selectedNodeId=""
      selectedNodeIds={[]}
      graphDrag={null}
      onBeginNodeDrag={noop}
      onMoveNodeDrag={noop}
      onEndNodeDrag={noop}
      onNodeClick={noop}
      marquee={null}
      {...extra}
    />,
  );
}

test('a block that left images out of the last run gets a warning badge', () => {
  renderCanvas({ status: 'completed', node_results: [skipped('a'), skipped('b'), skipped('b')] });
  const align = screen.getByRole('button', { name: /Workflow block Align/ });
  expect(align).toHaveClass('has-warning');
  expect(align).toHaveAccessibleName('Workflow block Align, warning: 2 images left out in the last run');
  expect(screen.getByTestId('analyze-node-warning-align-1')).toHaveTextContent('2 images left out');
  expect(screen.getByRole('button', { name: 'Workflow block Input Images' })).not.toHaveClass('has-warning');
});

test('no badge without a run or when nothing was left out', () => {
  renderCanvas(null);
  expect(screen.queryByTestId('analyze-node-warning-align-1')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Workflow block Align' })).not.toHaveClass('has-warning');
});

test('the pre-run check shows the badge before Run', () => {
  const entry = { imageId: 'b', filename: 'b.png', warning: 'w', kind: 'warning', label: 'not aligned' };
  const skippedByNode = new Map([['align-1', { source: 'check', entries: [entry] }]]);
  renderCanvas(null, { skippedByNode });
  expect(screen.getByTestId('analyze-node-warning-align-1')).toHaveTextContent('1 image not aligned');
  const align = screen.getByRole('button', { name: /Workflow block Align/ });
  expect(align).toHaveAccessibleName('Workflow block Align, warning: 1 image not aligned when run');
  expect(align).toHaveAttribute('title', expect.stringContaining('passed to the next block as is'));
});

