import cases from '../edit/__fixtures__/filenameValueCases.json';
import { valueAfterKey } from '../edit/filenameValue';
import {
  changedKeys, changeRequest, extractAfterKeyChange, guessType, onlyFor, removeKeyChange, renameKeyChange,
  replaceChange, setValueChange, typedValue,
} from '../edit/stagedChanges';

test.each(cases.cases)('valueAfterKey($filename, $key) is $expected', ({ filename, key, expected }) => {
  expect(valueAfterKey(filename, key)).toBe(expected);
});

test('typed values convert text and reject invalid numbers', () => {
  expect(typedValue('42', 'number')).toBe(42);
  expect(() => typedValue('4x', 'number')).toThrow('Enter a number.');
  expect(() => typedValue('', 'number')).toThrow('Enter a number.');
  expect(typedValue('TRUE', 'boolean')).toBe(true);
  expect(typedValue('anything', 'null')).toBeNull();
  expect(typedValue(7, 'text')).toBe('7');
  expect(guessType('false')).toBe('boolean');
  expect(guessType('A')).toBe('text');
});

test('scopes become an only selection', () => {
  expect(onlyFor({ kind: 'all' }, 'grade')).toBeUndefined();
  expect(onlyFor({ kind: 'image', id: 'i1' }, 'grade')).toEqual({ type: 'images', ids: ['i1'] });
  expect(onlyFor({ kind: 'value', value: 3 }, 'grade'))
    .toEqual({ type: 'metadata', key: 'grade', op: 'equals', value: '3' });
});

test('builders make operations and descriptions', () => {
  const set = setValueChange({ key: 'grade', value: 'X', scope: { kind: 'value', value: 'A' }, from: 'A' });
  expect(set.description).toBe('Change grade from A to X (selected images where grade is A)');
  expect(set.operation.only).toEqual({ type: 'metadata', key: 'grade', op: 'equals', value: 'A' });
  const add = setValueChange({ key: 'note', value: '', scope: { kind: 'all' } });
  expect(add.description).toBe('Set note to "" (all selected images)');
  expect(add.operation).toEqual({ op: 'set', key: 'note', value: '' });
  const rename = renameKeyChange({ key: 'grade', newKey: 'quality', scope: { kind: 'image', id: 'i1', filename: 'a.png' } });
  expect(rename.operation).toEqual({
    op: 'rename', key: 'grade', new_key: 'quality', on_conflict: 'skip', only: { type: 'images', ids: ['i1'] },
  });
  expect(rename.description).toBe('Rename grade to quality (a.png)');
  const replace = replaceChange({ key: 'grade', find: 'A', replace: 'B', match: 'substring', scope: { kind: 'all' } });
  expect(replace.operation).toEqual({ op: 'replace', key: 'grade', find: 'A', replace: 'B', match: 'substring', case_sensitive: false });
  expect(replace.description).toBe('Replace text A with B in grade (all selected images)');
  const extract = extractAfterKeyChange({ key: 'lot', scope: { kind: 'all' } });
  expect(extract.operation).toEqual({ op: 'extract_after_key', key: 'lot', overwrite: true });
  expect(set.id).not.toBe(add.id);

  const changes = [set, rename, removeKeyChange({ key: 'note', scope: { kind: 'all' } })];
  expect([...changedKeys(changes)]).toEqual(['grade', 'quality', 'note']);
  expect(changeRequest({ type: 'all' }, changes).operations).toHaveLength(3);
  expect(changeRequest({ type: 'all' }, [])).toBeNull();
  expect(changeRequest(null, changes)).toBeNull();
});
