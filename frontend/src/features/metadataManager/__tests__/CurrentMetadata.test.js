import React from 'react';
import { render, screen, within } from '@testing-library/react';
import CurrentMetadataEditor from '../edit/CurrentMetadataEditor';
import PreviewMetadata, { compareKeys } from '../edit/PreviewMetadata';
import { groupByCategory } from '../current/categories';
import { isUniform } from '../current/ValueList';

function key(name, category, values, imageCount = 2) {
  return { key: name, category, image_count: imageCount, distinct_values: values.length, values };
}

const KEYS = [
  key('lot', 'user', [{ value: '7', count: 1 }, { value: '8', count: 1 }]),
  key('modality', 'user', [{ value: 'xray', count: 2 }]),
  key('pixel_dtype', 'derived', [{ value: 'uint16', count: 2 }]),
];
const VIEW = { single: false, image: null, matched: 2 };

function renderEditor(canEdit) {
  render(
    <CurrentMetadataEditor result={{ total: 3, matched: 2, image: null, keys: KEYS }} view={VIEW} canEdit={canEdit}
      keyListId="keys" proposalFilename="lot7_a.tif" stagedCount={0} onStage={jest.fn()} onUndo={jest.fn()} />,
  );
}

test('groups keys into user supplied, derived and internal sections', () => {
  renderEditor(true);
  const user = screen.getByRole('table', { name: 'User supplied metadata' });
  expect(within(user).getByRole('row', { name: /lot/ })).toHaveTextContent('2 distinct');
  expect(within(user).getByRole('button', { name: 'modality value xray' })).toBeInTheDocument();
  expect(screen.getByRole('table', { name: 'Derived metadata' })).toHaveTextContent('uint16');
  expect(screen.getByText('No internal metadata.')).toBeInTheDocument();
  expect(screen.getByText(/Changes apply to all 2 selected images/)).toBeInTheDocument();
});

test('read-only roles get plain values', () => {
  renderEditor(false);
  expect(screen.getByRole('table', { name: 'User supplied metadata' })).toHaveTextContent('xray');
  expect(screen.queryByRole('button', { name: 'modality value xray' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
});

test('unknown categories count as user supplied', () => {
  const groups = groupByCategory([{ key: 'a', category: 'derived' }, { key: 'b', category: 'other' }, { key: 'c' }]);
  expect(groups.derived.map((entry) => entry.key)).toEqual(['a']);
  expect(groups.user.map((entry) => entry.key)).toEqual(['b', 'c']);
  expect(groups.internal).toEqual([]);
});

test('a value is uniform only when every shown image has it', () => {
  expect(isUniform(KEYS[1], 2, false)).toBe(true);
  expect(isUniform(KEYS[0], 2, false)).toBe(false);
  expect(isUniform(key('x', 'user', [{ value: 'a', count: 1 }], 1), 2, false)).toBe(false);
  expect(isUniform(KEYS[0], 1, true)).toBe(true);
});

test('compareKeys marks added, removed, changed and unchanged keys', () => {
  const after = [
    key('lot', 'user', [{ value: '9', count: 2 }]),
    KEYS[1],
    key('grade', 'user', [{ value: 'A', count: 2 }]),
  ];
  expect(compareKeys(KEYS, after).map(({ key: name, state }) => [name, state])).toEqual([
    ['grade', 'added'], ['lot', 'changed'], ['modality', 'unchanged'], ['pixel_dtype', 'removed'],
  ]);
});

test('the preview shows the metadata after the changes with badges', () => {
  const after = [key('lot', 'user', [{ value: '9', count: 2 }]), KEYS[1]];
  render(<PreviewMetadata beforeKeys={KEYS} afterKeys={after} view={VIEW} />);
  const preview = screen.getByLabelText('Metadata after the changes');
  const lot = within(preview).getByRole('row', { name: /lot/ });
  expect(lot).toHaveTextContent('changed');
  expect(lot).toHaveTextContent('9');
  expect(lot).toHaveClass('mm-preview-changed');
  expect(within(preview).getByRole('row', { name: /pixel_dtype/ })).toHaveTextContent('removed');
  expect(within(preview).getByRole('row', { name: /modality/ })).not.toHaveTextContent('changed');
});
