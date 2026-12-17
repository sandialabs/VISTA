import { useEffect, useState } from 'react';

import { fetchProjectConfiguration } from '../../api/projects';
import { DEFAULT_DATA_SENSITIVITY, normalizeDataSensitivity } from './dataSensitivity';

// Loads a project's data sensitivity marking for pages that do not already
// load the project configuration. A failed request shows no banner.
export default function useProjectDataSensitivity(projectId) {
  const [state, setState] = useState({ projectId: null, setting: DEFAULT_DATA_SENSITIVITY });

  useEffect(() => {
    if (!projectId) return undefined;
    const controller = new AbortController();
    fetchProjectConfiguration(projectId, { signal: controller.signal })
      .then((payload) => {
        if (controller.signal.aborted) return;
        setState({ projectId, setting: normalizeDataSensitivity(payload?.config?.data_sensitivity) });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setState({ projectId, setting: DEFAULT_DATA_SENSITIVITY });
      });
    return () => controller.abort();
  }, [projectId]);

  // Never show the previous project's marking while the next one loads.
  return state.projectId === projectId ? state.setting : DEFAULT_DATA_SENSITIVITY;
}
