export function buildInspectionShareParams(state = {}) {
  const params = new URLSearchParams();
  if (state.selectedBatchId) params.set('batch', String(state.selectedBatchId));
  if (state.selectedPartId) params.set('part', String(state.selectedPartId));
  if (state.selectedImageRef) params.set('image', String(state.selectedImageRef));
  if (state.reviewFilter && state.reviewFilter !== 'all') params.set('review', String(state.reviewFilter));
  return params;
}
