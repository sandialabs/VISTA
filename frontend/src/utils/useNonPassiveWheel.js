import { useCallback, useEffect, useRef } from 'react';

export const WHEEL_ISOLATED_ATTRIBUTE = 'data-wheel-isolated';

/*
 * React attaches `onWheel` as a passive listener, so `event.preventDefault()`
 * inside it is ignored (browsers log "Unable to preventDefault inside passive
 * event listener invocation") and the page scrolls along with the zoom.
 *
 * This hook returns a callback ref that attaches a native, non-passive wheel
 * listener calling the latest `handler`. Events that start inside an element
 * marked `data-wheel-isolated` (for example a scrollable settings panel nested
 * in the zoomable area) are ignored, because React's synthetic
 * `stopPropagation` cannot stop a native listener on an ancestor.
 *
 * The listener is attached and removed only through the callback ref (React
 * calls it with null on unmount). Do not also remove it in an effect cleanup:
 * StrictMode runs effect cleanups on its simulated remount without calling
 * the ref again, which would leave the element with no listener.
 */
export default function useNonPassiveWheel(handler) {
  const handlerRef = useRef(handler);
  const detachRef = useRef(null);

  useEffect(() => {
    handlerRef.current = handler;
  });

  return useCallback((node) => {
    if (detachRef.current) detachRef.current();
    detachRef.current = null;
    if (!node) return;
    const listener = (event) => {
      const isolated = event.target?.closest?.(`[${WHEEL_ISOLATED_ATTRIBUTE}]`);
      if (isolated && isolated !== node && node.contains(isolated)) return;
      if (typeof handlerRef.current === 'function') handlerRef.current(event);
    };
    node.addEventListener('wheel', listener, { passive: false });
    detachRef.current = () => node.removeEventListener('wheel', listener);
  }, []);
}
