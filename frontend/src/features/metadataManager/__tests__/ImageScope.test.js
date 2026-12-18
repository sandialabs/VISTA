import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ImageScope from '../ImageScope';
import {
  applyImageChanges, evaluateSelection, fetchHistory, fetchMetadataKeys, fetchSelectionMetadata, previewImageChanges,
} from '../../../api/metadataManager';

jest.mock('../../../api/metadataManager', () => ({
  applyImageChanges: jest.fn(),
  fetchHistory: jest.fn(() => Promise.resolve({ batches: [], total: 0 })),
  evaluateSelection: jest.fn(),
  fetchMetadataKeys: jest.fn(),
  fetchSelectionMetadata: jest.fn(),
  previewImageChanges: jest.fn(),
}));

const WAIT = { timeout: 3000 };
const SAMPLE = [{ id: 'i1', filename: 'lot7_grade_A_1.png' }, { id: 'i2', filename: 'lot8_grade_B_2.png' }];

function key(name, values, imageCount = 3, category = 'user') {
  return { key: name, category, image_count: imageCount, distinct_values: values.length, values };
}

const ALL_KEYS = [
  key('grade', [{ value: 'A', count: 2 }, { value: 'B', count: 1 }]),
  key('pixel_dtype', [{ value: 'uint8', count: 3 }], 3, 'derived'),
];
const ONE_KEYS = [key('grade', [{ value: 'A', count: 1 }], 1)];

beforeEach(() => {
  fetchMetadataKeys.mockResolvedValue({ total_images: 3, keys: ALL_KEYS });
  evaluateSelection.mockResolvedValue({ total: 3, matched: 3, sample: SAMPLE });
  fetchSelectionMetadata.mockImplementation((_p, _s, imageId) => Promise.resolve(imageId
    ? { total: 3, matched: 3, image: SAMPLE[0], keys: ONE_KEYS }
    : { total: 3, matched: 3, image: null, keys: ALL_KEYS }));
  previewImageChanges.mockImplementation(() => Promise.resolve({
    token: 't1', total_images: 3,
    summary: { selected: 3, changed: 2, unchanged: 1, added: 0, modified: 2, removed: 0, conflicts: 0 },
    per_key: [{ key: 'grade', added: 0, changed: 2, removed: 0 }],
    items: [], item_total: 0, offset: 0, limit: 100,
    after_keys: [key('grade', [{ value: 'X', count: 2 }, { value: 'B', count: 1 }]), ALL_KEYS[1]],
    after_image: null,
  }));
  fetchHistory.mockResolvedValue({ batches: [], total: 0 });
  applyImageChanges.mockResolvedValue({ batch: { version: 4 }, changed: 2, skipped: 0 });
});

async function openScope(canEdit = true) {
  const user = userEvent.setup();
  render(<ImageScope projectId="p-1" projectConfiguration={{}} canEdit={canEdit} />);
  await screen.findByRole('table', { name: 'User supplied metadata' }, WAIT);
  return user;
}

test('a value shared by some images asks which images change, then stages, previews and confirms', async () => {
  const user = await openScope();
  const undo = screen.getByRole('button', { name: 'Undo' });
  expect(undo).toBeDisabled();
  expect(screen.getByText('Stage a change above to see the metadata as it will be.')).toBeInTheDocument();

  await user.dblClick(screen.getByRole('button', { name: 'grade value A' }));
  const input = screen.getByLabelText('New value for grade');
  await user.clear(input);
  await user.type(input, 'X');
  await user.click(screen.getByRole('button', { name: 'Apply' }));
  const dialog = screen.getByRole('dialog', { name: 'Change grade' });
  await user.click(within(dialog).getByRole('button', { name: 'Selected images with grade = A (2)' }));

  expect(screen.getByRole('list', { name: 'Staged changes' }))
    .toHaveTextContent('Change grade from A to X (selected images where grade is A)');
  expect(undo).toBeEnabled();
  const preview = await screen.findByLabelText('Metadata after the changes', {}, WAIT);
  expect(within(preview).getByRole('row', { name: /grade/ })).toHaveTextContent('changed');
  expect(within(preview).getByRole('row', { name: /grade/ })).toHaveTextContent('X');
  const operations = [{ op: 'set', key: 'grade', value: 'X', only: { type: 'metadata', key: 'grade', op: 'equals', value: 'A' } }];
  expect(previewImageChanges).toHaveBeenLastCalledWith('p-1', expect.objectContaining({ selection: { type: 'all' }, operations }));

  await user.click(screen.getByRole('button', { name: 'Confirm and apply to 2 image(s)' }));
  expect(applyImageChanges).toHaveBeenCalledWith('p-1', { selection: { type: 'all' }, operations, token: 't1' });
  expect(await screen.findByText('Recorded version 4: 2 image(s) changed.')).toBeInTheDocument();
  expect(screen.queryByRole('list', { name: 'Staged changes' })).toBeNull();
  expect(undo).toBeDisabled();
});

test('the dialog can apply to every selected image or cancel', async () => {
  const user = await openScope();
  await user.dblClick(screen.getByRole('button', { name: 'grade value B' }));
  await user.click(screen.getByRole('button', { name: 'Apply' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Apply' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'All 3 selected images' }));
  expect(screen.getByRole('list', { name: 'Staged changes' })).toHaveTextContent('(all selected images)');
});

test('undo removes the last staged change; keys can be renamed or removed', async () => {
  const user = await openScope();
  await user.dblClick(screen.getByRole('button', { name: 'Key grade' }));
  const name = screen.getByLabelText('New name for grade');
  await user.clear(name);
  await user.type(name, 'quality{Enter}');
  await user.dblClick(screen.getByRole('button', { name: 'Key pixel_dtype' }));
  await user.click(screen.getByRole('button', { name: 'Remove key pixel_dtype' }));
  const list = screen.getByRole('list', { name: 'Staged changes' });
  expect(within(list).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
    'Rename grade to quality (all selected images)',
    'Remove pixel_dtype (all selected images)',
  ]);
  await user.click(screen.getByRole('button', { name: 'Undo' }));
  expect(within(list).getAllByRole('listitem')).toHaveLength(1);
});

test('one image: extract proposes a value from its filename and can repeat for all', async () => {
  const user = await openScope();
  await user.selectOptions(screen.getByLabelText('Show'), 'i1');
  await screen.findByText(/Changes apply to lot7_grade_A_1\.png/, {}, WAIT);
  await user.dblClick(screen.getByRole('button', { name: 'grade value A' }));
  await user.click(screen.getByRole('button', { name: 'Extract from filename' }));
  expect(screen.getByLabelText('New value for grade')).toHaveValue('A');
  expect(screen.getByText('Proposed from lot7_grade_A_1.png. Edit it if needed, then Apply.')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Repeat filename matching for all 3 selected images' }));
  expect(screen.getByRole('list', { name: 'Staged changes' })).toHaveTextContent('Set grade from each filename (all selected images)');
  await user.dblClick(screen.getByRole('button', { name: 'grade value A' }));
  await user.click(screen.getByRole('button', { name: 'Apply' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('list', { name: 'Staged changes' })).toHaveTextContent('(lot7_grade_A_1.png)');
  await waitFor(() => expect(previewImageChanges)
    .toHaveBeenLastCalledWith('p-1', expect.objectContaining({ view_image_id: 'i1' })), WAIT);
});

test('find and replace stages a replace change', async () => {
  const user = await openScope();
  await user.click(screen.getByRole('button', { name: 'Find and replace' }));
  const form = screen.getByRole('form', { name: 'Find and replace' });
  await user.type(within(form).getByLabelText('Find'), 'A');
  await user.type(within(form).getByLabelText('Replace with'), 'Alpha');
  await user.click(within(form).getByRole('button', { name: 'Stage' }));
  expect(screen.getByRole('list', { name: 'Staged changes' })).toHaveTextContent('Replace value A with Alpha in grade');
});

test('read-only roles see current metadata without editing', async () => {
  await openScope(false);
  expect(screen.getByRole('note')).toHaveTextContent('Your role can view metadata');
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'grade value A' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '3. Preview' })).toBeNull();
});
