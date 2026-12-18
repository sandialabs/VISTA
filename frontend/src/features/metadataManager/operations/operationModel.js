import { buildConfiguredFilenameFields, VISTA_HIERARCHY_KEYS } from '../../../components/FilenameMetadataExtractor';

export const OPERATION_LABELS = {
  set: 'Set a value',
  remove: 'Remove a key',
  rename: 'Rename a key',
  replace: 'Find and replace a value',
  extract: 'Extract from filename',
  extract_after_key: 'Set a key from the filename',
};

// Keys the filename convention and part hierarchy rely on.
export function conventionKeys(projectConfiguration) {
  const keys = new Set(VISTA_HIERARCHY_KEYS);
  buildConfiguredFilenameFields(projectConfiguration?.file_naming_scheme).forEach((field) => keys.add(field.key));
  return keys;
}
