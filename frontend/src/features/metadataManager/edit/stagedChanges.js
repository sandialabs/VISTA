/**
 * Staged Metadata Manager edits. Each change is one backend operation plus
 * the images it applies to (its scope), so one confirmed batch can mix
 * "this image", "selected images where grade is A" and "all selected images".
 *
 * Scopes:
 *   { kind: 'all' }                          every selected image
 *   { kind: 'value', value: 'A' }            selected images whose key is A
 *   { kind: 'image', id, filename }          one image
 */
export const VALUE_TYPES = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'boolean', label: 'True or false' },
  { value: 'null', label: 'Empty (null)' },
];

let nextId = 1;
const uid = () => `staged-${nextId++}`;

/** Convert the typed text to the stored value; throws for an invalid number. */
export function typedValue(text, type) {
  if (type === 'null') return null;
  if (type === 'boolean') return String(text).trim().toLowerCase() === 'true';
  if (type === 'number') {
    const number = Number(String(text).trim());
    if (String(text).trim() === '' || !Number.isFinite(number)) throw new Error('Enter a number.');
    return number;
  }
  return String(text ?? '');
}

/** A sensible starting type for a value shown as text. */
export function guessType(text) {
  if (text === 'true' || text === 'false') return 'boolean';
  if (text === 'null') return 'null';
  return 'text';
}

export function onlyFor(scope, key) {
  if (!scope || scope.kind === 'all') return undefined;
  if (scope.kind === 'image') return { type: 'images', ids: [scope.id] };
  return { type: 'metadata', key, op: 'equals', value: String(scope.value) };
}

function scopeText(scope, key) {
  if (!scope || scope.kind === 'all') return 'all selected images';
  if (scope.kind === 'image') return scope.filename || 'one image';
  return `selected images where ${key} is ${scope.value}`;
}

function show(value) {
  if (value === null) return 'null';
  if (typeof value === 'string') return value === '' ? '""' : value;
  return JSON.stringify(value);
}

function staged(operation, description, scope, key) {
  const only = onlyFor(scope, key);
  return {
    id: uid(),
    operation: only ? { ...operation, only } : operation,
    description: `${description} (${scopeText(scope, key)})`,
  };
}

export function setValueChange({ key, value, scope, from }) {
  const what = from === undefined ? `Set ${key} to ${show(value)}` : `Change ${key} from ${from} to ${show(value)}`;
  return staged({ op: 'set', key, value }, what, scope, key);
}

export function renameKeyChange({ key, newKey, scope }) {
  return staged({ op: 'rename', key, new_key: newKey, on_conflict: 'skip' }, `Rename ${key} to ${newKey}`, scope, key);
}

export function removeKeyChange({ key, scope }) {
  return staged({ op: 'remove', key }, `Remove ${key}`, scope, key);
}

export function replaceChange({ key, find, replace, match, caseSensitive, scope }) {
  const how = match === 'substring' ? 'text' : 'value';
  return staged(
    { op: 'replace', key, find, replace, match, case_sensitive: Boolean(caseSensitive) },
    `Replace ${how} ${show(find)} with ${show(replace)} in ${key}`,
    scope,
    key,
  );
}

export function extractAfterKeyChange({ key, scope }) {
  return staged({ op: 'extract_after_key', key, overwrite: true }, `Set ${key} from each filename`, scope, key);
}

/** The request body for preview and apply. */
export function changeRequest(selection, changes) {
  if (!selection || !changes.length) return null;
  return { selection, operations: changes.map((change) => change.operation) };
}

/** Keys the staged changes write or remove (for the filename convention warning). */
export function changedKeys(changes) {
  const keys = new Set();
  changes.forEach(({ operation }) => {
    if (operation.key) keys.add(operation.key);
    if (operation.new_key) keys.add(operation.new_key);
  });
  return keys;
}
