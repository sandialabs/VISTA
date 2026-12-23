// Upload filename decoder: turns the Images to Parts parsers (Simple, Pattern,
// Regex) into the `{ isValid, hasPattern, keys, extractMetadata, error }`
// shape the local-upload and S3-import handlers use.
//
// Keys:
//   Simple  - one key per piece, typed by the user (empty = skip the piece).
//   Pattern - the {names} in the pattern are the keys.
//   Regex   - one key per capture group, pre-filled from named groups
//             (?<name>…), editable; empty = skip the group.

import {
  compilePattern,
  compileRegex,
  compileSimple,
  filenameStem,
} from '../../components/imagesToParts/filenameGrouping';

export const DECODER_METHODS = [
  { id: 'simple', label: 'Simple (delimiter)' },
  { id: 'pattern', label: 'Pattern' },
  { id: 'regex', label: 'Regex' },
];

export const DEFAULT_DECODER_CONFIG = Object.freeze({
  method: 'simple',
  delimiter: '',
  pattern: '',
  regex: '',
  ignoreCase: false,
  // Keys typed per field id (Simple pieces / Regex groups). Pattern ignores this.
  keys: Object.freeze({ simple: Object.freeze({}), regex: Object.freeze({}) }),
});

const NO_DECODER = Object.freeze({
  isValid: true,
  hasPattern: false,
  keys: [],
  error: null,
  extractMetadata: () => null,
});

export function compileDecoderParser(config, sampleFilenames = []) {
  if (config.method === 'pattern') return compilePattern(config.pattern);
  if (config.method === 'regex') return compileRegex(config.regex, { ignoreCase: config.ignoreCase });
  return compileSimple(config.delimiter, { sampleFilenames });
}

// The key for each parser field. Regex group names pre-fill their key unless
// the user has typed one (an explicitly cleared box stays empty).
export function fieldKeysFor(config, parser) {
  if (config.method === 'pattern') {
    return Object.fromEntries(parser.fields.map((field) => [field.id, field.id]));
  }
  const typed = config.keys?.[config.method] || {};
  return Object.fromEntries(parser.fields.map((field) => {
    if (Object.prototype.hasOwnProperty.call(typed, field.id)) return [field.id, String(typed[field.id] ?? '').trim()];
    const named = config.method === 'regex' && !/^Group \d+$|^Whole match$/.test(field.label) ? field.label : '';
    return [field.id, named];
  }));
}

export function duplicateKeys(fieldKeys) {
  const seen = new Map();
  Object.values(fieldKeys).forEach((key) => {
    if (!key) return;
    seen.set(key, (seen.get(key) || 0) + 1);
  });
  return Array.from(seen.entries()).filter(([, count]) => count > 1).map(([key]) => key);
}

// Builds the uploader-facing decoder from the UI config.
export function buildFilenameDecoder(config, { sampleFilenames = [] } = {}) {
  const hasPattern = Boolean(
    config.method === 'pattern' ? String(config.pattern || '').trim()
      : config.method === 'regex' ? config.regex
        : config.delimiter,
  );
  if (!hasPattern) return { ...NO_DECODER, parser: compileDecoderParser(config, sampleFilenames), fieldKeys: {} };

  const parser = compileDecoderParser(config, sampleFilenames);
  if (!parser.ok) {
    return {
      ...NO_DECODER,
      isValid: false,
      hasPattern: true,
      error: parser.error || 'Invalid filename decoder',
      parser,
      fieldKeys: {},
    };
  }

  const fieldKeys = fieldKeysFor(config, parser);
  const duplicates = duplicateKeys(fieldKeys);
  const keys = Array.from(new Set(Object.values(fieldKeys).filter(Boolean)));
  const error = duplicates.length > 0
    ? `Each key can only be used once: ${duplicates.join(', ')}`
    : null;

  const extractMetadata = (filename) => {
    if (error || keys.length === 0) return null;
    const { matched, values } = parser.extract(filename || '');
    if (!matched) return null;
    const metadata = {};
    Object.entries(fieldKeys).forEach(([fieldId, key]) => {
      if (!key) return;
      const value = values[fieldId];
      if (value !== undefined && value !== '') metadata[key] = value;
    });
    return Object.keys(metadata).length > 0 ? metadata : null;
  };

  return {
    isValid: !error,
    hasPattern: true,
    keys,
    error,
    extractMetadata,
    parser,
    fieldKeys,
  };
}

// Counts files the decoder can't read (Pattern/Regex non-matches). Simple
// always "matches"; files with no value for a keyed piece are not counted.
export function countUnmatched(decoder, filenames = []) {
  if (!decoder.hasPattern || !decoder.parser?.ok) return 0;
  return filenames.filter((filename) => !decoder.parser.extract(filename).matched).length;
}

export { filenameStem };
