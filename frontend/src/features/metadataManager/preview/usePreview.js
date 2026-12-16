import { useCallback, useRef, useState } from 'react';
import { previewImageChanges } from '../../../api/metadataManager';

const PAGE = 100;
const EMPTY = { status: 'idle', result: null, items: [], error: '', stale: false, request: null, filters: { changed_only: true, key: null } };

/** Dry-run previews, 100 diffs per request, with filters and paging. */
export default function usePreview(projectId) {
  const [state, setState] = useState(EMPTY);
  const loading = useRef(false);

  const fetchPage = useCallback(async (request, filters, offset, previous) => {
    loading.current = true;
    setState((prev) => ({ ...prev, status: offset ? prev.status : 'loading', error: '' }));
    try {
      const result = await previewImageChanges(projectId, { ...request, ...filters, offset, limit: PAGE });
      setState((prev) => {
        if (previous && previous.token !== result.token) {
          return { ...prev, stale: true };
        }
        return {
          status: 'ready',
          result,
          items: offset ? [...prev.items, ...result.items] : result.items,
          error: '',
          stale: false,
          request,
          filters,
        };
      });
    } catch (error) {
      setState((prev) => ({ ...prev, status: offset ? prev.status : 'error', error: error.message || 'Preview failed.' }));
    } finally {
      loading.current = false;
    }
  }, [projectId]);

  const run = useCallback((request) => fetchPage(request, state.filters, 0, null), [fetchPage, state.filters]);
  const setFilters = useCallback((filters) => {
    if (!state.request) return;
    fetchPage(state.request, { ...state.filters, ...filters }, 0, null);
  }, [fetchPage, state.request, state.filters]);
  const loadMore = useCallback(() => {
    const { result, items, request, filters } = state;
    if (loading.current || !result || items.length >= result.item_total) return;
    fetchPage(request, filters, items.length, result);
  }, [fetchPage, state]);
  const reset = useCallback(() => setState(EMPTY), []);

  return { ...state, run, setFilters, loadMore, reset };
}
