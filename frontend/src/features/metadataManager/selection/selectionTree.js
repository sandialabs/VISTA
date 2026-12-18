// Immutable helpers for selection trees addressed by index paths. A path is
// an array of steps: a number picks a group child, 'child' enters a NOT node.

export const FILENAME_OP_LABELS = {
  contains: 'contains',
  equals: 'equals',
  starts_with: 'starts with',
  ends_with: 'ends with',
  regex: 'matches regex',
};

export const METADATA_OP_LABELS = {
  equals: 'equals',
  not_equals: 'does not equal',
  contains: 'contains',
  exists: 'exists',
  missing: 'is missing',
};

export const ALL_IMAGES = { type: 'all' };

export function newTerm(kind = 'metadata') {
  return kind === 'filename'
    ? { type: 'filename', op: 'contains', value: '' }
    : { type: 'metadata', key: '', op: 'equals', value: '' };
}

export function isGroup(node) {
  return Boolean(node) && (node.type === 'and' || node.type === 'or');
}

export function isTerm(node) {
  return Boolean(node) && (node.type === 'filename' || node.type === 'metadata' || node.type === 'all');
}

export function getAt(node, path) {
  return path.reduce((current, step) => (step === 'child' ? current?.child : current?.children?.[step]), node);
}

export function updateAt(node, path, fn) {
  if (path.length === 0) return fn(node);
  const [step, ...rest] = path;
  if (step === 'child') return { ...node, child: updateAt(node.child, rest, fn) };
  const children = node.children.slice();
  children[step] = updateAt(children[step], rest, fn);
  return { ...node, children };
}

// Remove the node at `path`. Removing the last child of a group removes the
// group; removing the root yields null.
export function removeAt(node, path) {
  if (path.length === 0) return null;
  const parentPath = path.slice(0, -1);
  const step = path[path.length - 1];
  const parent = getAt(node, parentPath);
  if (step === 'child' || parent.children.length === 1) return removeAt(node, parentPath);
  return updateAt(node, parentPath, (group) => ({
    ...group,
    children: group.children.filter((_, index) => index !== step),
  }));
}

export function appendChild(node, path, child) {
  return updateAt(node, path, (group) => ({ ...group, children: [...group.children, child] }));
}

// Wrap the node at `path` in NOT, or unwrap it when it already is one.
export function toggleNot(node, path) {
  return updateAt(node, path, (target) => (target.type === 'not' ? target.child : { type: 'not', child: target }));
}

// Builder trees always have a group at the root so terms can be added.
export function asBuilderRoot(tree) {
  if (!tree || tree.type === 'all') return { type: 'and', children: [newTerm()] };
  return isGroup(tree) ? tree : { type: 'and', children: [tree] };
}

export function isSimpleSelection(tree) {
  return !tree || isTerm(tree);
}

function checkRegex(pattern) {
  try {
    // eslint-disable-next-line no-new
    new RegExp(pattern);
    return null;
  } catch (error) {
    return `Invalid regex "${pattern}": ${error.message}`;
  }
}

// Problems that stop a selection from being evaluated, in tree order.
export function selectionProblems(node) {
  if (!node) return ['Add at least one term.'];
  if (isGroup(node)) return node.children.flatMap(selectionProblems);
  if (node.type === 'not') return selectionProblems(node.child);
  if (node.type === 'filename') {
    if (!node.value) return ['Enter a filename value.'];
    return node.op === 'regex' ? [checkRegex(node.value)].filter(Boolean) : [];
  }
  if (node.type === 'metadata') {
    if (!String(node.key || '').trim()) return ['Choose a metadata key.'];
    if (node.op !== 'exists' && node.op !== 'missing' && node.value == null) return ['Enter a value.'];
  }
  return [];
}

// Backend shape: valueless ops carry no value, keys are trimmed.
export function toRequestSelection(node) {
  if (!node) return null;
  if (isGroup(node)) return { type: node.type, children: node.children.map(toRequestSelection) };
  if (node.type === 'not') return { type: 'not', child: toRequestSelection(node.child) };
  if (node.type === 'metadata') {
    const term = { type: 'metadata', key: String(node.key).trim(), op: node.op };
    if (node.op !== 'exists' && node.op !== 'missing') term.value = String(node.value ?? '');
    return term;
  }
  return node;
}
