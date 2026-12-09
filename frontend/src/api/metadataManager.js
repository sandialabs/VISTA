import { apiJson, encodePathSegment } from './client';

function base(projectId) {
  return `/api/projects/${encodePathSegment(projectId)}/metadata-manager`;
}

function post(path, payload, options = {}) {
  return apiJson(path, {
    ...options,
    method: 'POST',
    body: JSON.stringify(payload ?? {}),
  });
}

export function fetchMetadataKeys(projectId, options = {}) {
  return apiJson(`${base(projectId)}/keys`, options);
}

export function evaluateSelection(projectId, selection, options = {}) {
  return post(`${base(projectId)}/selection`, { selection }, options);
}

export function previewImageChanges(projectId, body, options = {}) {
  return post(`${base(projectId)}/preview`, body, options);
}
