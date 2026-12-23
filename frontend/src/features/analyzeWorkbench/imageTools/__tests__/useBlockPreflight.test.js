import { act, renderHook } from '@testing-library/react';
import { checkAnalyzeBlock } from '../../../../api/analyses';
import useBlockPreflight from '../useBlockPreflight';

jest.mock('../../../../api/analyses', () => ({ checkAnalyzeBlock: jest.fn() }));

const METHODS = new Map([
  ['source.project_part_images', { id: 'source.project_part_images', parameters: [] }],
  ['preprocess.align', { id: 'preprocess.align', parameters: [{ name: 'transform', type: 'select', default: 'euclidean' }] }],
]);
const IMAGES = [{ image_id: 'img-1', filename: 'a.png' }, { image_id: 'img-2', filename: 'b.png' }];
const INPUT_SOURCE = { source: { image_count: 2, part_count: 1 }, images: IMAGES };
const NODES = [
  { id: 'input-source', method_id: 'source.project_part_images', label: 'Input Images', chain_id: 'chain-1', parameters: {}, x: 0, y: 0 },
  { id: 'align-1', method_id: 'preprocess.align', label: 'Align', chain_id: 'chain-1', parameters: {}, x: 200, y: 0 },
];
const runResult = (nodeId) => ({
  node_results: [{ node_id: nodeId, summary: { image_id: 'img-1', filename: 'a.png', image_skipped: true } }],
});

function renderPreflight(props = {}) {
  const base = {
    projectId: 'proj-1', nodes: NODES, inputSource: INPUT_SOURCE, stagedImages: [], loadedImages: IMAGES,
    exampleImageId: 'img-1', methodById: METHODS, runResult: null,
  };
  return renderHook((overrides) => useBlockPreflight({ ...base, ...overrides }), { initialProps: props });
}

beforeEach(() => {
  window.localStorage.clear();
  checkAnalyzeBlock.mockResolvedValue({
    status: 'completed',
    images: [
      { image_id: 'img-2', filename: 'b.png', status: 'warning', label: 'not aligned', message: 'Alignment failed: no matches.' },
      { image_id: 'img-3', filename: 'c.png', status: 'failed', message: 'Other error' },
    ],
  });
});

test('nothing is checked until asked (the Align tool closing)', async () => {
  const { result, rerender } = renderPreflight();
  rerender({ nodes: NODES.map((node) => ({ ...node, parameters: { transform: 'affine' } })) });
  expect(checkAnalyzeBlock).not.toHaveBeenCalled();
  expect(result.current.byNode.size).toBe(0);

  await act(async () => {
    await result.current.checkBlock('align-1');
  });
  expect(checkAnalyzeBlock).toHaveBeenCalledTimes(1);
  const [projectId, { workflow, nodeId }] = checkAnalyzeBlock.mock.calls[0];
  expect([projectId, nodeId]).toEqual(['proj-1', 'align-1']);
  // Uses the latest settings and the same source a Run would.
  expect(workflow.nodes[1].parameters.transform).toBe('affine');
  expect(workflow.source.kind).toBe('project_parts');
  expect(result.current.byNode.get('align-1')).toEqual({
    source: 'check',
    entries: [
      { imageId: 'img-2', filename: 'b.png', warning: 'Alignment failed: no matches.', kind: 'warning', label: 'not aligned' },
      { imageId: 'img-3', filename: 'c.png', warning: 'Other error', kind: 'failed', label: '' },
    ],
  });
  expect(result.current.checking.size).toBe(0);
});

test('only the images staged for processing are checked, and only Align blocks', async () => {
  const { result } = renderPreflight({ stagedImages: [IMAGES[1]] });
  await act(async () => {
    await result.current.checkBlock('input-source');
    await result.current.checkBlock('align-1');
  });
  expect(checkAnalyzeBlock).toHaveBeenCalledTimes(1);
  expect(checkAnalyzeBlock.mock.calls[0][1].workflow.source.selected_image_ids).toEqual(['img-2']);
});

test('a finished run replaces earlier checks for the images it processed', async () => {
  const { result, rerender } = renderPreflight();
  await act(async () => {
    await result.current.checkBlock('align-1');
  });
  // Run Example: only img-1 was processed, so the check about img-2 stays.
  const example = { node_results: [{ node_id: 'align-1', status: 'completed', summary: { image_id: 'img-1' } }] };
  rerender({ runResult: example });
  expect(result.current.byNode.get('align-1')).toEqual(expect.objectContaining({ source: 'check' }));
  expect(result.current.byNode.get('align-1').entries.map((entry) => entry.imageId)).toEqual(['img-2', 'img-3']);

  // A full run processed the others as well and found them fine: nothing is shown.
  const full = { node_results: ['img-1', 'img-2', 'img-3'].map((id) => ({ node_id: 'align-1', status: 'completed', summary: { image_id: id } })) };
  rerender({ runResult: full });
  expect(result.current.byNode.get('align-1')).toBeUndefined();

  rerender({ runResult: runResult('align-1') });
  expect(result.current.byNode.get('align-1').source).toBe('run');
});

test('a check that cannot run says why, and failed images are listed', async () => {
  checkAnalyzeBlock.mockResolvedValueOnce({ status: 'failed', error: "Block 'Align' has invalid settings: bad", images: [] });
  const { result } = renderPreflight();
  await act(async () => {
    await result.current.checkBlock('align-1');
  });
  expect(result.current.byNode.get('align-1')).toEqual(expect.objectContaining({ entries: [], error: "Block 'Align' has invalid settings: bad" }));

  checkAnalyzeBlock.mockResolvedValueOnce({
    status: 'completed',
    images: [{ image_id: 'img-2', filename: 'b.png', status: 'failed', message: 'Alignment failed: reference missing.' }],
  });
  await act(async () => {
    await result.current.checkBlock('align-1');
  });
  const notice = result.current.byNode.get('align-1');
  expect(notice.error).toBeUndefined();
  expect(notice.entries).toEqual([expect.objectContaining({ imageId: 'img-2', kind: 'failed' })]);
});

test('a failed check request gives no early warning, only the reason', async () => {
  checkAnalyzeBlock.mockRejectedValue(new Error('offline'));
  const { result } = renderPreflight();
  await act(async () => {
    await result.current.checkBlock('align-1');
  });
  expect(result.current.byNode.get('align-1')).toEqual({ entries: [], source: 'check', error: 'offline' });
  expect(result.current.checking.size).toBe(0);
});

test('check results survive a reload while the block and images are unchanged', async () => {
  const first = renderPreflight();
  await act(async () => {
    await first.result.current.checkBlock('align-1');
  });
  first.unmount();

  const reloaded = renderPreflight();
  expect(checkAnalyzeBlock).toHaveBeenCalledTimes(1);
  expect(reloaded.result.current.byNode.get('align-1').entries).toHaveLength(2);
  expect(reloaded.result.current.byNode.get('align-1').source).toBe('check');

  // Changed settings or another image set: the stored result is stale and hidden.
  reloaded.rerender({ nodes: NODES.map((node) => (node.id === 'align-1' ? { ...node, parameters: { transform: 'affine' } } : node)) });
  expect(reloaded.result.current.byNode.get('align-1')).toBeUndefined();
  reloaded.rerender({ nodes: NODES, stagedImages: [IMAGES[1]] });
  expect(reloaded.result.current.byNode.get('align-1')).toBeUndefined();
  reloaded.rerender({ nodes: NODES, stagedImages: [] });
  expect(reloaded.result.current.byNode.get('align-1').entries).toHaveLength(2);
});

test("the last run's notices survive a reload, per project", () => {
  const first = renderPreflight({ runResult: runResult('align-1') });
  expect(first.result.current.byNode.get('align-1').source).toBe('run');
  first.unmount();
  expect(renderPreflight().result.current.byNode.get('align-1').source).toBe('run');
  expect(renderPreflight({ projectId: 'proj-2' }).result.current.byNode.size).toBe(0);
});
