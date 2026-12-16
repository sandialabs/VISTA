// Project metadata changes: key edits plus reciprocal parent / child links.

export const PARENT_KEY = 'parent_projects';
export const CHILD_KEY = 'child_projects';
export const LINK_KEYS = new Set([PARENT_KEY, CHILD_KEY]);

export const PROJECT_OPERATION_LABELS = {
  set: 'Set a value',
  remove: 'Remove a key',
  rename: 'Rename a key',
  link: 'Link a parent or child project',
  unlink: 'Unlink a project',
};

let nextId = 1;
const uid = () => `pop-${nextId++}`;

export function newProjectOperation(kind) {
  const id = uid();
  if (kind === 'remove') return { id, op: 'remove', key: '' };
  if (kind === 'rename') return { id, op: 'rename', key: '', new_key: '', on_conflict: 'skip' };
  if (kind === 'link') return { id, op: 'link', relation: '', project_id: '' };
  if (kind === 'unlink') return { id, op: 'unlink', relation: '', project_id: '' };
  return { id, op: 'set', key: '', value: '', value_type: 'text' };
}

// Project IDs listed under a link key of a project's metadata.
export function linkedIds(metadata, key) {
  const value = metadata?.[key];
  return Array.isArray(value) ? value.map(String) : [];
}

function parseJson(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

function typedValue(operation) {
  if (operation.value_type === 'null') return null;
  if (operation.value_type === 'boolean') return operation.value === 'true';
  if (operation.value_type === 'number') return Number(operation.value);
  if (operation.value_type === 'json') return parseJson(operation.value).value;
  return String(operation.value ?? '');
}

export function projectOperationProblems(operation, index) {
  const label = `Change ${index + 1}`;
  const blank = (value) => !String(value ?? '').trim();
  if (operation.op === 'link' || operation.op === 'unlink') {
    if (!operation.relation) return [`${label}: choose Parent or Child.`];
    if (!operation.project_id) return [`${label}: choose a project.`];
    return [];
  }
  if (blank(operation.key)) return [`${label}: choose a key.`];
  const reserved = [operation.key, operation.new_key].map((key) => String(key ?? '').trim()).find((key) => LINK_KEYS.has(key));
  if (reserved) return [`${label}: ${reserved} is changed through Link and Unlink.`];
  if (operation.op === 'rename' && blank(operation.new_key)) return [`${label}: enter the new key name.`];
  if (operation.op === 'set' && operation.value_type === 'number'
    && (String(operation.value).trim() === '' || !Number.isFinite(Number(operation.value)))) {
    return [`${label}: enter a number.`];
  }
  if (operation.op === 'set' && operation.value_type === 'json') {
    const parsed = parseJson(operation.value);
    if (!parsed.ok) return [`${label}: invalid JSON: ${parsed.error}`];
  }
  return [];
}

// Two link changes may not name the same project.
export function duplicateLinkProblems(operations) {
  const seen = new Set();
  for (const operation of operations) {
    if ((operation.op === 'link' || operation.op === 'unlink') && operation.project_id) {
      if (seen.has(operation.project_id)) return ['Each project can appear in one link change only.'];
      seen.add(operation.project_id);
    }
  }
  return [];
}

export function toProjectRequestOperation(operation) {
  if (operation.op === 'set') return { op: 'set', key: operation.key.trim(), value: typedValue(operation) };
  if (operation.op === 'remove') return { op: 'remove', key: operation.key.trim() };
  if (operation.op === 'rename') {
    return { op: 'rename', key: operation.key.trim(), new_key: operation.new_key.trim(), on_conflict: operation.on_conflict };
  }
  return { op: operation.op, relation: operation.relation, project_id: operation.project_id };
}
