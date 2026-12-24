import {
  DEFAULT_DECODER_CONFIG,
  buildFilenameDecoder,
  countUnmatched,
  duplicateKeys,
  fieldKeysFor,
} from '../filenameDecoder';

const withKeys = (method, keys) => ({ ...DEFAULT_DECODER_CONFIG, keys: { ...DEFAULT_DECODER_CONFIG.keys, [method]: keys } });

describe('buildFilenameDecoder', () => {
  test('nothing is extracted until a method is set up, and upload stays allowed', () => {
    const decoder = buildFilenameDecoder(DEFAULT_DECODER_CONFIG);
    expect(decoder).toMatchObject({ isValid: true, hasPattern: false, keys: [], error: null });
    expect(decoder.extractMetadata('a_b.png')).toBeNull();
  });

  test('Simple: typed keys map pieces; unkeyed pieces are skipped', () => {
    const config = { ...withKeys('simple', { piece1: 'lot', piece3: 'side' }), delimiter: '_' };
    const decoder = buildFilenameDecoder(config, { sampleFilenames: ['L1_SN1_front.png'] });
    expect(decoder.isValid).toBe(true);
    expect(decoder.keys).toEqual(['lot', 'side']);
    expect(decoder.extractMetadata('L1_SN1_front.png')).toEqual({ lot: 'L1', side: 'front' });
    // Missing pieces are left out rather than failing.
    expect(decoder.extractMetadata('L2.png')).toEqual({ lot: 'L2' });
  });

  test('Simple: a delimiter with no keys extracts nothing but is valid', () => {
    const decoder = buildFilenameDecoder({ ...DEFAULT_DECODER_CONFIG, delimiter: '-' });
    expect(decoder).toMatchObject({ isValid: true, hasPattern: true, keys: [] });
    expect(decoder.extractMetadata('a-b.png')).toBeNull();
  });

  test('duplicate keys block upload with a clear error', () => {
    const config = { ...withKeys('simple', { piece1: 'x', piece2: ' x ' }), delimiter: '_' };
    const decoder = buildFilenameDecoder(config, { sampleFilenames: ['a_b.png'] });
    expect(decoder.isValid).toBe(false);
    expect(decoder.error).toBe('Each key can only be used once: x');
    expect(decoder.extractMetadata('a_b.png')).toBeNull();
    expect(duplicateKeys({ a: 'k', b: 'k', c: '' })).toEqual(['k']);
  });

  test('Pattern: {names} are the keys', () => {
    const decoder = buildFilenameDecoder({ ...DEFAULT_DECODER_CONFIG, method: 'pattern', pattern: '{design_number} LOT-{lot_number} SN {serial_number}_{*}' });
    expect(decoder.keys).toEqual(['design_number', 'lot_number', 'serial_number']);
    expect(decoder.extractMetadata('MC5007 LOT-06 SN 06001_V1.jpg')).toEqual({ design_number: 'MC5007', lot_number: '06', serial_number: '06001' });
    expect(decoder.extractMetadata('other.png')).toBeNull();
  });

  test('Pattern: invalid patterns block upload', () => {
    const decoder = buildFilenameDecoder({ ...DEFAULT_DECODER_CONFIG, method: 'pattern', pattern: '{a}{b}' });
    expect(decoder.isValid).toBe(false);
    expect(decoder.error).toContain('nothing between them');
  });

  test('Regex: named groups pre-fill keys; typed keys override; cleared keys skip', () => {
    const base = { ...DEFAULT_DECODER_CONFIG, method: 'regex', regex: 'serial(?<serial_number>[A-Z0-9]+)-cam(\\d)' };
    let decoder = buildFilenameDecoder(base);
    expect(decoder.fieldKeys).toEqual({ group1: 'serial_number', group2: '' });
    expect(decoder.extractMetadata('scan-serialAB12C-cam3.png')).toEqual({ serial_number: 'AB12C' });

    decoder = buildFilenameDecoder({ ...base, keys: { ...base.keys, regex: { group2: 'camera' } } });
    expect(decoder.extractMetadata('scan-serialAB12C-cam3.png')).toEqual({ serial_number: 'AB12C', camera: '3' });

    decoder = buildFilenameDecoder({ ...base, keys: { ...base.keys, regex: { group1: '', group2: 'camera' } } });
    expect(decoder.extractMetadata('scan-serialAB12C-cam3.png')).toEqual({ camera: '3' });
  });

  test('Regex: invalid regex uses the upload decoder message; ignore case works', () => {
    expect(buildFilenameDecoder({ ...DEFAULT_DECODER_CONFIG, method: 'regex', regex: '(' }).error).toMatch(/^Invalid regex: /);
    const config = { ...withKeys('regex', { group1: 'sn' }), method: 'regex', regex: 'sn(\\d+)' };
    expect(buildFilenameDecoder(config).extractMetadata('SN12.png')).toBeNull();
    expect(buildFilenameDecoder({ ...config, ignoreCase: true }).extractMetadata('SN12.png')).toEqual({ sn: '12' });
  });

  test('Regex without groups offers the whole match as one keyable field', () => {
    const config = { ...withKeys('regex', { group0: 'serial' }), method: 'regex', regex: 'SN\\d+' };
    expect(fieldKeysFor(config, buildFilenameDecoder(config).parser)).toEqual({ group0: 'serial' });
    expect(buildFilenameDecoder(config).extractMetadata('A_SN12_b.png')).toEqual({ serial: 'SN12' });
  });

  test('countUnmatched counts Pattern/Regex non-matches only', () => {
    const pattern = buildFilenameDecoder({ ...DEFAULT_DECODER_CONFIG, method: 'pattern', pattern: 'lot-{lot}' });
    expect(countUnmatched(pattern, ['lot-1.png', 'x.png', 'y.png'])).toBe(2);
    const simple = buildFilenameDecoder({ ...DEFAULT_DECODER_CONFIG, delimiter: '_' });
    expect(countUnmatched(simple, ['a.png'])).toBe(0);
    expect(countUnmatched(buildFilenameDecoder(DEFAULT_DECODER_CONFIG), ['a.png'])).toBe(0);
  });
});

describe('VISTA default dataset filenames (documented in docs/user-guide.md)', () => {
  // Same expression as test/data/VISTA_default_dataset/regex.txt, in JS named-group syntax.
  const DATASET_REGEX = '^(?<drawing>[^_]+)_(?<lot>[^_]+)_(?<serial>[^_]+)_(?<side>[^_]+)_(?<modality>[^_]+)(?:_(?<scan>[^_]+))?$';
  const decoder = buildFilenameDecoder({ ...DEFAULT_DECODER_CONFIG, method: 'regex', regex: DATASET_REGEX });

  test('optical filenames decode without a scan key', () => {
    expect(decoder.isValid).toBe(true);
    expect(decoder.extractMetadata('0A1234_17760704_001_A_optical.jpg')).toEqual({
      drawing: '0A1234', lot: '17760704', serial: '001', side: 'A', modality: 'optical',
    });
  });

  test('acoustic filenames decode with scan', () => {
    expect(decoder.extractMetadata('0A1234_17760704_090_F_acoustic_FIE.jpg')).toEqual({
      drawing: '0A1234', lot: '17760704', serial: '090', side: 'F', modality: 'acoustic', scan: 'FIE',
    });
  });

  test('the documented regex matches the backend regex.txt', () => {
    // eslint-disable-next-line global-require
    const fs = require('fs');
    // eslint-disable-next-line global-require
    const path = require('path');
    const backend = fs.readFileSync(
      path.resolve(__dirname, '../../../../../test/data/VISTA_default_dataset/regex.txt'),
      'utf8',
    ).trim();
    expect(backend.replace(/\(\?P</g, '(?<')).toBe(DATASET_REGEX);
  });
});
