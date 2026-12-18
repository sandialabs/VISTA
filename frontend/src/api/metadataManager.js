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

export function fetchSelectionMetadata(projectId, selection, imageId, options = {}) {
  const payload = imageId ? { selection, image_id: imageId } : { selection };
  return post(`${base(projectId)}/selection/metadata`, payload, options);
}

export function fetchProjectMetadata(projectId, options = {}) {
  return apiJson(`${base(projectId)}/project/metadata`, options);
}

export function previewImageChanges(projectId, body, options = {}) {
  return post(`${base(projectId)}/preview`, body, options);
}

export function applyImageChanges(projectId, body, options = {}) {
  return post(`${base(projectId)}/apply`, body, options);
}

export function fetchHistory(projectId, { scope = 'image', offset = 0, limit = 50 } = {}, options = {}) {
  const query = new URLSearchParams({ scope, offset: String(offset), limit: String(limit) });
  return apiJson(`${base(projectId)}/history?${query}`, options);
}

export function fetchBatchItems(projectId, batchId, { offset = 0, limit = 200 } = {}, options = {}) {
  const query = new URLSearchParams({ offset: String(offset), limit: String(limit) });
  return apiJson(`${base(projectId)}/history/${encodePathSegment(batchId)}/items?${query}`, options);
}

export function fetchImageTimeline(projectId, imageId, options = {}) {
  return apiJson(`${base(projectId)}/images/${encodePathSegment(imageId)}/history`, options);
}

export function previewRevert(projectId, body, options = {}) {
  return post(`${base(projectId)}/revert/preview`, body, options);
}

export function applyRevert(projectId, body, options = {}) {
  return post(`${base(projectId)}/revert/apply`, body, options);
}

export function previewProjectChanges(projectId, body, options = {}) {
  return post(`${base(projectId)}/project/preview`, body, options);
}

export function applyProjectChanges(projectId, body, options = {}) {
  return post(`${base(projectId)}/project/apply`, body, options);
}
