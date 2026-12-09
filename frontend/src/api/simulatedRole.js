// The role an Administrator is previewing the app as. Every API request then
// carries X-Simulate-Role; the backend honors it only for Administrators.
// Kept for the browser tab (sessionStorage) so a reload keeps the preview.

export const SIMULATE_ROLE_HEADER = 'X-Simulate-Role';
const STORAGE_KEY = 'vista.simulatedRole';

function readStored() {
  try {
    return window.sessionStorage.getItem(STORAGE_KEY) || null;
  } catch (_) {
    return null;
  }
}

let simulatedRole = typeof window === 'undefined' ? null : readStored();

export function getSimulatedRole() {
  return simulatedRole;
}

export function setSimulatedRole(role) {
  simulatedRole = role || null;
  try {
    if (simulatedRole) window.sessionStorage.setItem(STORAGE_KEY, simulatedRole);
    else window.sessionStorage.removeItem(STORAGE_KEY);
  } catch (_) {
    // Storage may be unavailable; the in-memory value still applies.
  }
}

// Return `headers` (a plain object) with the simulation header added when a
// role is being simulated and the caller did not set one.
export function withSimulatedRoleHeader(headers) {
  if (!simulatedRole) return headers;
  const hasHeader = Object.keys(headers).some(
    (key) => key.toLowerCase() === SIMULATE_ROLE_HEADER.toLowerCase(),
  );
  return hasHeader ? headers : { ...headers, [SIMULATE_ROLE_HEADER]: simulatedRole };
}
