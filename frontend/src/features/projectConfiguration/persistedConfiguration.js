import { RETIRED_CONFIGURATION_KEYS } from './configurationSchema';

// Builds the payload sent to the server. Retired sections are never sent, even
// if a caller merged them back into the editor state from an older payload.
export function toPersistedConfiguration(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    return config;
  }
  const persisted = { ...config };
  RETIRED_CONFIGURATION_KEYS.forEach((key) => {
    delete persisted[key];
  });
  return persisted;
}
