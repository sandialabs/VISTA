import { describeBatch } from '../history/describeBatch';
import { conventionKeys } from '../operations/operationModel';
import { describeChange } from '../preview/PreviewPanel';

test('lists convention keys', () => {
  const keys = conventionKeys({ file_naming_scheme: { hierarchy_levels: [{ id: 'other', label: 'Coupon ID' }] } });
  expect(keys.has('serial_number')).toBe(true);
  expect(keys.has('coupon_id')).toBe(true);
});

test('describes changes', () => {
  expect(describeChange('a', { to: 'x' })).toBe('a: added x');
  expect(describeChange('a', { from: 1 })).toBe('a: removed (was 1)');
  expect(describeChange('a', { from: null, to: '' })).toBe('a: null → ""');
});

test('describes staged batches with their scopes', () => {
  const batch = {
    kind: 'change',
    summary: { changed: 3 },
    operations: [
      { op: 'set', key: 'grade', value: 'X', only: { type: 'metadata', key: 'grade', op: 'equals', value: 'A' } },
      { op: 'remove', key: 'note', only: { type: 'images', ids: ['i1'] } },
      { op: 'extract_after_key', key: 'lot' },
    ],
  };
  expect(describeBatch(batch)).toBe('set grade (where grade is A); remove note (1 image); set lot from filename: 3 changed');
});
