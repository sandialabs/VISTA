import {
  normalizeSelection,
  parseSelection,
  quoteValue,
  SelectionSyntaxError,
  serializeSelection,
} from '../selectionGrammar';

const fn = (op, value) => ({ type: 'filename', op, value });
const md = (key, op, value) => (value === undefined ? { type: 'metadata', key, op } : { type: 'metadata', key, op, value });

test('parses the documented example', () => {
  expect(parseSelection('(key:grade = A OR filename ~ "lot7") AND NOT key:status = scrap')).toEqual({
    type: 'and',
    children: [
      { type: 'or', children: [md('grade', 'equals', 'A'), fn('contains', 'lot7')] },
      { type: 'not', child: md('status', 'equals', 'scrap') },
    ],
  });
});

test('AND binds tighter than OR and keywords are case-insensitive', () => {
  expect(parseSelection('filename ^= a or filename $= b and not key:x exists')).toEqual({
    type: 'or',
    children: [
      fn('starts_with', 'a'),
      { type: 'and', children: [fn('ends_with', 'b'), { type: 'not', child: md('x', 'exists') }] },
    ],
  });
});

test('parses every operator, quoting and escapes', () => {
  expect(parseSelection('filename =~ "^lot\\\\d+_"')).toEqual(fn('regex', '^lot\\d+_'));
  expect(parseSelection('key:"lot number" != "say \\"hi\\""')).toEqual(md('lot number', 'not_equals', 'say "hi"'));
  expect(parseSelection('key:grade~a')).toEqual(md('grade', 'contains', 'a'));
  expect(parseSelection('key:grade MISSING')).toEqual(md('grade', 'missing'));
  expect(parseSelection('filename = x.png')).toEqual(fn('equals', 'x.png'));
  expect(parseSelection('ALL')).toEqual({ type: 'all' });
});

test.each([
  ['', 'empty'],
  ['filename', 'Expected'],
  ['filename != a', 'Expected =, ~'],
  ['key:a', 'Expected =, !=, ~'],
  ['key:a = ', 'Expected a value'],
  ['(filename ~ a', 'Expected ")"'],
  ['filename ~ a filename ~ b', 'join terms with AND or OR'],
  ['filename ~ "a', 'Unclosed quote'],
  ['key: = a', 'key name'],
])('reports a syntax error for %p', (text, message) => {
  expect(() => parseSelection(text)).toThrow(SelectionSyntaxError);
  expect(() => parseSelection(text)).toThrow(message);
});

test('quotes values that are not bare words', () => {
  expect(quoteValue('A')).toBe('A');
  expect(quoteValue('two words')).toBe('"two words"');
  expect(quoteValue('and')).toBe('"and"');
  expect(quoteValue('key:x')).toBe('"key:x"');
  expect(quoteValue('$5')).toBe('"$5"');
  expect(quoteValue('')).toBe('""');
  expect(quoteValue('a\\b')).toBe('"a\\\\b"');
});

const TREES = [
  { type: 'all' },
  fn('contains', 'lot7'),
  md('status', 'exists'),
  md('weird key', 'equals', 'value with "quotes" and \\ slash'),
  fn('regex', '(?<lot>lot\\d+)_[A-Z]$'),
  { type: 'not', child: { type: 'or', children: [fn('equals', 'a'), fn('equals', 'b')] } },
  { type: 'and', children: [fn('contains', 'a'), { type: 'and', children: [fn('contains', 'b'), fn('contains', 'c')] }] },
  { type: 'or', children: [{ type: 'and', children: [md('a', 'equals', '1'), md('b', 'missing')] }, { type: 'not', child: { type: 'not', child: md('c', 'not_equals', 'or') } }] },
  { type: 'and', children: [fn('ends_with', '.png'), md('n', 'contains', ''), fn('starts_with', 'NOT')] },
];

test.each(TREES.map((tree) => [serializeSelection(tree), tree]))('tree round-trips through %s', (text, tree) => {
  expect(parseSelection(text)).toEqual(tree);
  expect(serializeSelection(parseSelection(text))).toBe(text);
});

test.each([
  ['key:grade=A AND filename~lot7', 'key:grade = A AND filename ~ lot7'],
  ['((filename ~ a))', 'filename ~ a'],
  ['not (filename ~ a or filename ~ b)', 'NOT (filename ~ a OR filename ~ b)'],
])('text %p reaches the canonical form %p', (text, canonical) => {
  expect(serializeSelection(parseSelection(text))).toBe(canonical);
  expect(serializeSelection(parseSelection(canonical))).toBe(canonical);
});

test('normalizes builder trees', () => {
  expect(normalizeSelection({ type: 'and', children: [{ type: 'or', children: [fn('contains', 'a')] }] })).toEqual(fn('contains', 'a'));
  expect(normalizeSelection({ type: 'and', children: [] })).toBeNull();
  expect(normalizeSelection({ type: 'not', child: { type: 'or', children: [] } })).toBeNull();
});
