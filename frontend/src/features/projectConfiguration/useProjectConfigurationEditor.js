import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { findCalibrationConflicts, findNewCalibrationConflicts } from '../../utils/calibration';
import { fetchProjectImagePages } from '../../utils/projectImages';
import { buildErrorWithServiceDiagnostics } from '../../utils/serviceDiagnostics';
import { fallbackOnHttpError } from '../../api/client';
import {
  fetchProjectConfiguration,
  fetchProjects,
  updateProjectConfiguration,
} from '../../api/projects';
import { fetchOptionalCurrentUser } from '../../api/users';
import {
  EMPTY_CONFIG,
  normalizeProjectConfiguration,
  validateConfiguration,
} from './configurationSchema';
import { toPersistedConfiguration } from './persistedConfiguration';

const AUTOSAVE_DELAY_MS = 500;
export const CALIBRATION_CONFLICT_MESSAGE = 'Each image can have only one calibration. '
  + 'Change or remove the highlighted advanced calibrations before saving.';

const isCalibrationConflictError = (err) => err?.status === 422
  && err?.payload?.detail?.code === 'calibration_conflict';

// A FastAPI request-validation 422 (a list of field errors). The editor stays
// usable so the user can correct the problem instead of losing the page.
const getRequestValidationErrors = (err) => (
  err?.status === 422 && Array.isArray(err?.payload?.detail) ? err.payload.detail : null
);

const formatRequestValidationMessage = (errors) => {
  const fields = errors.slice(0, 3).map((item) => {
    const loc = Array.isArray(item?.loc) ? item.loc.filter((part) => part !== 'body' && part !== 'config') : [];
    return `${loc.join('.') || 'configuration'}: ${item?.msg || 'invalid value'}`;
  });
  // An older API server rejects advanced calibrations because its schema
  // requires a project-wide scale and has no calibration rules.
  const staleServer = errors.some((item) => (
    item?.type === 'missing'
    && Array.isArray(item?.loc)
    && item.loc.includes('calibration')
    && ['pixels_per_mm', 'pixels_per_inch', 'unit'].includes(item.loc[item.loc.length - 1])
    && item?.input && typeof item.input === 'object' && Array.isArray(item.input.rules)
  ));
  return [
    'The server rejected the configuration.',
    fields.join('; '),
    staleServer
      ? 'The API server does not support advanced calibration yet; restart or redeploy the backend so it runs the current code.'
      : '',
  ].filter(Boolean).join(' ');
};

const toClientConflicts = (detail) => (Array.isArray(detail?.conflicts) ? detail.conflicts : [])
  .map((conflict) => ({
    imageId: String(conflict?.image_id ?? ''),
    filename: String(conflict?.filename || conflict?.image_id || ''),
    ruleIds: Array.isArray(conflict?.rule_ids) ? conflict.rule_ids.map(String) : [],
  }));

export const getConfigurationSignature = (configuration) => JSON.stringify(configuration || {});

// Owns the project configuration load, save, and autosave/dirty-tracking
// lifecycle: fetching the configuration and candidate copy-source projects,
// persisting edits (manual save and debounced autosave), tracking whether a
// save is pending, and exposing the imperative flush/pending API the panel
// forwards to its ref.
export function useProjectConfigurationEditor({
  ref,
  projectId,
  projectType,
  readOnly,
  onConfigurationSaved,
}) {
  const [config, setConfig] = useState(EMPTY_CONFIG);
  const [availableProjects, setAvailableProjects] = useState([]);
  const [currentProjectType, setCurrentProjectType] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // `error` is a load or save failure that replaces the editor. Validation
  // problems go in `validationError` instead: they are shown above the
  // editor, which stays usable so the user can correct them.
  const [error, setError] = useState(null);
  const [validationError, setValidationError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [calibrationInputValid, setCalibrationInputValid] = useState(true);
  // Project images (active only) used to detect images matching more than one
  // advanced calibration and to suggest metadata keys/values.
  const [projectImages, setProjectImages] = useState([]);
  const [serverCalibrationConflicts, setServerCalibrationConflicts] = useState(null);

  const configRef = useRef(config);
  const lastSavedConfigRef = useRef(EMPTY_CONFIG);
  const autosaveTimerRef = useRef(null);
  const loadCompleteRef = useRef(false);
  const lastSavedSignatureRef = useRef(getConfigurationSignature(EMPTY_CONFIG));
  const saveLoopPromiseRef = useRef(null);
  const autosaveRequestedDuringSaveRef = useRef(false);
  // Set when an explicit save/flush joins a running background save loop.
  const explicitSaveRequestedRef = useRef(false);
  const calibrationInputValidRef = useRef(true);
  const calibrationConflictsBlockSaveRef = useRef(false);
  const projectImagesRef = useRef([]);
  projectImagesRef.current = projectImages;
  // Only conflicts introduced by a calibration edit block saving. Conflicts
  // that come from image metadata edits (allowed by design) are warnings and
  // must not block unrelated edits, leaving the tab, or other calibration
  // changes. Mirrors find_new_calibration_conflicts on the backend.
  const lastSavedCalibrationRef = useRef(EMPTY_CONFIG.calibration ?? null);
  const getNewConflicts = (calibration) => findNewCalibrationConflicts(
    lastSavedCalibrationRef.current,
    calibration,
    projectImagesRef.current,
  );

  const localCalibrationConflicts = useMemo(
    () => findCalibrationConflicts(config?.calibration, projectImages),
    [config?.calibration, projectImages],
  );
  const calibrationConflicts = useMemo(() => {
    if (localCalibrationConflicts.length > 0) return localCalibrationConflicts;
    // A server-reported conflict applies to the calibration it was computed
    // for; it is discarded once the user changes calibration.
    if (
      serverCalibrationConflicts
      && serverCalibrationConflicts.signature === getConfigurationSignature(config?.calibration)
    ) {
      return serverCalibrationConflicts.conflicts;
    }
    return [];
  }, [config?.calibration, localCalibrationConflicts, serverCalibrationConflicts]);
  const serverConflictBlocksSave = Boolean(
    serverCalibrationConflicts
    && serverCalibrationConflicts.signature === getConfigurationSignature(config?.calibration),
  );
  const calibrationConflictsBlockSave = serverConflictBlocksSave
    || findNewCalibrationConflicts(lastSavedCalibrationRef.current, config?.calibration, projectImages).length > 0;
  calibrationConflictsBlockSaveRef.current = calibrationConflictsBlockSave;

  useEffect(() => {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let cancelled = false;
    setProjectImages([]);
    setServerCalibrationConflicts(null);
    if (!projectId) return undefined;
    fetchProjectImagePages(projectId, { includeDeleted: false, signal: controller?.signal })
      .then((page) => {
        if (!cancelled) setProjectImages(Array.isArray(page?.items) ? page.items : []);
      })
      // The server still rejects conflicting calibrations if images cannot load.
      .catch(() => {});
    return () => {
      cancelled = true;
      controller?.abort();
    };
  }, [projectId]);

  const updateCalibrationInputValidity = useCallback((isValid) => {
    calibrationInputValidRef.current = isValid;
    setCalibrationInputValid(isValid);
  }, []);

  const markConfigurationSynced = useCallback((nextConfig) => {
    lastSavedConfigRef.current = nextConfig;
    lastSavedSignatureRef.current = getConfigurationSignature(nextConfig);
    lastSavedCalibrationRef.current = nextConfig?.calibration ?? null;
  }, []);

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  useEffect(() => () => {
    if (autosaveTimerRef.current) {
      window.clearTimeout(autosaveTimerRef.current);
    }
  }, []);

  useEffect(() => {
    if (readOnly) return undefined;
    const loadCurrentUser = async () => {
      try {
        const data = await fetchOptionalCurrentUser();
        const username = String(data?.email || data?.username || "").trim();
        if (!username) return;
        setConfig((previous) => ({
          ...previous,
          current_user: {
            username,
            sso_authenticated: true,
          },
        }));
      } catch (_err) {}
    };
    loadCurrentUser();
    return undefined;
  }, [readOnly]);

  useEffect(() => {
    const loadConfiguration = async () => {
      try {
        setLoading(true);
        loadCompleteRef.current = false;
        setError(null);
        setValidationError('');
        setStatusMessage('');

        const [configData, projectsData] = await Promise.all([
          fetchProjectConfiguration(projectId),
          fallbackOnHttpError(fetchProjects(), []),
        ]);
        const incomingConfig = configData?.config && typeof configData.config === 'object' ? configData.config : {};
        let targetProjectType = configData?.project_type || projectType || '';

        const projectList = Array.isArray(projectsData) ? projectsData : [];
        const currentProject = projectList.find((project) => project.id === projectId);
        targetProjectType = currentProject?.project_type || targetProjectType;
        setCurrentProjectType(targetProjectType);
        const filtered = projectList.filter((project) => {
          if (project.id === projectId) {
            return false;
          }
          if (!targetProjectType) {
            return true;
          }
          return project.project_type === targetProjectType;
        });
        setAvailableProjects(filtered);

        const normalizedConfig = normalizeProjectConfiguration(incomingConfig, targetProjectType);
        markConfigurationSynced(normalizedConfig);
        loadCompleteRef.current = true;
        setConfig(normalizedConfig);
      } catch (err) {
        const message = err.message || 'Failed to load project configuration';
        setError(await buildErrorWithServiceDiagnostics(message, projectId));
      } finally {
        setLoading(false);
      }
    };

    loadConfiguration();
  }, [markConfigurationSynced, projectId, projectType]);

  const persistConfiguration = useCallback(async (configurationToSave, statusLabel = 'Configuration saved.') => {
    if (readOnly) return false;
    const validationErrors = validateConfiguration(configurationToSave);
    if (getNewConflicts(configurationToSave?.calibration).length > 0) {
      validationErrors.push(CALIBRATION_CONFLICT_MESSAGE);
    }
    if (validationErrors.length > 0) {
      setValidationError(validationErrors.join(' '));
      setStatusMessage('');
      return false;
    }
    setValidationError('');

    try {
      setSaving(true);
      setError(null);
      const payload = await updateProjectConfiguration(
        projectId,
        toPersistedConfiguration(configurationToSave, currentProjectType || projectType),
        { errorLabel: 'Failed to save project configuration' },
      );
      markConfigurationSynced(configurationToSave);
      setStatusMessage(statusLabel);
      if (payload?.config && typeof onConfigurationSaved === 'function') {
        onConfigurationSaved(payload.config);
      }
      return true;
    } catch (err) {
      if (isCalibrationConflictError(err)) {
        // Images changed since they were loaded; keep the editor usable and
        // highlight the conflicting calibrations.
        setServerCalibrationConflicts({
          signature: getConfigurationSignature(configurationToSave?.calibration),
          conflicts: toClientConflicts(err.payload.detail),
        });
        setValidationError(CALIBRATION_CONFLICT_MESSAGE);
        setStatusMessage('');
        return false;
      }
      const requestValidationErrors = getRequestValidationErrors(err);
      if (requestValidationErrors) {
        setValidationError(formatRequestValidationMessage(requestValidationErrors));
        setStatusMessage('');
        return false;
      }
      const message = err.message || 'Failed to save project configuration';
      setError(await buildErrorWithServiceDiagnostics(message, projectId));
      return false;
    } finally {
      setSaving(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentProjectType, markConfigurationSynced, onConfigurationSaved, projectId, projectImages, projectType, readOnly]);

  const runAutosave = useCallback((statusLabel = 'Configuration autosaved.', { explicit = false } = {}) => {
    if (readOnly) return Promise.resolve(true);
    if (!calibrationInputValidRef.current) {
      setValidationError('Enter a valid project calibration before saving or leaving Configuration.');
      setStatusMessage('');
      return Promise.resolve(false);
    }
    if (explicit) explicitSaveRequestedRef.current = true;
    if (saveLoopPromiseRef.current) {
      autosaveRequestedDuringSaveRef.current = true;
      return saveLoopPromiseRef.current;
    }

    saveLoopPromiseRef.current = (async () => {
      let shouldContinue = true;
      while (shouldContinue) {
        autosaveRequestedDuringSaveRef.current = false;
        const latestConfig = configRef.current;
        const latestSignature = getConfigurationSignature(latestConfig);
        if (latestSignature === lastSavedSignatureRef.current) {
          return true;
        }
        if (calibrationConflictsBlockSaveRef.current) {
          setValidationError(CALIBRATION_CONFLICT_MESSAGE);
          setStatusMessage('');
          return false;
        }
        if (!explicitSaveRequestedRef.current && validateConfiguration(latestConfig).length > 0) {
          // Background autosave waits for an incomplete edit (for example a
          // just-added blank row) instead of failing; it runs again on the
          // next change. Explicit saves still report the problems.
          setStatusMessage('Unsaved changes will save once the highlighted fields are complete.');
          return false;
        }
        const saved = await persistConfiguration(latestConfig, statusLabel);
        if (!saved) {
          return false;
        }
        shouldContinue =
          autosaveRequestedDuringSaveRef.current ||
          getConfigurationSignature(configRef.current) !== lastSavedSignatureRef.current;
      }
      return true;
    })().finally(() => {
      saveLoopPromiseRef.current = null;
      explicitSaveRequestedRef.current = false;
    });

    return saveLoopPromiseRef.current;
  }, [persistConfiguration, readOnly]);

  // The missing-calibration warning toggle is saved on its own, right away,
  // on top of the last saved configuration, so an unfinished edit elsewhere
  // (for example a new advanced calibration row) cannot hold it back.
  const saveCalibrationSettings = useCallback(async (calibrationSettings) => {
    setConfig((previous) => ({ ...previous, calibration_settings: calibrationSettings }));
    if (readOnly || !loadCompleteRef.current) return false;
    const baseConfig = lastSavedConfigRef.current || EMPTY_CONFIG;
    const nextSaved = { ...baseConfig, calibration_settings: calibrationSettings };
    try {
      const payload = await updateProjectConfiguration(
        projectId,
        toPersistedConfiguration(nextSaved, currentProjectType || projectType),
        { errorLabel: 'Failed to save the missing-calibration warning setting' },
      );
      // Only the settings are synced: any other unsaved edits stay pending
      // because the editor's config still differs from this saved snapshot.
      lastSavedConfigRef.current = nextSaved;
      lastSavedSignatureRef.current = getConfigurationSignature(nextSaved);
      setStatusMessage('Missing-calibration warning setting saved.');
      if (payload?.config && typeof onConfigurationSaved === 'function') {
        onConfigurationSaved(payload.config);
      }
      return true;
    } catch (err) {
      const message = err.message || 'Failed to save the missing-calibration warning setting';
      setError(await buildErrorWithServiceDiagnostics(message, projectId));
      return false;
    }
  }, [currentProjectType, onConfigurationSaved, projectId, projectType, readOnly]);

  const hasPendingAutosave = useCallback(() => {
    if (!loadCompleteRef.current || readOnly) return false;
    return Boolean(
      autosaveTimerRef.current ||
      saveLoopPromiseRef.current ||
      !calibrationInputValidRef.current ||
      getConfigurationSignature(configRef.current) !== lastSavedSignatureRef.current,
    );
  }, [readOnly]);

  const flushPendingAutosave = useCallback(async (statusLabel = 'Configuration autosaved.') => {
    if (autosaveTimerRef.current) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    if (!hasPendingAutosave()) {
      return true;
    }
    if (!calibrationInputValidRef.current) {
      setValidationError('Enter a valid project calibration before saving or leaving Configuration.');
      setStatusMessage('');
      return false;
    }
    // Leaving the tab or saving explicitly must not silently drop changes, so
    // report validation problems rather than waiting.
    return runAutosave(statusLabel, { explicit: true });
  }, [hasPendingAutosave, runAutosave]);

  useImperativeHandle(ref, () => ({
    hasPendingAutosave,
    flushPendingAutosave,
  }), [flushPendingAutosave, hasPendingAutosave]);

  useEffect(() => {
    if (!loadCompleteRef.current || loading || readOnly) {
      if (readOnly && autosaveTimerRef.current) {
        window.clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      return;
    }
    if (validateConfiguration(config).length === 0 && !calibrationConflictsBlockSave) {
      setValidationError('');
    }
    const latestSignature = getConfigurationSignature(config);
    if (latestSignature === lastSavedSignatureRef.current) {
      return;
    }
    if (autosaveTimerRef.current) {
      window.clearTimeout(autosaveTimerRef.current);
    }
    setStatusMessage('Unsaved changes will autosave shortly.');
    autosaveTimerRef.current = window.setTimeout(() => {
      autosaveTimerRef.current = null;
      runAutosave();
    }, AUTOSAVE_DELAY_MS);
  }, [calibrationConflictsBlockSave, config, loading, readOnly, runAutosave]);

  const saveConfiguration = useCallback(async () => {
    if (readOnly || !calibrationInputValidRef.current) return;
    if (hasPendingAutosave()) {
      await flushPendingAutosave('Configuration saved.');
      return;
    }
    await persistConfiguration(configRef.current, 'Configuration saved.');
  }, [flushPendingAutosave, hasPendingAutosave, persistConfiguration, readOnly]);

  return {
    config,
    setConfig,
    availableProjects,
    currentProjectType,
    loading,
    saving,
    error,
    setError,
    validationError,
    statusMessage,
    setStatusMessage,
    calibrationInputValid,
    updateCalibrationInputValidity,
    calibrationConflicts,
    calibrationConflictsBlockSave,
    projectImages,
    saveCalibrationSettings,
    hasPendingAutosave,
    flushPendingAutosave,
    saveConfiguration,
    markConfigurationSynced,
  };
}
