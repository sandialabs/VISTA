import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import HistoryPanel from '../history/HistoryPanel';
import {
  applyRevert, fetchBatchItems, fetchHistory, fetchImageTimeline, previewRevert,
} from '../../../api/metadataManager';

jest.mock('../../../api/metadataManager', () => ({
  applyRevert: jest.fn(),
  fetchBatchItems: jest.fn(),
  fetchHistory: jest.fn(),
  fetchImageTimeline: jest.fn(),
  previewRevert: jest.fn(),
}));

const batch = (version, extra = {}) => ({
  id: `b${version}`, project_id: 'p-1', scope: 'image', version, kind: 'change', actor: 'eng@example.com',
  at: '2026-12-01T12:00:00Z', summary: { changed: 2 }, operations: [{ op: 'set', key: 'grade', value: 'B' }],
  revert_info: null, reverted_by: [], item_count: 2, ...extra,
});

beforeEach(() => {
  fetchHistory.mockResolvedValue({ batches: [batch(2), batch(1, { reverted_by: [3] })], total: 2 });
  fetchBatchItems.mockResolvedValue({
    items: [{ id: 'it1', batch_id: 'b2', project_id: 'p-1', image_id: 'img1', filename: 'a.png', changes: { grade: { from: 'A', to: 'B' } }, reverted: false }],
    total: 1,
  });
  fetchImageTimeline.mockResolvedValue({
    items: [{ id: 'it1', batch_id: 'b2', project_id: 'p-1', image_id: 'img1', filename: 'a.png', changes: { grade: { from: 'A', to: 'B' } }, reverted: false, batch_version: 2, batch_kind: 'change', actor: 'eng@example.com', at: '2026-12-01T12:00:00Z' }],
    total: 1,
  });
  previewRevert.mockResolvedValue({
    token: 'tok', deleted: 1, batches: [2],
    summary: { selected: 2, changed: 2, unchanged: 0, added: 0, modified: 2, removed: 0, conflicts: 1 },
    items: [{ image_id: 'img1', filename: 'a.png', changes: { grade: { from: 'B', to: 'A' } }, conflicts: ['grade: expected B, now C (edited since)'] }],
    item_total: 1, offset: 0, limit: 100,
  });
  applyRevert.mockResolvedValue({ batch: batch(3, { kind: 'revert' }), changed: 1, skipped: 1 });
});

test('lists versions and reverts one with a conflict policy', async () => {
  const user = userEvent.setup();
  const onChanged = jest.fn();
  render(<HistoryPanel projectId="p-1" canEdit refreshKey={0} onChanged={onChanged} />);
  const v2 = await screen.findByRole('listitem', { name: 'Version 2' });
  expect(v2).toHaveTextContent('set grade: 2 changed');
  expect(screen.getByRole('listitem', { name: 'Version 1' })).toHaveTextContent('Reverted by version 3');
  expect(within(screen.getByRole('listitem', { name: 'Version 1' })).queryByRole('button', { name: 'Revert this version' })).toBeNull();

  await user.click(within(v2).getByRole('button', { name: 'Revert this version' }));
  const dialog = await screen.findByRole('dialog', { name: 'Revert version 2' });
  expect(previewRevert).toHaveBeenCalledWith('p-1', { scope: 'image', target: { type: 'batch', batch_id: 'b2' }, limit: 100 });
  expect(within(dialog).getByRole('status')).toHaveTextContent('1 deleted image(s) will be skipped');
  await user.click(within(dialog).getByLabelText('Overwrite them with the earlier values'));
  await user.click(within(dialog).getByRole('button', { name: 'Revert' }));
  expect(applyRevert).toHaveBeenCalledWith('p-1', { scope: 'image', target: { type: 'batch', batch_id: 'b2' }, token: 'tok', policy: 'overwrite' });
  expect(await screen.findByText(/Recorded version 3: 1 image\(s\) restored, 1 edited value\(s\) kept/)).toBeInTheDocument();
  expect(onChanged).toHaveBeenCalled();
});

test('shows a batch, reverts one image and opens its timeline', async () => {
  const user = userEvent.setup();
  render(<HistoryPanel projectId="p-1" canEdit refreshKey={0} />);
  const v2 = await screen.findByRole('listitem', { name: 'Version 2' });
  await user.click(within(v2).getByRole('button', { name: 'Show changes (2)' }));
  expect(await within(v2).findByText('grade: A → B')).toBeInTheDocument();
  await user.click(within(v2).getByRole('button', { name: 'History of a.png' }));
  const timeline = await screen.findByRole('dialog', { name: 'History of a.png' });
  expect(await within(timeline).findByText('Version 2')).toBeInTheDocument();
  expect(fetchImageTimeline).toHaveBeenCalledWith('p-1', 'img1');
  await user.click(within(timeline).getByRole('button', { name: 'Close' }));

  await user.click(within(v2).getByRole('button', { name: 'Revert a.png' }));
  expect(await screen.findByRole('dialog', { name: 'Revert a.png in version 2' })).toBeInTheDocument();
  expect(previewRevert).toHaveBeenLastCalledWith('p-1', { scope: 'image', target: { type: 'item', item_id: 'it1' }, limit: 100 });
});

test('going back to a version and read-only roles', async () => {
  const user = userEvent.setup();
  const { unmount } = render(<HistoryPanel projectId="p-1" canEdit refreshKey={0} />);
  const v1 = await screen.findByRole('listitem', { name: 'Version 1' });
  expect(within(screen.getByRole('listitem', { name: 'Version 2' })).queryByRole('button', { name: 'Go back to this version' })).toBeNull();
  await user.click(within(v1).getByRole('button', { name: 'Go back to this version' }));
  expect(previewRevert).toHaveBeenLastCalledWith('p-1', { scope: 'image', target: { type: 'version', version: 1 }, limit: 100 });
  unmount();

  render(<HistoryPanel projectId="p-1" canEdit={false} refreshKey={0} />);
  await screen.findByRole('listitem', { name: 'Version 2' });
  expect(screen.queryByRole('button', { name: /Revert|Go back|Undo/ })).toBeNull();
});
