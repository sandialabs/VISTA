import { useEffect, useMemo, useState } from 'react';
import { previewAnalyzeBlock } from '../../../api/analyses';

export const PREVIEW_DEBOUNCE_MS = 350;

const EMPTY = {
  loading: false, input: null, output: null, error: '', warning: '', failedNodeId: null, failureKind: null, summary: {},
};

function requestErrorMessage(error) {
  const detail = error?.payload?.detail;
  if (typeof detail === 'string' && detail) return detail;
  return error?.message || 'Preview failed.';
}

/**
 * Preview block ``nodeId`` of ``workflow`` on ``imageId``. Requests are
 * debounced and stale ones aborted, so edits can call this on every change.
 */
export default function useBlockPreview({ projectId, workflow, nodeId, imageId, enabled = true }) {
  const requestKey = useMemo(
    () => (enabled && projectId && nodeId && imageId && workflow
      ? JSON.stringify({ workflow, nodeId, imageId })
      : ''),
    [enabled, imageId, nodeId, projectId, workflow],
  );
  const [state, setState] = useState(EMPTY);

  useEffect(() => {
    if (!requestKey) {
      setState(EMPTY);
      return undefined;
    }
    const { workflow: body, nodeId: node, imageId: image } = JSON.parse(requestKey);
    const controller = new AbortController();
    setState((previous) => ({ ...previous, loading: true }));
    const timer = window.setTimeout(() => {
      previewAnalyzeBlock(projectId, { workflow: body, nodeId: node, imageId: image }, { signal: controller.signal })
        .then((payload) => {
          if (controller.signal.aborted) return;
          setState({
            loading: false,
            input: payload?.input || null,
            output: payload?.output || null,
            error: payload?.status === 'failed' ? (payload.error || 'This block failed on this image.') : '',
            // A warning comes with "skipped" (a block left this image out) or
            // with "completed" (the block passed it on as is, for example
            // Align could not match it and passed it on unaligned).
            warning: payload?.status === 'failed'
              ? ''
              : (payload?.warning || (payload?.status === 'skipped' ? 'This image is left out.' : '')),
            failedNodeId: payload?.failed_node_id || null,
            failureKind: payload?.failure_kind || null,
            summary: payload?.summary || {},
          });
        })
        .catch((error) => {
          if (controller.signal.aborted || error?.name === 'AbortError') return;
          setState({ ...EMPTY, error: requestErrorMessage(error) });
        });
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [projectId, requestKey]);

  return state;
}

export function previewImageSrc(image) {
  return image?.data_base64 ? `data:${image.content_type || 'image/png'};base64,${image.data_base64}` : '';
}
