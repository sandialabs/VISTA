import { buildConfiguredFilenameFields, VISTA_HIERARCHY_KEYS } from '../../../components/FilenameMetadataExtractor';

export const OPERATION_LABELS = {
  set: 'Set a value',
  remove: 'Remove a key',
  rename: 'Rename a key',
  replace: 'Find and replace a value',
  extract: 'Extract from filename',
};

let nextId = 1;
const uid = () => `op-${nextId++}`;

export function newOperation(kind) {
  const id = uid();
  if (kind === 'remove') return { id, op: 'remove', key: '' };
  if (kind === 'rename') return { id, op: 'rename', key: '', new_key: '', on_conflict: 'skip' };
  if (kind === 'replace') return { id, op: 'replace', key: '', find: '', replace: '', match: 'whole', case_sensitive: false };
  if (kind === 'extract') return { id, op: 'extract', mode: 'simple', pattern: '_', keys: [''], strip_extension: true, overwrite: true };
  return { id, op: 'set', key: '', value: '', value_type: 'text' };
}

function typedValue(operation) {
  if (operation.value_type === 'null') return null;
  if (operation.value_type === 'boolean') return operation.value === 'true';
  if (operation.value_type === 'number') return Number(operation.value);
  return String(operation.value ?? '');
}

export function operationProblems(operation, index) {
  const label = `Change ${index + 1}`;
  const blank = (value) => !String(value ?? '').trim();
  if (operation.op === 'extract') {
    if (!operation.pattern) return [`${label}: enter a delimiter or pattern.`];
    if (operation.mode === 'advanced') {
      try {
        // eslint-disable-next-line no-new
        new RegExp(operation.pattern);
      } catch (error) {
        return [`${label}: invalid regex: ${error.message}`];
      }
    }
    return operation.keys.some((key) => !blank(key)) ? [] : [`${label}: name at least one key.`];
  }
  if (blank(operation.key)) return [`${label}: choose a key.`];
  if (operation.op === 'rename' && blank(operation.new_key)) return [`${label}: enter the new key name.`];
  if (operation.op === 'replace' && !operation.find) return [`${label}: enter the value to find.`];
  if (operation.op === 'set' && operation.value_type === 'number'
    && (String(operation.value).trim() === '' || !Number.isFinite(Number(operation.value)))) {
    return [`${label}: enter a number.`];
  }
  return [];
}

// The backend shape (no UI ids or helper fields).
export function toRequestOperation(operation) {
  const { id, value_type: valueType, ...rest } = operation;
  if (operation.op === 'set') return { op: 'set', key: rest.key.trim(), value: typedValue(operation) };
  if (operation.op === 'extract') return { ...rest, keys: rest.keys.map((key) => key.trim()) };
  return { ...rest, key: rest.key.trim(), ...(rest.new_key !== undefined ? { new_key: rest.new_key.trim() } : {}) };
}

export function operationKeys(operations) {
  const keys = new Set();
  operations.forEach((operation) => {
    if (operation.op === 'extract') operation.keys.forEach((key) => key.trim() && keys.add(key.trim()));
    else {
      if (operation.key?.trim()) keys.add(operation.key.trim());
      if (operation.new_key?.trim()) keys.add(operation.new_key.trim());
    }
  });
  return keys;
}

// Keys the filename convention and part hierarchy rely on.
export function conventionKeys(projectConfiguration) {
  const keys = new Set(VISTA_HIERARCHY_KEYS);
  buildConfiguredFilenameFields(projectConfiguration?.file_naming_scheme).forEach((field) => keys.add(field.key));
  return keys;
}
