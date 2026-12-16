// Boolean metadata query language for selecting Analyze input images.
//
//   query   := orExpr
//   orExpr  := andExpr ( OR andExpr )*
//   andExpr := unary ( ( AND | NOT | <implicit> ) unary )*   "A NOT B" means A AND NOT B
//   unary   := NOT unary | primary
//   primary := "(" orExpr ")" | term
//   term    := key ":" value
//
// Keys and values are bare words (no spaces, quotes, parentheses or colons)
// or quoted strings ("..." or '...', with backslash escapes). Operators are
// case-insensitive: AND / &&, OR / ||, NOT / !. Precedence: NOT > AND > OR.
// Values match case-insensitively; numbers compare numerically ("10" = 10.0);
// "*" and "?" are wildcards. Example:
//
//   ("modality":"optical" AND "side":"C") NOT "serial":10

import { imageIdFor } from './workflowSerialization';

export const SELECTION_QUERY_MAX_LENGTH = 4000;
const MAX_NESTING_DEPTH = 64;

export class SelectionQuerySyntaxError extends Error {
  constructor(message, position) {
    super(message);
    this.name = 'SelectionQuerySyntaxError';
    this.position = position;
  }
}

const OPERATOR_WORDS = { AND: 'AND', OR: 'OR', NOT: 'NOT' };
const SYMBOL_OPERATORS = [['&&', 'AND'], ['||', 'OR'], ['&', 'AND'], ['|', 'OR'], ['!', 'NOT']];
const BARE_WORD = /[^\s():"'&|!]/;

function matchSymbolOperator(text, index) {
  return SYMBOL_OPERATORS.find(([chars]) => text.startsWith(chars, index));
}

function tokenize(text) {
  const tokens = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === '(' || char === ')') {
      tokens.push({ type: char, position: index });
      index += 1;
      continue;
    }
    if (char === ':') {
      tokens.push({ type: ':', position: index });
      index += 1;
      continue;
    }
    const symbol = matchSymbolOperator(text, index);
    if (symbol) {
      tokens.push({ type: 'op', value: symbol[1], position: index });
      index += symbol[0].length;
      continue;
    }
    if (char === '"' || char === "'") {
      const start = index;
      let value = '';
      index += 1;
      let closed = false;
      while (index < text.length) {
        const current = text[index];
        if (current === '\\' && index + 1 < text.length) {
          value += text[index + 1];
          index += 2;
          continue;
        }
        if (current === char) {
          closed = true;
          index += 1;
          break;
        }
        value += current;
        index += 1;
      }
      if (!closed) throw new SelectionQuerySyntaxError(`Missing closing ${char} quote.`, start);
      tokens.push({ type: 'word', value, quoted: true, position: start });
      continue;
    }
    const start = index;
    while (index < text.length && BARE_WORD.test(text[index])) index += 1;
    const word = text.slice(start, index);
    const upper = word.toUpperCase();
    if (OPERATOR_WORDS[upper]) {
      tokens.push({ type: 'op', value: OPERATOR_WORDS[upper], position: start });
    } else {
      tokens.push({ type: 'word', value: word, quoted: false, position: start });
    }
  }
  return tokens;
}

function describe(token) {
  if (!token) return 'end of query';
  if (token.type === 'op') return token.value;
  if (token.type === 'word') return `"${token.value}"`;
  return `"${token.type}"`;
}

function parseTokens(tokens, textLength) {
  let cursor = 0;
  const peek = () => tokens[cursor];
  const take = () => tokens[cursor++];
  const positionOf = (token) => (token ? token.position : textLength);

  function parseOr(depth) {
    const operands = [parseAnd(depth)];
    while (peek()?.type === 'op' && peek().value === 'OR') {
      take();
      operands.push(parseAnd(depth));
    }
    return operands.length === 1 ? operands[0] : { type: 'or', operands };
  }

  function startsOperand(token) {
    return token && (token.type === 'word' || token.type === '(' || (token.type === 'op' && token.value === 'NOT'));
  }

  function parseAnd(depth) {
    const operands = [parseUnary(depth)];
    for (;;) {
      const token = peek();
      if (token?.type === 'op' && token.value === 'AND') {
        take();
        operands.push(parseUnary(depth));
      } else if (token?.type === 'op' && token.value === 'NOT') {
        // Binary NOT: "A NOT B" is A AND NOT B.
        take();
        operands.push({ type: 'not', operand: parseUnary(depth) });
      } else if (startsOperand(token)) {
        // Implicit AND between adjacent terms.
        operands.push(parseUnary(depth));
      } else {
        break;
      }
    }
    return operands.length === 1 ? operands[0] : { type: 'and', operands };
  }

  function parseUnary(depth) {
    if (depth > MAX_NESTING_DEPTH) {
      throw new SelectionQuerySyntaxError('Query is nested too deeply.', positionOf(peek()));
    }
    const token = peek();
    if (token?.type === 'op' && token.value === 'NOT') {
      take();
      return { type: 'not', operand: parseUnary(depth + 1) };
    }
    return parsePrimary(depth);
  }

  function parsePrimary(depth) {
    const token = peek();
    if (!token) {
      throw new SelectionQuerySyntaxError('Expected a key:value term or "(".', textLength);
    }
    if (token.type === '(') {
      take();
      if (peek()?.type === ')') {
        throw new SelectionQuerySyntaxError('Empty parentheses.', positionOf(peek()));
      }
      const inner = parseOr(depth + 1);
      if (peek()?.type !== ')') {
        throw new SelectionQuerySyntaxError(`Expected ")" to close the "(" at ${token.position + 1}, found ${describe(peek())}.`, positionOf(peek()));
      }
      take();
      return inner;
    }
    if (token.type === 'word') {
      take();
      if (peek()?.type !== ':') {
        throw new SelectionQuerySyntaxError(
          `Expected ":" after ${describe(token)}. Terms look like key:value${token.quoted ? '' : '; quote words such as AND/OR/NOT to use them as values'}.`,
          positionOf(peek()),
        );
      }
      take();
      const valueToken = peek();
      if (valueToken?.type !== 'word') {
        throw new SelectionQuerySyntaxError(`Expected a value after "${token.value}:", found ${describe(valueToken)}.`, positionOf(valueToken));
      }
      take();
      if (!token.value.trim()) {
        throw new SelectionQuerySyntaxError('Keys cannot be empty.', token.position);
      }
      return { type: 'term', key: token.value, value: valueToken.value, position: token.position };
    }
    throw new SelectionQuerySyntaxError(`Unexpected ${describe(token)}.`, token.position);
  }

  const ast = parseOr(0);
  if (cursor < tokens.length) {
    const token = peek();
    const message = token.type === ')'
      ? 'Unmatched ")".'
      : `Unexpected ${describe(token)}. Join terms with AND, OR or NOT.`;
    throw new SelectionQuerySyntaxError(message, token.position);
  }
  return ast;
}

/**
 * Parse `text` into an AST. Returns null for a blank query (meaning: select
 * every image). Throws SelectionQuerySyntaxError with a 0-based position.
 */
export function parseSelectionQuery(text) {
  const source = String(text ?? '');
  if (source.length > SELECTION_QUERY_MAX_LENGTH) {
    throw new SelectionQuerySyntaxError(`Queries can be at most ${SELECTION_QUERY_MAX_LENGTH} characters.`, SELECTION_QUERY_MAX_LENGTH);
  }
  const tokens = tokenize(source);
  if (tokens.length === 0) return null;
  return parseTokens(tokens, source.length);
}

// ---------------------------------------------------------------------------
// Image metadata fields
// ---------------------------------------------------------------------------

export function normalizeFieldKey(key) {
  return String(key ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
}

// Query keys that refer to the same image field.
const FIELD_ALIASES = {
  serial: 'part_serial_number',
  serial_number: 'part_serial_number',
  sn: 'part_serial_number',
  part: 'part_serial_number',
  part_serial: 'part_serial_number',
  part_name: 'part_display_name',
  display_name: 'part_display_name',
  file: 'filename',
  file_name: 'filename',
  axis: 'slice_axis',
  slice: 'slice_index',
};

const TOP_LEVEL_FIELDS = [
  'filename', 'part_serial_number', 'part_display_name', 'modality', 'side',
  'overlay', 'slice_axis', 'slice_index', 'content_type',
];

// Keys that are bookkeeping, not something users select images by.
const HIDDEN_FIELD_KEYS = new Set([
  'image_id', 'id', 'part_id', 'image_ref', 'object_storage_key', 'measurements',
  'calibration_override', 'size_bytes',
]);

function isScalar(value) {
  return value !== null && value !== undefined && ['string', 'number', 'boolean'].includes(typeof value);
}

/** Flat map of normalized key -> scalar value for one Analyze image record. */
export function imageSelectionFields(image) {
  const fields = new Map();
  const add = (key, value) => {
    const normalized = normalizeFieldKey(key);
    if (!normalized || HIDDEN_FIELD_KEYS.has(normalized) || fields.has(normalized) || !isScalar(value)) return;
    if (typeof value === 'string' && !value.trim()) return;
    fields.set(normalized, value);
  };
  TOP_LEVEL_FIELDS.forEach((key) => add(key, image?.[key]));
  [image?.metadata, image?.image_metadata].forEach((source) => {
    if (!source || typeof source !== 'object' || Array.isArray(source)) return;
    Object.entries(source).forEach(([key, value]) => add(key, value));
  });
  return fields;
}

export function resolveFieldKey(key) {
  const normalized = normalizeFieldKey(key);
  return FIELD_ALIASES[normalized] || normalized;
}

function formatFieldValue(value) {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return String(value).trim();
}

const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i;

function globToRegExp(pattern) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'is');
}

function compileMatcher(rawValue) {
  const expected = String(rawValue).trim();
  if (/[*?]/.test(expected)) {
    const regex = globToRegExp(expected);
    return (actual) => regex.test(actual);
  }
  const lowered = expected.toLowerCase();
  const expectedNumber = NUMBER.test(expected) ? Number(expected) : null;
  return (actual) => {
    if (actual.toLowerCase() === lowered) return true;
    return expectedNumber !== null && NUMBER.test(actual) && Number(actual) === expectedNumber;
  };
}

function compileNode(node) {
  switch (node.type) {
    case 'term': {
      const key = resolveFieldKey(node.key);
      const matches = compileMatcher(node.value);
      return (fields) => fields.has(key) && matches(formatFieldValue(fields.get(key)));
    }
    case 'not': {
      const operand = compileNode(node.operand);
      return (fields) => !operand(fields);
    }
    case 'and': {
      const operands = node.operands.map(compileNode);
      return (fields) => operands.every((operand) => operand(fields));
    }
    case 'or': {
      const operands = node.operands.map(compileNode);
      return (fields) => operands.some((operand) => operand(fields));
    }
    default:
      throw new Error(`Unknown query node ${node.type}`);
  }
}

export function collectQueryKeys(ast, keys = new Set()) {
  if (!ast) return keys;
  if (ast.type === 'term') keys.add(resolveFieldKey(ast.key));
  if (ast.type === 'not') collectQueryKeys(ast.operand, keys);
  if (ast.type === 'and' || ast.type === 'or') ast.operands.forEach((operand) => collectQueryKeys(operand, keys));
  return keys;
}

/**
 * Evaluate `query` against Analyze image records.
 *
 * Returns { ok, error, matches, matchIds, unknownKeys }. A blank query
 * matches every image. On a syntax error `ok` is false and `error` holds
 * { message, position }.
 */
export function evaluateSelectionQuery(query, images) {
  const list = Array.isArray(images) ? images : [];
  let ast;
  try {
    ast = parseSelectionQuery(query);
  } catch (error) {
    if (error instanceof SelectionQuerySyntaxError) {
      return { ok: false, error: { message: error.message, position: error.position }, matches: [], matchIds: [], unknownKeys: [] };
    }
    throw error;
  }
  if (!ast) {
    return { ok: true, error: null, empty: true, matches: list, matchIds: list.map(imageIdFor).filter(Boolean).map(String), unknownKeys: [] };
  }
  const predicate = compileNode(ast);
  const knownKeys = new Set();
  const matches = list.filter((image) => {
    const fields = imageSelectionFields(image);
    fields.forEach((_, key) => knownKeys.add(key));
    return predicate(fields);
  });
  const unknownKeys = [...collectQueryKeys(ast)].filter((key) => !knownKeys.has(key));
  return {
    ok: true,
    error: null,
    empty: false,
    matches,
    matchIds: matches.map(imageIdFor).filter(Boolean).map(String),
    unknownKeys,
  };
}

/**
 * Keys present on the images with their distinct values (sorted, numeric
 * aware) for the query helper. Values per key are capped at `maxValues`.
 */
export function selectionFieldCatalog(images, { maxValues = 200 } = {}) {
  const catalog = new Map();
  (Array.isArray(images) ? images : []).forEach((image) => {
    imageSelectionFields(image).forEach((value, key) => {
      const entry = catalog.get(key) || { key, imageCount: 0, values: new Map() };
      entry.imageCount += 1;
      const text = formatFieldValue(value);
      const folded = text.toLowerCase();
      if (!entry.values.has(folded) && entry.values.size < maxValues) entry.values.set(folded, text);
      catalog.set(key, entry);
    });
  });
  const compare = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  return [...catalog.values()]
    .map((entry) => ({ key: entry.key, imageCount: entry.imageCount, values: [...entry.values.values()].sort(compare) }))
    .sort((a, b) => compare(a.key, b.key));
}

/** Quote a key or value for insertion into a query. */
export function quoteQueryToken(text) {
  const value = String(text ?? '');
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function queryTerm(key, value) {
  return `${quoteQueryToken(key)}:${quoteQueryToken(value)}`;
}
