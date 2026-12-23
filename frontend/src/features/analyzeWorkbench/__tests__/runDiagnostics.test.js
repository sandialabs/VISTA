import {
  noticeWording,
  runNoticeText,
  fastapiChecklistItems,
  nodeDiagnosticRows,
  remoteJobDetailNodes,
  skippedImageCount,
  skippedImagesByNode,
  statusDetailNodes,
  statusProgressResult,
  workflowHasRemoteFastapi,
} from '../runDiagnostics';

const REMOTE_JOB = {
  job_id: 'job-7',
  remote_status: 'completed',
  uploaded_outputs: ['mask.png'],
  status_probe_http_status: 200,
  return_code: 0,
  log_count: 2,
  log_tail: ['a', 'b'],
};

describe('run diagnostics', () => {
  it('builds diagnostic rows for local and FastAPI node summaries', () => {
    expect(nodeDiagnosticRows({ summary: { backend: 'opencv', detection_count: 0, detection_classes: ['a', 'b'], detections: [{ x: 1 }] } }))
      .toEqual([['Backend', 'opencv'], ['Detections', '0'], ['Classes', 'a | b'], ['First detection', '{"x":1}']]);
    const [remote] = remoteJobDetailNodes([REMOTE_JOB]);
    expect(nodeDiagnosticRows(remote)).toEqual([
      ['Connected', 'yes'], ['Attempted execution', 'yes'], ['Result returned', 'yes'], ['Overlay ready', 'yes'],
      ['Poll HTTP status', '200'], ['Job ID', 'job-7'], ['Job status', 'completed'], ['Return code', '0'],
      ['Remote log lines', '2'], ['Log tail', 'a | b'],
    ]);
    expect(remote).toMatchObject({ node_id: 'job-7', method_id: 'remote_fastapi_job', message: 'Remote FastAPI job job-7 is completed.' });
    expect(remoteJobDetailNodes(null)).toEqual([]);
  });

  it('selects failed, warning, or detecting nodes for status details', () => {
    const nodes = [{ status: 'ok' }, { status: 'failed' }, { summary: { runtime_warning: 'w' } }, { summary: { segment_count: 2 } }];
    expect(statusDetailNodes({ node_results: nodes })).toEqual(nodes.slice(1));
    expect(workflowHasRemoteFastapi([{ method_id: 'segmentation.fastapi.remote' }])).toBe(true);
    expect(workflowHasRemoteFastapi([{ method_id: 'x' }])).toBe(false);
  });

  it('derives the FastAPI checklist from the latest diagnostics', () => {
    const result = { node_results: remoteJobDetailNodes([REMOTE_JOB]) };
    expect(fastapiChecklistItems({ loading: false, result })).toEqual([
      { label: 'Sent', state: 'done', detail: 'Waiting' },
      { label: 'Received', state: 'done', detail: 'Job job-7' },
      { label: 'Responding', state: 'done', detail: 'HTTP 200' },
      { label: 'Processing', state: 'done', detail: 'completed, 2 logs' },
      { label: 'Files', state: 'done', detail: 'Uploaded' },
      { label: 'Overlay', state: 'done', detail: 'Check Inspection' },
    ]);
    expect(fastapiChecklistItems({ result: { node_results: [] } })).toEqual([]);
  });

  it('synthesizes a starting result while a remote run is pending', () => {
    expect(statusProgressResult({ loading: false, result: 'r' })).toBe('r');
    expect(statusProgressResult({ loading: true, message: 'Saving' })).toBeNull();
    const pending = statusProgressResult({ loading: true, message: 'VISTA received the request' });
    expect(pending.node_results[0].summary.fastapi_diagnostics.remote_job_status).toBe('starting');
    expect(fastapiChecklistItems({ loading: true, result: pending }).map((item) => item.state))
      .toEqual(['done', 'pending', 'pending', 'active', 'pending', 'pending']);
  });
});

test('counts images a block left out of the run', () => {
  const skipped = (imageId) => ({ node_id: 'align', status: 'skipped', summary: { image_id: imageId, image_skipped: true } });
  expect(skippedImageCount({ node_results: [skipped('a'), skipped('b'), skipped('a'), { status: 'completed', summary: { image_id: 'c' } }] }))
    .toBe(2);
  expect(skippedImageCount(null)).toBe(0);
  expect(statusDetailNodes({ node_results: [{ ...skipped('a'), summary: { ...skipped('a').summary, runtime_warning: 'left out' } }] }))
    .toHaveLength(1);
});

test('groups left-out images by block, once per image', () => {
  const skipped = (nodeId, imageId) => ({ node_id: nodeId, summary: { image_id: imageId, filename: `${imageId}.png`, image_skipped: true, runtime_warning: 'w' } });
  const byNode = skippedImagesByNode({ node_results: [skipped('align', 'a'), skipped('align', 'a'), skipped('align', 'b'), skipped('other', 'c')] });
  expect(byNode.get('align')).toEqual([
    { imageId: 'a', filename: 'a.png', warning: 'w', kind: 'skipped', label: '' },
    { imageId: 'b', filename: 'b.png', warning: 'w', kind: 'skipped', label: '' },
  ]);
  expect(byNode.get('other')).toHaveLength(1);
  expect(skippedImagesByNode(undefined).size).toBe(0);
});

test('images passed on with a warning are listed too, with their label', () => {
  const unaligned = {
    node_id: 'align',
    status: 'completed',
    summary: { image_id: 'a', filename: 'a.png', image_warning: 'Alignment failed', image_warning_label: 'not aligned', runtime_warning: 'Align on a.png: Alignment failed' },
  };
  const result = { node_results: [unaligned] };
  expect(skippedImagesByNode(result).get('align')).toEqual([
    { imageId: 'a', filename: 'a.png', warning: 'Alignment failed', kind: 'warning', label: 'not aligned' },
  ]);
  expect(skippedImageCount(result)).toBe(1);
  expect(runNoticeText(result)).toBe('1 image had warnings and was passed to the next block as is. See the details below.');
  expect(runNoticeText({ node_results: [{ node_id: 'x', summary: { image_id: 'b', image_skipped: true } }] }))
    .toBe('1 image was left out of the workflow and not passed to the next block. See the details below.');
});

test('notice wording follows the kind of the entries', () => {
  const warning = { kind: 'warning', label: 'not aligned' };
  expect(noticeWording([warning, warning])).toEqual({ count: '2 images not aligned', detail: 'passed to the next block as is' });
  expect(noticeWording([{ kind: 'warning' }]).count).toBe('1 image with warnings');
  expect(noticeWording([{ kind: 'skipped' }])).toEqual({ count: '1 image left out', detail: 'not passed to the next block' });
  expect(noticeWording([warning, { kind: 'skipped' }]).count).toBe('2 images with warnings');
  expect(noticeWording([{ kind: 'failed' }]).count).toBe('1 image failed');
});

