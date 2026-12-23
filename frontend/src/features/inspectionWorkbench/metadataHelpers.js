function isPlainMetadataObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function formatMetadataPath(parentPath, key) {
  if (typeof key === 'number') return `${parentPath}[${key}]`;
  return parentPath ? `${parentPath}.${key}` : String(key);
}

export function collectMetadataLeafEntries(value, path = 'metadata') {
  if (Array.isArray(value)) {
    if (!value.length) return [{ path, value }];
    return value.flatMap((entry, index) => collectMetadataLeafEntries(entry, formatMetadataPath(path, index)));
  }
  if (isPlainMetadataObject(value)) {
    const entries = Object.entries(value);
    if (!entries.length) return [{ path, value }];
    return entries.flatMap(([key, entryValue]) => collectMetadataLeafEntries(entryValue, formatMetadataPath(path, key)));
  }
  return [{ path, value }];
}

export function formatMetadataValue(value) {
  if (value === null) return 'null';
  if (value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value, null, 2);
  } catch (err) {
    return String(value);
  }
}
