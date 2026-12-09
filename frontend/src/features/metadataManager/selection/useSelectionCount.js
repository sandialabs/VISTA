import { useEffect, useMemo, useState } from 'react';
import { evaluateSelection } from '../../../api/metadataManager';
import { normalizeSelection } from './selectionGrammar';
import { selectionProblems, toRequestSelection } from './selectionTree';

const DEBOUNCE_MS = 350;

/** Count the images a selection matches, debounced, cancelling stale requests. */
export default function useSelectionCount(projectId, tree) {
  const request = useMemo(() => {
    const normalized = normalizeSelection(tree);
    const problems = selectionProblems(normalized);
    return problems.length ? { problems } : { selection: toRequestSelection(normalized), problems: [] };
  }, [tree]);
  const key = request.selection ? JSON.stringify(request.selection) : '';
  const [state, setState] = useState({ loading: false, result: null, error: '' });

  useEffect(() => {
    if (!key || !projectId) {
      setState({ loading: false, result: null, error: '' });
      return undefined;
    }
    const controller = new AbortController();
    setState((prev) => ({ ...prev, loading: true, error: '' }));
    const timer = setTimeout(() => {
      evaluateSelection(projectId, JSON.parse(key), { signal: controller.signal })
        .then((result) => setState({ loading: false, result, error: '' }))
        .catch((error) => {
          if (controller.signal.aborted) return;
          setState({ loading: false, result: null, error: error.message || 'Could not evaluate the selection.' });
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [projectId, key]);

  return { ...state, problems: request.problems, selection: request.selection || null };
}
