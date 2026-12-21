import {
  activeGroupBy,
  buildGroupingPreview,
  compileGroupingConfig,
  compileMetadata,
  compilePattern,
  compileRegex,
  compileSimple,
  DEFAULT_GROUPING_CONFIG,
  filenameStem,
  GROUPING_METHODS,
  isCaseSensitiveGrouping,
  listCaptureGroups,
  loadGroupingConfig,
  metadataFieldId,
  metadataSampleFor,
  metadataSampleForKeys,
  normalizePartKey,
  parsePattern,
  regexFieldId,
  sanitizeGroupingConfig,
  saveGroupingConfig,
  simpleFieldId,
  splitByDelimiter,
} from '../filenameGrouping';
import { DEMO_FILENAME_SETS, DEMO_UNMATCHED_FILENAMES } from '../demoFilenames';

const toImages = (filenames) => filenames.map((filename, index) => ({ id: `img-${index}`, filename }));
const countsOf = (preview) => Object.fromEntries(preview.groups.map((group) => [group.partName, group.images.length]));

describe('filename stems', () => {
  test('drops folders and the extension only', () => {
    expect(filenameStem('a/b/MC5007 LOT-06 SN 06001_V1.jpg')).toBe('MC5007 LOT-06 SN 06001_V1');
    expect(filenameStem('BRK.2041.SN77.left.png')).toBe('BRK.2041.SN77.left');
    expect(filenameStem('noext')).toBe('noext');
  });

  test('normalizePartKey ignores case and punctuation', () => {
    expect(normalizePartKey('SN-12')).toBe(normalizePartKey('sn12'));
    expect(normalizePartKey(' 06-06001 ')).toBe('0606001');
  });
});

describe('Simple (delimiter)', () => {
  test('splits on any delimiter, including spaces and multi-character ones', () => {
    expect(splitByDelimiter('Bracket A12 SN 3301 top.png', ' ')).toEqual(['Bracket', 'A12', 'SN', '3301', 'top']);
    expect(splitByDelimiter('PLATE__S0042__ANGLE__top.png', '__')).toEqual(['PLATE', 'S0042', 'ANGLE', 'top']);
    expect(splitByDelimiter('BRK.2041.SN77.left.png', '.')).toEqual(['BRK', '2041', 'SN77', 'left']);
    expect(splitByDelimiter('a+b+c.png', '+')).toEqual(['a', 'b', 'c']);
  });

  test('an empty delimiter does nothing', () => {
    const parser = compileSimple('');
    expect(parser.ok).toBe(false);
    expect(parser.fields).toEqual([]);
  });

  test('lists one field per piece position across the sample filenames', () => {
    const parser = compileSimple('_', { sampleFilenames: ['a_b.png', 'a_b_c.png'] });
    expect(parser.fields.map((field) => field.label)).toEqual(['Piece 1', 'Piece 2', 'Piece 3']);
  });

  test('images with too few pieces are unmatched', () => {
    const parser = compileSimple('_', { sampleFilenames: [] });
    const preview = buildGroupingPreview(toImages(['A_SN1_x.png', 'short.png']), parser, [simpleFieldId(2)]);
    expect(countsOf(preview)).toEqual({ SN1: 1 });
    expect(preview.unmatched.map((image) => image.filename)).toEqual(['short.png']);
  });
});

describe('Pattern', () => {
  test('parses the mixed-delimiter example', () => {
    const parser = compilePattern('{model} LOT-{lot} SN {serial}_{view}');
    expect(parser.ok).toBe(true);
    expect(parser.fields.map((field) => field.id)).toEqual(['model', 'lot', 'serial', 'view']);
    expect(parser.extract('MC5007 LOT-06 SN 06001_V1.jpg')).toEqual({
      matched: true,
      values: { model: 'MC5007', lot: '06', serial: '06001', view: 'V1' },
    });
  });

  test('spaces are flexible and fixed text ignores case; values keep their case', () => {
    const parser = compilePattern('{model} LOT-{lot} SN {serial}_{view}');
    expect(parser.extract('MC5007   lot-06  sn 06001_v1.jpg').values).toEqual({ model: 'MC5007', lot: '06', serial: '06001', view: 'v1' });
  });

  test('{*} matches without capturing', () => {
    const parser = compilePattern('{*}_{serial}_{*}');
    expect(parser.fields.map((field) => field.id)).toEqual(['serial']);
    expect(parser.extract('D1001_SN5_front.png').values).toEqual({ serial: 'SN5' });
  });

  test('regex characters in fixed text are literal', () => {
    const parser = compilePattern('{a}.(x)+{b}');
    expect(parser.extract('one.(x)+two.png').values).toEqual({ a: 'one', b: 'two' });
    expect(parser.extract('one-xx-two.png').matched).toBe(false);
  });

  test('a filename that does not fit is unmatched', () => {
    expect(compilePattern('{model} LOT-{lot}').extract('MC5007_06.png').matched).toBe(false);
  });

  test.each([
    ['{model', 'Unclosed "{"'],
    ['model}', 'Unexpected "}"'],
    ['{} x', 'Empty "{}"'],
    ['{1abc}_x', 'not a valid name'],
    ['{a}_{A}', 'used more than once'],
    ['{a}{b}', 'nothing between them'],
    ['{a}{*}', 'nothing between them'],
    ['just text', 'at least one {name}'],
  ])('reports a clear error for %p', (pattern, message) => {
    const parser = compilePattern(pattern);
    expect(parser.ok).toBe(false);
    expect(parser.error).toContain(message);
    expect(parsePattern(pattern).errors.length).toBeGreaterThan(0);
  });

  test('an empty pattern does nothing and shows no error', () => {
    expect(compilePattern('   ')).toMatchObject({ ok: false, error: null });
  });
});

describe('Regex', () => {
  test('uses the same messages as the upload decoder', () => {
    expect(compileRegex('(').error).toMatch(/^Invalid regex: /);
  });

  test('names numbered and named groups', () => {
    const parser = compileRegex('^(\\w+)-(?<serial>[A-Z0-9]+)-(?:cam)(\\d)$');
    expect(parser.fields).toEqual([
      { id: regexFieldId(1), label: 'Group 1' },
      { id: regexFieldId(2), label: 'serial' },
      { id: regexFieldId(3), label: 'Group 3' },
    ]);
    expect(parser.extract('x-AB12-cam3.png').values).toEqual({ group1: 'x', group2: 'AB12', group3: '3' });
  });

  test('ignores parentheses inside character classes and escapes when naming groups', () => {
    expect(listCaptureGroups('[(]\\((?<a>x)')).toEqual([{ index: 1, name: 'a' }]);
  });

  test('no groups falls back to the whole match', () => {
    const parser = compileRegex('SN\\d+');
    expect(parser.fields).toEqual([{ id: regexFieldId(0), label: 'Whole match' }]);
    expect(parser.extract('A_SN12_b.png').values).toEqual({ group0: 'SN12' });
  });

  test('ignore case option', () => {
    expect(compileRegex('serial(\\w+)').extract('SERIALab.png').matched).toBe(false);
    expect(compileRegex('serial(\\w+)', { ignoreCase: true }).extract('SERIALab.png').values).toEqual({ group1: 'ab' });
  });

  test('optional groups that did not take part leave the image unmatched for that field', () => {
    const parser = compileRegex('SN(\\d+)(?:-(\\w+))?');
    const preview = buildGroupingPreview(toImages(['SN1.png', 'SN2-x.png']), parser, [regexFieldId(2)]);
    expect(countsOf(preview)).toEqual({ x: 1 });
    expect(preview.unmatched).toHaveLength(1);
  });
});

describe('Metadata', () => {
  test('is the last parsing method', () => {
    expect(GROUPING_METHODS.map((method) => method.label)).toEqual(['Simple (delimiter)', 'Pattern', 'Regex', 'Metadata']);
    expect(compileGroupingConfig({ ...DEFAULT_GROUPING_CONFIG, method: 'metadata' }, { images: [{ metadata: { k: 'v' } }] }).fields)
      .toEqual([{ id: metadataFieldId('k'), label: 'k' }]);
  });

  test('metadataSampleForKeys returns the first image that has every key, with values in key order', () => {
    const images = [
      { id: '1', filename: 'a', metadata: { lot: '06' } },
      { id: '2', filename: 'b', metadata: { lot: '07', serial: 'SN-1' } },
      { id: '3', filename: 'c', metadata: { lot: '08', serial: 'SN-2' } },
    ];
    expect(metadataSampleForKeys(images, ['serial', 'lot'])).toEqual({ image: images[1], values: ['SN-1', '07'] });
    expect(metadataSampleForKeys(images, ['lot'])).toEqual({ image: images[0], values: ['06'] });
    expect(metadataSampleForKeys(images, ['lot', 'missing'])).toBeNull();
    expect(metadataSampleForKeys(images, [])).toBeNull();
  });

  test('metadataSampleFor returns the first image that has a usable value', () => {
    const images = [
      { id: '1', filename: 'a', metadata: {} },
      { id: '2', filename: 'b', metadata: { serial: '' } },
      { id: '3', filename: 'c', metadata: { serial: 'SN-1' } },
      { id: '4', filename: 'd', metadata: { serial: 'SN-2' } },
    ];
    expect(metadataSampleFor(images, 'serial')).toEqual({ image: images[2], value: 'SN-1' });
    expect(metadataSampleFor(images, 'missing')).toBeNull();
    expect(metadataSampleFor(images, '')).toBeNull();
  });

  test('ignore case on merges values that differ only in case or punctuation; off keeps them apart', () => {
    const images = [
      { id: '1', filename: 'a', metadata: { serial: 'SN06001' } },
      { id: '2', filename: 'b', metadata: { serial: 'sn06001' } },
      { id: '3', filename: 'c', metadata: { serial: 'SN-06001' } },
    ];
    const parser = compileMetadata(images);
    expect(buildGroupingPreview(images, parser, ['meta:serial']).groups).toHaveLength(1);
    const exact = buildGroupingPreview(images, parser, ['meta:serial'], { caseSensitive: true });
    expect(countsOf(exact)).toEqual({ 'SN-06001': 1, SN06001: 1, sn06001: 1 });
    expect(isCaseSensitiveGrouping({ method: 'metadata', metadataIgnoreCase: false })).toBe(true);
    expect(isCaseSensitiveGrouping({ method: 'metadata', metadataIgnoreCase: true })).toBe(false);
    expect(isCaseSensitiveGrouping({ method: 'regex', metadataIgnoreCase: false })).toBe(false);
    expect(normalizePartKey(' SN-1 ', { caseSensitive: true })).toBe('SN-1');
  });

  test('lists scalar metadata keys and groups by several of them', () => {
    const images = [
      { id: '1', filename: 'a', metadata: { lot_number: '06', serial_number: '1', extra: { nested: true } } },
      { id: '2', filename: 'b', metadata: { lot_number: '06', serial_number: '1' } },
      { id: '3', filename: 'c', metadata: { lot_number: '07' } },
    ];
    const parser = compileMetadata(images);
    expect(parser.fields.map((field) => field.label)).toEqual(['extra', 'lot_number', 'serial_number']);
    const preview = buildGroupingPreview(images, parser, ['meta:lot_number', 'meta:serial_number']);
    expect(countsOf(preview)).toEqual({ '06-1': 2 });
    expect(preview.unmatched.map((image) => image.id)).toEqual(['3']);
    expect(buildGroupingPreview(images, parser, ['meta:extra']).groups).toEqual([]);
  });
});

describe('grouping', () => {
  test('joins fields in the chosen order and merges names that differ only in case/punctuation', () => {
    const parser = compilePattern('{lot}_{serial}');
    const images = toImages(['06_A1.png', '06_a1.png', '07_B2.png']);
    expect(countsOf(buildGroupingPreview(images, parser, ['serial', 'lot']))).toEqual({ 'A1-06': 2, 'B2-07': 1 });
  });

  test('nothing is grouped without fields', () => {
    const parser = compileSimple('_');
    expect(buildGroupingPreview(toImages(['a_b.png']), parser, [])).toEqual({ groups: [], matched: [], unmatched: [] });
  });

  test('activeGroupBy drops fields the current parser no longer has', () => {
    const config = { ...DEFAULT_GROUPING_CONFIG, method: 'pattern', groupBy: { ...DEFAULT_GROUPING_CONFIG.groupBy, pattern: ['serial', 'gone'] } };
    expect(activeGroupBy(config, compilePattern('{serial}_x'))).toEqual(['serial']);
  });

  test.each(Object.entries(DEMO_FILENAME_SETS))('demo set %s groups as documented', (name, set) => {
    const images = toImages([...set.filenames, ...DEMO_UNMATCHED_FILENAMES]);
    const config = sanitizeGroupingConfig({
      method: set.method,
      delimiter: set.delimiter,
      pattern: set.pattern,
      regex: set.regex,
    });
    const parser = compileGroupingConfig(config, { images });
    expect(parser.ok).toBe(true);
    const groupBy = set.groupByPieces?.map(simpleFieldId) || set.groupByFields || set.groupByGroups.map(regexFieldId);
    const preview = buildGroupingPreview(images, parser, groupBy);
    expect(countsOf(preview)).toEqual(Object.fromEntries(Object.entries(set.expectedParts).map(([key, value]) => [String(key), value])));
    // Every demo set leaves the unrelated files unmatched (simple sets may match
    // them by position if they have enough pieces; none of the demo ones do).
    DEMO_UNMATCHED_FILENAMES.forEach((filename) => {
      expect(preview.unmatched.map((image) => image.filename)).toContain(filename);
    });
  });
});

describe('persistence', () => {
  const memoryStorage = () => {
    const values = new Map();
    return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  };

  test('round-trips settings per project', () => {
    const storage = memoryStorage();
    const config = { ...DEFAULT_GROUPING_CONFIG, method: 'regex', regex: 'SN(\\d+)', ignoreCase: true, groupBy: { ...DEFAULT_GROUPING_CONFIG.groupBy, regex: ['group1'] } };
    saveGroupingConfig('p1', config, storage);
    expect(loadGroupingConfig('p1', storage)).toMatchObject({ method: 'regex', regex: 'SN(\\d+)', ignoreCase: true, groupBy: { regex: ['group1'] } });
    expect(loadGroupingConfig('p2', storage)).toEqual(sanitizeGroupingConfig(null));
  });

  test('ignores corrupt or unexpected saved settings', () => {
    const storage = memoryStorage();
    storage.setItem('vista.imagesToParts.grouping.p1', '{not json');
    expect(loadGroupingConfig('p1', storage)).toEqual(sanitizeGroupingConfig(null));
    const cleaned = sanitizeGroupingConfig({ method: 'evil', source: 7, delimiter: 5, metadataKey: 3, metadataIgnoreCase: 'no', groupBy: { simple: [1, 'piece1', null] } });
    expect(cleaned).toMatchObject({
      method: 'simple', delimiter: '', metadataIgnoreCase: true, groupBy: { simple: ['piece1'] },
    });
    expect(cleaned).not.toHaveProperty('source');
    // The old preview-only Metadata key setting is no longer kept.
    expect(cleaned).not.toHaveProperty('metadataKey');
  });

  test('settings saved with the old Filename/Metadata switch open as the Metadata method', () => {
    expect(sanitizeGroupingConfig({ source: 'metadata', method: 'pattern', groupBy: { metadata: ['meta:lot'] } })).toMatchObject({
      method: 'metadata', groupBy: { metadata: ['meta:lot'] },
    });
    expect(sanitizeGroupingConfig({ source: 'filename', method: 'regex' }).method).toBe('regex');
    expect(sanitizeGroupingConfig({ method: 'metadata', metadataIgnoreCase: false })).toMatchObject({ method: 'metadata', metadataIgnoreCase: false });
  });

  test('storage failures are ignored', () => {
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); } };
    expect(() => saveGroupingConfig('p', DEFAULT_GROUPING_CONFIG, broken)).not.toThrow();
    expect(loadGroupingConfig('p', broken)).toEqual(sanitizeGroupingConfig(null));
  });
});
