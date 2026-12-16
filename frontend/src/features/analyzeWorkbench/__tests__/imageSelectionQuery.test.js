import {
  collectQueryKeys,
  evaluateSelectionQuery,
  imageSelectionFields,
  normalizeFieldKey,
  parseSelectionQuery,
  queryTerm,
  quoteQueryToken,
  resolveFieldKey,
  SELECTION_QUERY_MAX_LENGTH,
  SelectionQuerySyntaxError,
  selectionFieldCatalog,
} from '../imageSelectionQuery';

const image = (id, fields = {}, imageMetadata = {}, metadata = {}) => ({
  image_id: id,
  filename: `${id}.png`,
  part_id: `part-${id}`,
  part_serial_number: 'SN-1',
  metadata,
  image_metadata: imageMetadata,
  ...fields,
});

// Serial 10 appears both as "10" and zero-padded "010".
const IMAGES = [
  image('a', { modality: 'optical', side: 'C', part_serial_number: '10' }, { camera: 'Alpha 1', layer: 3 }),
  image('b', { modality: 'optical', side: 'C', part_serial_number: '11' }, { camera: 'beta' }),
  image('c', { modality: 'xray', side: 'C', part_serial_number: '12' }),
  image('d', { modality: 'Optical', side: 'A', part_serial_number: '13' }),
  image('e', { modality: 'optical', side: 'c', part_serial_number: '010' }),
  image('f', { modality: 'optical', side: 'C', part_serial_number: '14', overlay: true }, { inspected: false }),
];

const ids = (query, images = IMAGES) => {
  const result = evaluateSelectionQuery(query, images);
  if (!result.ok) throw new Error(`unexpected error: ${result.error.message}`);
  return result.matchIds;
};

const syntaxError = (query) => {
  const result = evaluateSelectionQuery(query, IMAGES);
  expect(result.ok).toBe(false);
  return result.error;
};

describe('parseSelectionQuery', () => {
  test('returns null for blank queries', () => {
    expect(parseSelectionQuery('')).toBeNull();
    expect(parseSelectionQuery('   \n\t ')).toBeNull();
    expect(parseSelectionQuery(undefined)).toBeNull();
    expect(parseSelectionQuery(null)).toBeNull();
  });

  test('parses the feature example into AND/NOT with explicit grouping', () => {
    expect(parseSelectionQuery('("modality":"optical" AND "side":"C") NOT "serial":10')).toEqual({
      type: 'and',
      operands: [
        {
          type: 'and',
          operands: [
            { type: 'term', key: 'modality', value: 'optical', position: 1 },
            { type: 'term', key: 'side', value: 'C', position: 26 },
          ],
        },
        { type: 'not', operand: { type: 'term', key: 'serial', value: '10', position: 42 } },
      ],
    });
  });

  test('gives NOT higher precedence than AND and AND higher than OR', () => {
    expect(parseSelectionQuery('a:1 OR b:2 AND NOT c:3')).toEqual({
      type: 'or',
      operands: [
        expect.objectContaining({ type: 'term', key: 'a' }),
        {
          type: 'and',
          operands: [
            expect.objectContaining({ type: 'term', key: 'b' }),
            { type: 'not', operand: expect.objectContaining({ key: 'c' }) },
          ],
        },
      ],
    });
  });

  test('accepts symbol operators, lowercase words and implicit AND', () => {
    // Compare structure only: term positions differ with operator length.
    const shape = (node) => {
      if (!node) return node;
      if (node.type === 'term') return `${node.key}:${node.value}`;
      if (node.type === 'not') return { not: shape(node.operand) };
      return { [node.type]: node.operands.map(shape) };
    };
    const same = (a, b) => expect(shape(parseSelectionQuery(a))).toEqual(shape(parseSelectionQuery(b)));
    same('a:1 && b:2 || !c:3', 'a:1 AND b:2 OR NOT c:3');
    same('a:1 and b:2 or not c:3', 'a:1 AND b:2 OR NOT c:3');
    same('a:1 & b:2 | c:3', 'a:1 AND b:2 OR c:3');
    same('a:1 b:2', 'a:1 AND b:2');
    expect(shape(parseSelectionQuery('a:1 b:2 OR c:3'))).toEqual({ or: [{ and: ['a:1', 'b:2'] }, 'c:3'] });
  });

  test('handles single quotes, escapes and spaces around the colon', () => {
    const ast = parseSelectionQuery(`'my key' : "say \\"hi\\" \\\\ there"`);
    expect(ast).toMatchObject({ type: 'term', key: 'my key', value: 'say "hi" \\ there' });
  });

  test('lets quoted operator words be values', () => {
    expect(parseSelectionQuery('mode:"AND"')).toMatchObject({ type: 'term', value: 'AND' });
  });

  test.each([
    ['(modality:optical', /Expected "\)" to close/],
    ['modality:optical)', /Unmatched "\)"/],
    ['()', /Empty parentheses/],
    ['modality optical', /Expected ":" after "modality"/],
    ['modality:', /Expected a value after "modality:"/],
    ['modality:AND', /Expected a value after "modality:", found AND/],
    [':optical', /Unexpected ":"/],
    ['"":x', /Keys cannot be empty/],
    ['a:1 AND', /Expected a key:value term/],
    ['OR a:1', /Unexpected OR/],
    ['a:1 OR OR b:2', /Unexpected OR/],
    ['"open', /Missing closing " quote/],
    ["'open", /Missing closing ' quote/],
    ['a:1 :', /Unexpected ":"/],
  ])('rejects %j', (query, message) => {
    expect(() => parseSelectionQuery(query)).toThrow(SelectionQuerySyntaxError);
    expect(syntaxError(query).message).toMatch(message);
  });

  test('reports 0-based error positions', () => {
    expect(syntaxError('a:1 )').position).toBe(4);
    expect(syntaxError('(a:1').position).toBe(4);
    expect(syntaxError('  "x').position).toBe(2);
  });

  test('limits query length and nesting depth', () => {
    expect(syntaxError('a'.repeat(SELECTION_QUERY_MAX_LENGTH + 1)).message).toMatch(/at most/);
    expect(syntaxError(`${'('.repeat(80)}a:1${')'.repeat(80)}`).message).toMatch(/nested too deeply/);
    expect(syntaxError(`${'NOT '.repeat(80)}a:1`).message).toMatch(/nested too deeply/);
    expect(() => parseSelectionQuery(`${'('.repeat(30)}a:1${')'.repeat(30)}`)).not.toThrow();
  });
});

describe('evaluateSelectionQuery', () => {
  test('selects every image for a blank query', () => {
    const result = evaluateSelectionQuery('  ', IMAGES);
    expect(result).toMatchObject({ ok: true, empty: true, unknownKeys: [] });
    expect(result.matchIds).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(result.matches).toBe(IMAGES);
  });

  test('implements the feature example: optical side C except serial 10', () => {
    expect(ids('("modality":"optical" AND "side":"C") NOT "serial":10')).toEqual(['b', 'f']);
  });

  test('parentheses change the result', () => {
    expect(ids('modality:xray OR modality:optical AND side:A')).toEqual(['c', 'd']);
    expect(ids('(modality:xray OR modality:optical) AND side:A')).toEqual(['d']);
  });

  test('matches values case-insensitively and numbers numerically', () => {
    expect(ids('modality:OPTICAL side:a')).toEqual(['d']);
    expect(ids('serial:10')).toEqual(['a', 'e']);
    expect(ids('serial:10.0')).toEqual(['a', 'e']);
    expect(ids('layer:3')).toEqual(['a']);
    expect(ids('serial:"SN-1"')).toEqual([]);
  });

  test('supports * and ? wildcards', () => {
    expect(ids('camera:al*')).toEqual(['a']);
    expect(ids('camera:b??a')).toEqual(['b']);
    expect(ids('filename:*.png')).toHaveLength(6);
    expect(ids('camera:*')).toEqual(['a', 'b']);
  });

  test('treats regex characters in values literally', () => {
    const images = [image('x', {}, { tag: 'a.b' }), image('y', {}, { tag: 'aXb' }), image('z', {}, { tag: '(1+1)' })];
    expect(ids('tag:"a.b"', images)).toEqual(['x']);
    expect(ids('tag:"a.*"', images)).toEqual(['x']);
    expect(ids('tag:"(1+1)"', images)).toEqual(['z']);
  });

  test('resolves aliases and normalizes key spelling', () => {
    expect(ids('sn:11')).toEqual(['b']);
    expect(ids('serial_number:11')).toEqual(['b']);
    expect(ids('"Part Serial Number":11')).toEqual(['b']);
    expect(ids('file:c.png')).toEqual(['c']);
    expect(ids('CAMERA:beta')).toEqual(['b']);
  });

  test('matches booleans as true/false', () => {
    expect(ids('overlay:true')).toEqual(['f']);
    expect(ids('inspected:false')).toEqual(['f']);
  });

  test('NOT and missing keys: a term on a missing key is false', () => {
    expect(ids('camera:beta')).toEqual(['b']);
    expect(ids('NOT camera:beta')).toEqual(['a', 'c', 'd', 'e', 'f']);
    expect(ids('NOT NOT camera:beta')).toEqual(['b']);
  });

  test('reports keys that no image has', () => {
    const result = evaluateSelectionQuery('modality:optical AND colour:red OR "Colour":blue', IMAGES);
    expect(result.matchIds).toEqual([]);
    expect(result.unknownKeys).toEqual(['colour']);
    expect(evaluateSelectionQuery('serial:10', IMAGES).unknownKeys).toEqual([]);
  });

  test('reads metadata from the part record and image metadata, first value winning', () => {
    const images = [image('m', { side: 'top' }, { side: 'ignored', lens: 'wide' }, { station: 4, side: 'also ignored' })];
    expect(ids('side:top AND lens:wide AND station:4', images)).toEqual(['m']);
    expect(ids('side:ignored', images)).toEqual([]);
  });

  test('handles images without metadata, non-arrays and records keyed by id', () => {
    expect(ids('modality:optical', [{ id: 'bare', filename: 'x.png' }])).toEqual([]);
    expect(evaluateSelectionQuery('a:1', null)).toMatchObject({ ok: true, matchIds: [] });
    expect(ids('filename:x.png', [{ id: 'by-id', filename: 'x.png' }])).toEqual(['by-id']);
  });

  test('returns syntax errors without matches', () => {
    expect(evaluateSelectionQuery('(a:1', IMAGES)).toEqual({
      ok: false,
      error: expect.objectContaining({ message: expect.any(String), position: 4 }),
      matches: [],
      matchIds: [],
      unknownKeys: [],
    });
  });
});

describe('imageSelectionFields', () => {
  test('skips bookkeeping keys, blanks, objects and arrays', () => {
    const fields = imageSelectionFields(image('k', { slice_index: 0 }, {
      measurements: [{ x: 1 }],
      object_storage_key: 'secret/key',
      calibration_override: 2,
      blank: '   ',
      nested: { a: 1 },
      list: [1, 2],
      nothing: null,
      kept: 'yes',
    }));
    expect(fields.get('slice_index')).toBe(0);
    expect(fields.get('kept')).toBe('yes');
    ['measurements', 'object_storage_key', 'calibration_override', 'blank', 'nested', 'list', 'nothing', 'image_id', 'part_id']
      .forEach((key) => expect(fields.has(key)).toBe(false));
  });

  test('normalizes keys', () => {
    expect(normalizeFieldKey('  Part-Serial  Number ')).toBe('part_serial_number');
    expect(resolveFieldKey('Serial')).toBe('part_serial_number');
    expect(resolveFieldKey('modality')).toBe('modality');
  });
});

describe('selectionFieldCatalog', () => {
  test('lists keys with counts and distinct, case-folded, numerically sorted values', () => {
    const catalog = selectionFieldCatalog(IMAGES);
    const modality = catalog.find((entry) => entry.key === 'modality');
    expect(modality).toEqual({ key: 'modality', imageCount: 6, values: ['optical', 'xray'] });
    const serial = catalog.find((entry) => entry.key === 'part_serial_number');
    // Numeric-aware: "10" and "010" are equal numbers, so they keep input order.
    expect(serial.values).toEqual(['10', '010', '11', '12', '13', '14']);
    expect(catalog.map((entry) => entry.key)).toEqual([...catalog.map((entry) => entry.key)].sort());
    expect(catalog.find((entry) => entry.key === 'camera').imageCount).toBe(2);
  });

  test('caps values per key and tolerates bad input', () => {
    const many = Array.from({ length: 30 }, (_, i) => image(`i${i}`, {}, { n: i }));
    expect(selectionFieldCatalog(many, { maxValues: 5 }).find((entry) => entry.key === 'n').values).toHaveLength(5);
    expect(selectionFieldCatalog(undefined)).toEqual([]);
  });
});

describe('query building helpers', () => {
  test('quotes and escapes tokens so they round trip through the parser', () => {
    expect(quoteQueryToken('a "b" \\ c')).toBe('"a \\"b\\" \\\\ c"');
    const tricky = ['side', 'AND (x) "y" \\ z:'];
    expect(parseSelectionQuery(queryTerm(...tricky))).toMatchObject({ type: 'term', key: tricky[0], value: tricky[1] });
  });

  test('collects resolved keys from a query', () => {
    expect([...collectQueryKeys(parseSelectionQuery('(serial:1 OR side:A) NOT Camera:x'))]).toEqual(['part_serial_number', 'side', 'camera']);
    expect([...collectQueryKeys(null)]).toEqual([]);
  });
});
