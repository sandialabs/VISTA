import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ImageScope from '../ImageScope';
import { applyImageChanges, evaluateSelection, fetchHistory, fetchMetadataKeys, previewImageChanges } from '../../../api/metadataManager';

jest.mock('../../../api/metadataManager', () => ({
  applyImageChanges: jest.fn(),
  fetchHistory: jest.fn(() => Promise.resolve({ batches: [], total: 0 })),
  evaluateSelection: jest.fn(),
  fetchMetadataKeys: jest.fn(),
  previewImageChanges: jest.fn(),
}));

const items = Array.from({ length: 150 }, (_, i) => ({
  image_id: `i${i}`, filename: `img_${i}.png`, changes: { grade: { from: 'A', to: 'B' } }, conflicts: [],
}));

function previewPage(body) {
  const pageItems = items.slice(body.offset, body.offset + body.limit);
  return Promise.resolve({
    token: 't1',
    total_images: 200,
    summary: { selected: 150, changed: 150, unchanged: 0, added: 0, modified: 150, removed: 0, conflicts: 0 },
    per_key: [{ key: 'grade', added: 0, changed: 150, removed: 0 }],
    items: pageItems,
    item_total: items.length,
    offset: body.offset,
    limit: body.limit,
  });
}

beforeEach(() => {
  fetchMetadataKeys.mockResolvedValue({ total_images: 200, keys: [{ key: 'grade', image_count: 200, values: [], distinct_values: 2 }] });
  evaluateSelection.mockResolvedValue({ total: 200, matched: 150, sample: [{ id: 'i0', filename: 'lot7_A_001.png' }] });
  previewImageChanges.mockImplementation((_projectId, body) => previewPage(body));
  fetchHistory.mockResolvedValue({ batches: [], total: 0 });
  applyImageChanges.mockResolvedValue({ batch: { version: 4 }, changed: 150, skipped: 0 });
});

test('adds a change, previews it and warns about convention keys', async () => {
  const user = userEvent.setup();
  render(<ImageScope projectId="p-1" projectConfiguration={{}} canEdit />);
  expect(await screen.findByText(/of 200 images match/)).toBeInTheDocument();

  const preview = screen.getByRole('button', { name: 'Preview changes' });
  expect(preview).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Add change' }));
  const change = screen.getByRole('listitem', { name: 'Change 1: Set a value' });
  await user.type(within(change).getByLabelText('Key'), 'serial_number');
  expect(screen.getByRole('note')).toHaveTextContent('serial_number is used by the filename convention');
  await user.clear(within(change).getByLabelText('Key'));
  await user.type(within(change).getByLabelText('Key'), 'grade');
  await user.type(within(change).getByLabelText('Value'), 'B');
  await user.click(preview);

  expect(await screen.findByLabelText('Preview summary')).toHaveTextContent('Images changed150');
  expect(previewImageChanges).toHaveBeenLastCalledWith('p-1', expect.objectContaining({
    selection: { type: 'all' },
    operations: [{ op: 'set', key: 'grade', value: 'B' }],
    offset: 0,
    limit: 100,
    changed_only: true,
  }));
  const list = screen.getByRole('list', { name: 'Per-image changes' });
  expect(within(list).getAllByRole('listitem').length).toBeLessThan(40);
  expect(within(list).getByText('img_0.png')).toBeInTheDocument();
  expect(screen.getByText('Showing 100 of 150')).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'grade' }));
  expect(previewImageChanges).toHaveBeenLastCalledWith('p-1', expect.objectContaining({ key: 'grade', offset: 0 }));

  const confirm = screen.getByRole('button', { name: 'Confirm and apply to 150 image(s)' });
  expect(confirm).toBeEnabled();
  await user.type(within(change).getByLabelText('Value'), 'C');
  expect(screen.getByText('The selection or changes were edited; preview again.')).toBeInTheDocument();
  expect(confirm).toBeDisabled();
  await user.clear(within(change).getByLabelText('Value'));
  await user.type(within(change).getByLabelText('Value'), 'B');
  expect(confirm).toBeEnabled();
  await user.click(confirm);
  expect(applyImageChanges).toHaveBeenCalledWith('p-1', expect.objectContaining({
    token: 't1', operations: [{ op: 'set', key: 'grade', value: 'B' }], selection: { type: 'all' },
  }));
  expect(await screen.findByText('Recorded version 4: 150 image(s) changed.')).toBeInTheDocument();
  expect(screen.queryByRole('listitem', { name: /Change 1/ })).toBeNull();
  expect(fetchHistory).toHaveBeenCalledTimes(2);
});

test('extract shows the sample filename split into keys', async () => {
  const user = userEvent.setup();
  render(<ImageScope projectId="p-1" projectConfiguration={{}} canEdit />);
  await screen.findByText(/of 200 images match/);
  await user.selectOptions(screen.getByLabelText('Kind of change'), 'extract');
  await user.click(screen.getByRole('button', { name: 'Add change' }));
  expect(screen.getByText('lot7')).toBeInTheDocument();
  expect(screen.getByText('A')).toBeInTheDocument();
  expect(screen.getByText('001')).toBeInTheDocument();
  await user.type(screen.getByLabelText('Key for value 3'), 'index');
  expect(screen.getByLabelText('Key for value 3')).toHaveValue('index');
  expect(screen.getByLabelText('Key for value 2')).toHaveValue('');
});

test('read-only roles see the selection but no changes', async () => {
  render(<ImageScope projectId="p-1" projectConfiguration={{}} canEdit={false} />);
  expect(await screen.findByText(/of 200 images match/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Add change' })).toBeNull();
  expect(screen.getByRole('note')).toHaveTextContent('can view metadata but not change it');
});
