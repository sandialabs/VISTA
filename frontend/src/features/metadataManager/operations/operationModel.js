import { VISTA_HIERARCHY_KEYS } from '../../../components/FilenameMetadataExtractor';

export const OPERATION_LABELS = {
  set: 'Set a value',
  remove: 'Remove a key',
  rename: 'Rename a key',
  replace: 'Find and replace a value',
  extract: 'Extract from filename',
  extract_after_key: 'Set a key from the filename',
};

// Keys the part hierarchy relies on.
export function conventionKeys() {
  return new Set(VISTA_HIERARCHY_KEYS);
}
