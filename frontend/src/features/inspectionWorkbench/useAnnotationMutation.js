import { useRef } from 'react';

import { savePartAnnotation } from '../../api/parts';
import { ALL_PARTS_ID } from './useInspectionPartSelection';

/**
 * Owns the stale-response scope for part-scoped inspection mutations and the
 * shared create/update annotation flow.
 *
 * The scope is `${projectId}:${activeSelectionId}` plus a generation counter
 * that advances whenever the scope changes, so a response that resolves after
 * the user switches parts or tabs (or leaves and returns) is dropped instead of
 * being merged into the new view.
 *
 * `scopeRef` is shared with the segmentation persistence queue, which checks the
 * scope string directly.
 */
export default function useAnnotationMutation({
  projectId,
  activeSelectionId,
  readOnly,
  setError,
  scopeRef,
  resolveAnnotationPart,
  recordAnnotationPart,
}) {
  const viewRef = useRef({ scope: '', generation: 0 });
  const activeScope = `${projectId}:${activeSelectionId || ''}`;
  scopeRef.current = activeScope;
  if (viewRef.current.scope !== activeScope) {
    viewRef.current = { scope: activeScope, generation: viewRef.current.generation + 1 };
  }
  const activeGeneration = viewRef.current.generation;
  const isStillActive = (scope, generation) => (
    scopeRef.current === scope && viewRef.current.generation === generation
  );

  /**
   * Runs `request(partId)` against `resolveAnnotationPart(partHints)` (the
   * selected part on View Parts, the owning part on View All Images). Returns
   * the response, or `null` when read-only, when no real part resolves, or when
   * the request fails. `onSuccess(response, partId)` runs, and errors are
   * reported through `setError`, only while the view that sent the request is
   * still active.
   */
  const runPartMutation = async ({ partHints = {}, request, errorLabel, onSuccess }) => {
    if (readOnly) return null;
    const part = resolveAnnotationPart(partHints);
    if (!part?.id || String(part.id) === ALL_PARTS_ID) return null;
    const partId = String(part.id);
    const scope = activeScope;
    const generation = activeGeneration;
    try {
      const response = await request(partId);
      if (onSuccess && isStillActive(scope, generation)) onSuccess(response, partId);
      return response;
    } catch (err) {
      if (isStillActive(scope, generation)) setError(err.message || errorLabel);
      return null;
    }
  };

  /**
   * Create (no annotationId) or update (annotationId) an annotation on the part
   * named by `partHints`, and record which part the saved annotation belongs to.
   */
  const mutateAnnotation = ({ payload, annotationId = '', partHints = {}, errorLabel, onSuccess }) => runPartMutation({
    partHints,
    errorLabel,
    request: (partId) => savePartAnnotation(projectId, partId, payload, annotationId, { readOnly, errorLabel }),
    onSuccess: (saved, partId) => {
      recordAnnotationPart(saved?.id, partId);
      if (onSuccess) onSuccess(saved, partId);
    },
  });

  return { mutateAnnotation, runPartMutation };
}
