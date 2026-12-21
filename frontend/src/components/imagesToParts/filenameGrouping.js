// Pure helpers for grouping images into parts by pieces of their filenames
// or by their metadata values. No React here, so everything is unit-testable.
//
// Every method compiles to a "parser":
//   { ok, error, fields: [{ id, label }], extract(filename) -> { matched, values } }
// where `values` maps field id -> captured string. Grouping then joins the
// selected fields' values (in the user's order) into a part name.

import { stripExtension } from '../FilenameMetadataExtractor';

export const GROUPING_METHODS = [
  { id: 'simple', label: 'Simple (delimiter)' },
  { id: 'pattern', label: 'Pattern' },
  { id: 'regex', label: 'Regex' },
  { id: 'metadata', label: 'Metadata' },
];

export const PART_NAME_JOINER = '-';

// Messages shared with the upload "Filename Regex & Delimiter Decoder".
export const REGEX_NO_MATCH_MESSAGE = 'Pattern does not match filename';
export const invalidRegexMessage = (error) => `Invalid regex: ${error?.message || error}`;

export const DEFAULT_GROUPING_CONFIG = Object.freeze({
  method: 'simple', // 'simple' | 'pattern' | 'regex' | 'metadata'
  delimiter: '',
  pattern: '',
  regex: '',
  ignoreCase: false, // Regex only
  metadataIgnoreCase: true, // Metadata: merge values that differ only in case/punctuation
  // Selected fields are kept per method so switching methods doesn't lose them.
  groupBy: Object.freeze({ simple: [], pattern: [], regex: [], metadata: [] }),
});

export function filenameStem(filename = '') {
  const base = String(filename || '').split(/[\\/]/).pop() || '';
  return stripExtension(base);
}

// Identity for parts, used both to group images and to decide whether a part
// already exists. By default it ignores case and punctuation, so "SN-12",
// "sn12" and "SN12" are the same part. With { caseSensitive: true } (Metadata
// with Ignore case unchecked) only the exact value counts.
export function normalizePartKey(value = '', { caseSensitive = false } = {}) {
  const text = String(value ?? '');
  if (caseSensitive) return text.trim();
  return text.replace(/[^A-Za-z0-9]+/g, '').toLowerCase();
}

export const isCaseSensitiveGrouping = (config) => config?.method === 'metadata' && config.metadataIgnoreCase === false;

const EMPTY_PARSER = Object.freeze({
  ok: false,
  error: null,
  fields: [],
  extract: () => ({ matched: false, values: {} }),
});

// ---------------------------------------------------------------- Simple ---

export const simpleFieldId = (position) => `piece${position}`;

export function splitByDelimiter(filename, delimiter) {
  if (!delimiter) return [];
  return filenameStem(filename).split(delimiter);
}

export function compileSimple(delimiter, { sampleFilenames = [] } = {}) {
  if (!delimiter) return { ...EMPTY_PARSER };
  let maxPieces = 0;
  sampleFilenames.forEach((filename) => {
    maxPieces = Math.max(maxPieces, splitByDelimiter(filename, delimiter).length);
  });
  const fields = Array.from({ length: maxPieces }, (_, index) => ({
    id: simpleFieldId(index + 1),
    label: `Piece ${index + 1}`,
  }));
  return {
    ok: true,
    error: null,
    fields,
    extract(filename) {
      const values = {};
      splitByDelimiter(filename, delimiter).forEach((piece, index) => {
        values[simpleFieldId(index + 1)] = piece;
      });
      return { matched: true, values };
    },
  };
}

// --------------------------------------------------------------- Pattern ---

const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Splits "{model} LOT-{lot}" into [{type:'field',name:'model'}, {type:'text',text:' LOT-'}, ...].
export function parsePattern(pattern = '') {
  const tokens = [];
  const errors = [];
  let text = '';
  let index = 0;
  const source = String(pattern ?? '');
  while (index < source.length) {
    const char = source[index];
    if (char === '{') {
      const close = source.indexOf('}', index + 1);
      const nextOpen = source.indexOf('{', index + 1);
      if (close === -1 || (nextOpen !== -1 && nextOpen < close)) {
        errors.push(`Unclosed "{" at position ${index + 1}.`);
        break;
      }
      if (text) tokens.push({ type: 'text', text });
      text = '';
      const name = source.slice(index + 1, close).trim();
      if (!name) errors.push(`Empty "{}" at position ${index + 1}. Put a name inside, like {serial}.`);
      else if (name === '*') tokens.push({ type: 'skip' });
      else if (!FIELD_NAME.test(name)) errors.push(`"{${name}}" is not a valid name. Use letters, numbers and _ only, starting with a letter.`);
      else tokens.push({ type: 'field', name });
      index = close + 1;
    } else if (char === '}') {
      errors.push(`Unexpected "}" at position ${index + 1}.`);
      index += 1;
    } else {
      text += char;
      index += 1;
    }
  }
  if (text) tokens.push({ type: 'text', text });

  const seen = new Set();
  tokens.forEach((token) => {
    if (token.type !== 'field') return;
    if (seen.has(token.name.toLowerCase())) errors.push(`"{${token.name}}" is used more than once.`);
    seen.add(token.name.toLowerCase());
  });
  for (let i = 1; i < tokens.length; i += 1) {
    if (tokens[i].type !== 'text' && tokens[i - 1].type !== 'text') {
      errors.push('Two pieces are next to each other with nothing between them. Add the text that separates them.');
      break;
    }
  }
  if (errors.length === 0 && !tokens.some((token) => token.type === 'field')) {
    errors.push('Add at least one {name} for a piece of the filename.');
  }
  return { tokens, errors: Array.from(new Set(errors)) };
}

export function compilePattern(pattern = '') {
  if (!String(pattern ?? '').trim()) return { ...EMPTY_PARSER };
  const { tokens, errors } = parsePattern(pattern);
  if (errors.length > 0) return { ...EMPTY_PARSER, error: errors[0], errors };

  const fields = [];
  const groupNames = [];
  const body = tokens.map((token, index) => {
    const isLast = index === tokens.length - 1;
    if (token.type === 'text') {
      // Any run of spaces matches one or more whitespace characters.
      return token.text.split(/(\s+)/).map((part) => (/^\s+$/.test(part) ? '\\s+' : escapeRegExp(part))).join('');
    }
    const capture = isLast ? '.+' : '.+?';
    if (token.type === 'skip') return `(?:${capture})`;
    const groupName = `f${groupNames.length}`;
    groupNames.push(groupName);
    fields.push({ id: token.name, label: token.name });
    return `(?<${groupName}>${capture})`;
  }).join('');
  const regex = new RegExp(`^\\s*${body}\\s*$`, 'i');

  return {
    ok: true,
    error: null,
    fields,
    regex,
    extract(filename) {
      const match = filenameStem(filename).match(regex);
      if (!match) return { matched: false, values: {} };
      const values = {};
      fields.forEach((field, index) => { values[field.id] = match.groups[groupNames[index]].trim(); });
      return { matched: true, values };
    },
  };
}

// ----------------------------------------------------------------- Regex ---

export const regexFieldId = (groupIndex) => `group${groupIndex}`;

// Lists capture groups in order, with their names when named: [{ index, name }].
export function listCaptureGroups(source = '') {
  const groups = [];
  let inClass = false;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (char === '\\') { i += 1; continue; }
    if (inClass) { if (char === ']') inClass = false; continue; }
    if (char === '[') { inClass = true; continue; }
    if (char !== '(') continue;
    if (source[i + 1] !== '?') { groups.push({ index: groups.length + 1, name: '' }); continue; }
    const named = source.slice(i).match(/^\(\?<([A-Za-z_$][\w$]*)>/);
    if (named) groups.push({ index: groups.length + 1, name: named[1] });
  }
  return groups;
}

export function compileRegex(source = '', { ignoreCase = false } = {}) {
  if (!source) return { ...EMPTY_PARSER };
  let regex;
  try {
    regex = new RegExp(source, ignoreCase ? 'i' : '');
  } catch (error) {
    return { ...EMPTY_PARSER, error: invalidRegexMessage(error) };
  }
  // Ask the engine how many groups there are, then label them from the source.
  const groupCount = new RegExp(`${source}|`, ignoreCase ? 'i' : '').exec('').length - 1;
  const listed = listCaptureGroups(source);
  const names = listed.length === groupCount ? listed.map((group) => group.name) : [];
  const fields = groupCount === 0
    ? [{ id: regexFieldId(0), label: 'Whole match' }]
    : Array.from({ length: groupCount }, (_, index) => ({
      id: regexFieldId(index + 1),
      label: names[index] || `Group ${index + 1}`,
    }));

  return {
    ok: true,
    error: null,
    fields,
    regex,
    extract(filename) {
      const match = filenameStem(filename).match(regex);
      if (!match) return { matched: false, values: {} };
      const values = {};
      if (groupCount === 0) values[regexFieldId(0)] = match[0];
      for (let index = 1; index <= groupCount; index += 1) {
        if (match[index] !== undefined) values[regexFieldId(index)] = match[index];
      }
      return { matched: true, values };
    },
  };
}

// -------------------------------------------------------------- Metadata ---

export const metadataFieldId = (key) => `meta:${key}`;

const imageMetadataOf = (image) => (image?.metadata && typeof image.metadata === 'object' ? image.metadata : {});
const isScalar = (value) => value !== undefined && value !== null && typeof value !== 'object' && String(value).trim() !== '';

// The first image that has usable values for every key, and those values.
export function metadataSampleForKeys(images = [], keys = []) {
  if (!keys.length) return null;
  for (const image of images) {
    const metadata = imageMetadataOf(image);
    if (keys.every((key) => isScalar(metadata[key]))) {
      return { image, values: keys.map((key) => String(metadata[key])) };
    }
  }
  return null;
}

// Single-key convenience: { image, value } or null.
export function metadataSampleFor(images = [], key = '') {
  const sample = key ? metadataSampleForKeys(images, [key]) : null;
  return sample ? { image: sample.image, value: sample.values[0] } : null;
}

export function compileMetadata(images = []) {
  const keys = new Set();
  images.forEach((image) => {
    Object.keys(image?.metadata && typeof image.metadata === 'object' ? image.metadata : {}).forEach((key) => {
      if (key) keys.add(key);
    });
  });
  const fields = Array.from(keys).sort((a, b) => a.localeCompare(b)).map((key) => ({ id: metadataFieldId(key), label: key }));
  return {
    ok: true,
    error: null,
    fields,
    extractImage(image) {
      const metadata = imageMetadataOf(image);
      const values = {};
      fields.forEach((field) => {
        const value = metadata[field.label];
        if (isScalar(value)) values[field.id] = String(value);
      });
      return { matched: true, values };
    },
  };
}

// -------------------------------------------------------------- Grouping ---

export function compileGroupingConfig(config, { images = [] } = {}) {
  if (config.method === 'metadata') return compileMetadata(images);
  const filenames = images.map((image) => image?.filename || '');
  if (config.method === 'pattern') return compilePattern(config.pattern);
  if (config.method === 'regex') return compileRegex(config.regex, { ignoreCase: config.ignoreCase });
  return compileSimple(config.delimiter, { sampleFilenames: filenames });
}

export const groupByKeyFor = (config) => config.method;

// The selected field ids for the active method, limited to fields that exist.
export function activeGroupBy(config, parser) {
  const selected = config.groupBy?.[groupByKeyFor(config)] || [];
  const available = new Set(parser.fields.map((field) => field.id));
  return selected.filter((id) => available.has(id));
}

export function extractForImage(parser, image) {
  if (parser.extractImage) return parser.extractImage(image);
  return parser.extract(image?.filename || '');
}

// Part name for one image, or '' when any selected field is missing/empty.
export function partNameFor(parser, groupBy, image, { caseSensitive = false } = {}) {
  if (!parser.ok || groupBy.length === 0) return '';
  const { matched, values } = extractForImage(parser, image);
  if (!matched) return '';
  const pieces = groupBy.map((id) => String(values[id] ?? '').trim());
  if (pieces.some((piece) => !piece || !normalizePartKey(piece, { caseSensitive }))) return '';
  return pieces.join(PART_NAME_JOINER);
}

// Groups images into parts. Returns { groups: [{ partKey, partName, images }], matched, unmatched }.
export function buildGroupingPreview(images = [], parser, groupBy = [], { caseSensitive = false } = {}) {
  const groups = new Map();
  const unmatched = [];
  if (!parser?.ok || groupBy.length === 0) return { groups: [], matched: [], unmatched: [] };
  const matched = [];
  images.forEach((image) => {
    const partName = partNameFor(parser, groupBy, image, { caseSensitive });
    if (!partName) { unmatched.push(image); return; }
    matched.push(image);
    const partKey = normalizePartKey(partName, { caseSensitive });
    if (!groups.has(partKey)) groups.set(partKey, { partKey, partName, images: [] });
    groups.get(partKey).images.push(image);
  });
  return {
    groups: Array.from(groups.values()).sort((left, right) => left.partName.localeCompare(right.partName, undefined, { numeric: true })),
    matched,
    unmatched,
  };
}

// ----------------------------------------------------------- Persistence ---

export const groupingStorageKey = (projectId) => `vista.imagesToParts.grouping.${projectId}`;

const stringOr = (value, fallback) => (typeof value === 'string' ? value : fallback);
const idList = (value) => (Array.isArray(value) ? value.filter((id) => typeof id === 'string' && id).slice(0, 20) : []);

// Accepts anything (e.g. parsed localStorage) and returns a valid config.
export function sanitizeGroupingConfig(raw) {
  const base = DEFAULT_GROUPING_CONFIG;
  if (!raw || typeof raw !== 'object') return { ...base, groupBy: { ...base.groupBy } };
  const groupBy = raw.groupBy && typeof raw.groupBy === 'object' ? raw.groupBy : {};
  // Settings saved before Metadata joined the dropdown used a `source` switch.
  const method = raw.source === 'metadata'
    ? 'metadata'
    : (GROUPING_METHODS.some((entry) => entry.id === raw.method) ? raw.method : base.method);
  return {
    method,
    delimiter: stringOr(raw.delimiter, '').slice(0, 20),
    pattern: stringOr(raw.pattern, '').slice(0, 500),
    regex: stringOr(raw.regex, '').slice(0, 500),
    ignoreCase: raw.ignoreCase === true,
    metadataIgnoreCase: raw.metadataIgnoreCase !== false,
    groupBy: {
      simple: idList(groupBy.simple),
      pattern: idList(groupBy.pattern),
      regex: idList(groupBy.regex),
      metadata: idList(groupBy.metadata),
    },
  };
}

export function loadGroupingConfig(projectId, storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(groupingStorageKey(projectId));
    return sanitizeGroupingConfig(raw ? JSON.parse(raw) : null);
  } catch {
    return sanitizeGroupingConfig(null);
  }
}

export function saveGroupingConfig(projectId, config, storage = globalThis.localStorage) {
  try {
    storage?.setItem(groupingStorageKey(projectId), JSON.stringify(sanitizeGroupingConfig(config)));
  } catch {
    // Storage full or unavailable: settings just won't be remembered.
  }
}
