// Text form of a Metadata Manager selection tree, for example
//   (key:grade = A OR filename ~ "lot7") AND NOT key:status = scrap
//
// Grammar (keywords are case-insensitive):
//   expr  := and ( OR and )*
//   and   := unary ( AND unary )*
//   unary := NOT unary | "(" expr ")" | ALL | term
//   term  := filename OP_F value | key:NAME OP_M value | key:NAME (exists | missing)
//   OP_F  := "=" equals | "~" contains | "^=" starts with | "$=" ends with | "=~" regex
//   OP_M  := "=" equals | "!=" not equals | "~" contains
// Values and key names are bare words or double-quoted strings (\" and \\ escape).
// Trees use the backend shape: {type: and|or, children}, {type: not, child},
// {type: all}, {type: filename, op, value}, {type: metadata, key, op, value?}.

export const FILENAME_OPS = { '=': 'equals', '~': 'contains', '^=': 'starts_with', '$=': 'ends_with', '=~': 'regex' };
export const METADATA_OPS = { '=': 'equals', '!=': 'not_equals', '~': 'contains' };
export const VALUELESS_METADATA_OPS = ['exists', 'missing'];
const FILENAME_SYMBOL = Object.fromEntries(Object.entries(FILENAME_OPS).map(([sym, op]) => [op, sym]));
const METADATA_SYMBOL = Object.fromEntries(Object.entries(METADATA_OPS).map(([sym, op]) => [op, sym]));
const RESERVED = new Set(['and', 'or', 'not', 'all', 'exists', 'missing', 'filename']);
const BARE = /^[^\s()"=~^$!\\]+$/;
const OPERATORS = ['=~', '^=', '$=', '!=', '=', '~'];

export class SelectionSyntaxError extends Error {
  constructor(message, position) {
    super(position == null ? message : `${message} (at character ${position + 1})`);
    this.name = 'SelectionSyntaxError';
    this.position = position;
  }
}

function readQuoted(text, start) {
  let out = '';
  let i = start + 1;
  while (i < text.length) {
    const char = text[i];
    if (char === '\\' && i + 1 < text.length) {
      out += text[i + 1];
      i += 2;
    } else if (char === '"') {
      return { value: out, end: i + 1 };
    } else {
      out += char;
      i += 1;
    }
  }
  throw new SelectionSyntaxError('Unclosed quote', start);
}

function readBare(text, start) {
  let i = start;
  while (i < text.length && !/[\s()"=~^$!\\]/.test(text[i])) i += 1;
  return { value: text.slice(start, i), end: i };
}

export function tokenize(text) {
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    if (/\s/.test(char)) { i += 1; continue; }
    if (char === '(' || char === ')') { tokens.push({ kind: char, pos: i }); i += 1; continue; }
    const at = i;
    const op = OPERATORS.find((sym) => text.startsWith(sym, at));
    if (op) { tokens.push({ kind: 'op', value: op, pos: i }); i += op.length; continue; }
    if (char === '"') {
      const { value, end } = readQuoted(text, i);
      tokens.push({ kind: 'string', value, pos: i });
      i = end;
      continue;
    }
    if (text.slice(i, i + 4).toLowerCase() === 'key:') {
      const at = i + 4;
      const read = text[at] === '"' ? readQuoted(text, at) : readBare(text, at);
      if (!read.value) throw new SelectionSyntaxError('Expected a key name after key:', at);
      tokens.push({ kind: 'key', value: read.value, pos: i });
      i = read.end;
      continue;
    }
    const { value, end } = readBare(text, i);
    if (!value) throw new SelectionSyntaxError(`Unexpected character "${char}"`, i);
    tokens.push({ kind: 'word', value, pos: i });
    i = end;
  }
  return tokens;
}

function isWord(token, word) {
  return token && token.kind === 'word' && token.value.toLowerCase() === word;
}

export function parseSelection(text) {
  const tokens = tokenize(String(text || ''));
  if (tokens.length === 0) throw new SelectionSyntaxError('The selection is empty', null);
  let index = 0;
  const peek = () => tokens[index];
  const next = () => tokens[index++];
  const endPos = () => (tokens.length ? tokens[tokens.length - 1].pos + 1 : 0);

  const readValue = (what) => {
    const token = next();
    if (!token || (token.kind !== 'word' && token.kind !== 'string')) {
      throw new SelectionSyntaxError(`Expected ${what}`, token ? token.pos : endPos());
    }
    return token.value;
  };

  const chain = (type, parseChild) => {
    const children = [parseChild()];
    while (isWord(peek(), type)) {
      next();
      children.push(parseChild());
    }
    return children.length === 1 ? children[0] : { type, children };
  };

  let parseOr;
  const parseTerm = () => {
    const token = next();
    if (!token) throw new SelectionSyntaxError('Expected a term', endPos());
    if (token.kind === '(') {
      const inner = parseOr();
      const close = next();
      if (!close || close.kind !== ')') throw new SelectionSyntaxError('Expected ")"', close ? close.pos : endPos());
      return inner;
    }
    if (isWord(token, 'not')) return { type: 'not', child: parseTerm() };
    if (isWord(token, 'all')) return { type: 'all' };
    if (isWord(token, 'filename')) {
      const opToken = next();
      if (!opToken || opToken.kind !== 'op' || !FILENAME_OPS[opToken.value]) {
        throw new SelectionSyntaxError('Expected =, ~, ^=, $= or =~ after filename', opToken ? opToken.pos : endPos());
      }
      return { type: 'filename', op: FILENAME_OPS[opToken.value], value: readValue('a filename value') };
    }
    if (token.kind === 'key') {
      const opToken = next();
      if (opToken && opToken.kind === 'word' && VALUELESS_METADATA_OPS.includes(opToken.value.toLowerCase())) {
        return { type: 'metadata', key: token.value, op: opToken.value.toLowerCase() };
      }
      if (!opToken || opToken.kind !== 'op' || !METADATA_OPS[opToken.value]) {
        throw new SelectionSyntaxError('Expected =, !=, ~, exists or missing after the key', opToken ? opToken.pos : endPos());
      }
      return { type: 'metadata', key: token.value, op: METADATA_OPS[opToken.value], value: readValue('a value') };
    }
    throw new SelectionSyntaxError(`Expected a term, found "${token.value || token.kind}"`, token.pos);
  };
  const parseAnd = () => chain('and', parseTerm);
  parseOr = () => chain('or', parseAnd);

  const tree = parseOr();
  if (index < tokens.length) {
    const token = tokens[index];
    throw new SelectionSyntaxError(`Unexpected "${token.value || token.kind}"; join terms with AND or OR`, token.pos);
  }
  return tree;
}

export function quoteValue(value) {
  const text = String(value ?? '');
  if (BARE.test(text) && !RESERVED.has(text.toLowerCase()) && !text.toLowerCase().startsWith('key:')) return text;
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function serializeTerm(node) {
  if (node.type === 'all') return 'ALL';
  if (node.type === 'filename') return `filename ${FILENAME_SYMBOL[node.op]} ${quoteValue(node.value)}`;
  const key = `key:${quoteValue(node.key)}`;
  if (VALUELESS_METADATA_OPS.includes(node.op)) return `${key} ${node.op}`;
  return `${key} ${METADATA_SYMBOL[node.op]} ${quoteValue(node.value)}`;
}

function isGroup(node) {
  return node && (node.type === 'and' || node.type === 'or');
}

export function serializeSelection(node) {
  if (!node) return '';
  if (isGroup(node)) {
    return node.children
      .map((child) => (isGroup(child) ? `(${serializeSelection(child)})` : serializeSelection(child)))
      .join(` ${node.type.toUpperCase()} `);
  }
  if (node.type === 'not') {
    const inner = serializeSelection(node.child);
    return `NOT ${isGroup(node.child) ? `(${inner})` : inner}`;
  }
  return serializeTerm(node);
}

// Drop empty groups and unwrap one-child groups, so a builder tree and its
// text form describe the same structure.
export function normalizeSelection(node) {
  if (!node) return null;
  if (isGroup(node)) {
    const children = node.children.map(normalizeSelection).filter(Boolean);
    if (children.length === 0) return null;
    if (children.length === 1) return children[0];
    return { type: node.type, children };
  }
  if (node.type === 'not') {
    const child = normalizeSelection(node.child);
    return child ? { type: 'not', child } : null;
  }
  return node;
}
