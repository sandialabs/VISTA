import { useEffect, useRef, useState } from 'react';
import { fetchPartReviewHistory } from '../../api/parts';

/**
 * Loads the selected part's review (Pass / Reset / Reject) history.
 *
 * It reloads whenever the part's review state or decision time changes, so a
 * button press or a rejecting annotation shows up without a manual refresh.
 * Responses for a part that is no longer selected are discarded.
 */
export default function useInspectionReviewHistory({ projectId, selectedPart }) {
  const partId = selectedPart?.id ? String(selectedPart.id) : '';
  const reviewState = selectedPart?.review_state || '';
  const reviewUpdatedAt = selectedPart?.review_state_updated_at || '';
  // Rows are tagged with the part they belong to, so a part switch never
  // shows the previous part's history while the new one loads.
  const [loaded, setLoaded] = useState({ partId: '', entries: [] });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const requestRef = useRef(0);

  useEffect(() => {
    requestRef.current += 1;
    const requestId = requestRef.current;
    if (!projectId || !partId) {
      setLoaded({ partId: '', entries: [] });
      setError('');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    fetchPartReviewHistory(projectId, partId)
      .then((payload) => {
        if (requestRef.current !== requestId) return;
        setLoaded({ partId, entries: Array.isArray(payload?.items) ? payload.items : [] });
      })
      .catch((err) => {
        if (requestRef.current !== requestId) return;
        setLoaded({ partId, entries: [] });
        setError(err?.message || 'Failed to load review history');
      })
      .finally(() => {
        if (requestRef.current === requestId) setLoading(false);
      });
  }, [projectId, partId, reviewState, reviewUpdatedAt]);

  const entries = loaded.partId === partId ? loaded.entries : [];
  return { entries, loading, error };
}
