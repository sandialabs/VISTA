import { useEffect, useState } from 'react';
import { fetchSelectionMetadata } from '../../../api/metadataManager';

const DEBOUNCE_MS = 350;

/**
 * Current metadata of the selected images (or of one of them), debounced and
 * cancelling stale requests. `selection` is the request form of the tree.
 */
export default function useSelectionMetadata(projectId, selection, imageId, refreshKey) {
  const key = selection ? JSON.stringify({ selection, imageId: imageId || null }) : '';
  const [state, setState] = useState({ loading: false, result: null, error: '' });

  useEffect(() => {
    if (!key || !projectId) {
      setState({ loading: false, result: null, error: '' });
      return undefined;
    }
    const controller = new AbortController();
    setState((prev) => ({ ...prev, loading: true, error: '' }));
    const timer = setTimeout(() => {
      const body = JSON.parse(key);
      fetchSelectionMetadata(projectId, body.selection, body.imageId, { signal: controller.signal })
        .then((result) => setState({ loading: false, result, error: '' }))
        .catch((error) => {
          if (controller.signal.aborted) return;
          setState({ loading: false, result: null, error: error.message || 'Could not load the current metadata.' });
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [projectId, key, refreshKey]);

  return state;
}
