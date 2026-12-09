import { apiJson, encodePathSegment } from './client';

function metagroupRolesPath(metaGroupId) {
  return `/api/metagroups/${encodePathSegment(metaGroupId)}/roles`;
}

export function fetchMyRoles(options = {}) {
  return apiJson('/api/me/roles', { errorLabel: 'Failed to load your roles', ...options });
}

export function fetchMetagroupRoles(metaGroupId, options = {}) {
  return apiJson(metagroupRolesPath(metaGroupId), {
    errorLabel: 'Failed to load group roles',
    ...options,
  });
}

export function assignMetagroupRole(metaGroupId, userEmail, role, options = {}) {
  return apiJson(metagroupRolesPath(metaGroupId), {
    errorLabel: 'Failed to assign role',
    ...options,
    method: 'PUT',
    body: JSON.stringify({ user_email: userEmail, role }),
  });
}

export function removeMetagroupRole(metaGroupId, userEmail, options = {}) {
  const query = new URLSearchParams({ user_email: userEmail }).toString();
  return apiJson(`${metagroupRolesPath(metaGroupId)}?${query}`, {
    errorLabel: 'Failed to remove role',
    ...options,
    method: 'DELETE',
  });
}
