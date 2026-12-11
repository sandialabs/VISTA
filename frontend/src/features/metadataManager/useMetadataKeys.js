import { useCallback, useEffect, useState } from 'react';
import { fetchMetadataKeys } from '../../api/metadataManager';

/** The project's metadata keys with image counts and common values. */
export default function useMetadataKeys(projectId) {
  const [state, setState] = useState({ loading: true, data: null, error: '' });
  const reload = useCallback(async () => {
    setState((prev) => ({ ...prev, loading: true, error: '' }));
    try {
      setState({ loading: false, data: await fetchMetadataKeys(projectId), error: '' });
    } catch (error) {
      setState({ loading: false, data: null, error: error.message || 'Could not load metadata keys.' });
    }
  }, [projectId]);
  useEffect(() => { reload(); }, [reload]);
  return { ...state, keys: state.data?.keys || [], reload };
}
