import { conventionKeys, newOperation, operationKeys, operationProblems, toRequestOperation } from '../operations/operationModel';
import { describeChange } from '../preview/PreviewPanel';

test('converts set values by type and strips UI fields', () => {
  const op = { ...newOperation('set'), key: ' grade ', value: '3.5', value_type: 'number' };
  expect(toRequestOperation(op)).toEqual({ op: 'set', key: 'grade', value: 3.5 });
  expect(toRequestOperation({ ...op, value_type: 'boolean', value: 'false' }).value).toBe(false);
  expect(toRequestOperation({ ...op, value_type: 'null' }).value).toBeNull();
  expect(toRequestOperation({ ...op, value_type: 'text', value: '007' }).value).toBe('007');
  const rename = { ...newOperation('rename'), key: 'a ', new_key: ' b' };
  expect(toRequestOperation(rename)).toEqual({ op: 'rename', key: 'a', new_key: 'b', on_conflict: 'skip' });
  const extract = { ...newOperation('extract'), keys: [' lot', ''] };
  expect(toRequestOperation(extract)).toEqual({
    op: 'extract', mode: 'simple', pattern: '_', keys: ['lot', ''], strip_extension: true, overwrite: true,
  });
});

test('reports incomplete operations', () => {
  expect(operationProblems(newOperation('set'), 0)).toEqual(['Change 1: choose a key.']);
  expect(operationProblems({ ...newOperation('set'), key: 'a', value_type: 'number', value: 'x' }, 1)).toEqual(['Change 2: enter a number.']);
  expect(operationProblems({ ...newOperation('rename'), key: 'a' }, 0)[0]).toContain('new key');
  expect(operationProblems({ ...newOperation('replace'), key: 'a' }, 0)[0]).toContain('find');
  expect(operationProblems({ ...newOperation('extract'), keys: [' '] }, 0)[0]).toContain('at least one key');
  expect(operationProblems({ ...newOperation('extract'), mode: 'advanced', pattern: '(', keys: ['a'] }, 0)[0]).toContain('invalid regex');
  expect(operationProblems({ ...newOperation('remove'), key: 'a' }, 0)).toEqual([]);
});

test('lists touched keys and convention keys', () => {
  const ops = [{ ...newOperation('rename'), key: 'a', new_key: 'serial_number' }, { ...newOperation('extract'), keys: ['lot_number', ''] }];
  expect([...operationKeys(ops)].sort()).toEqual(['a', 'lot_number', 'serial_number']);
  const keys = conventionKeys({ file_naming_scheme: { hierarchy_levels: [{ id: 'other', label: 'Coupon ID' }] } });
  expect(keys.has('serial_number')).toBe(true);
  expect(keys.has('coupon_id')).toBe(true);
});

test('describes changes', () => {
  expect(describeChange('a', { to: 'x' })).toBe('a: added x');
  expect(describeChange('a', { from: 1 })).toBe('a: removed (was 1)');
  expect(describeChange('a', { from: null, to: '' })).toBe('a: null → ""');
});
