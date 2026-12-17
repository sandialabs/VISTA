import React, {
  forwardRef,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { buildErrorWithServiceDiagnostics } from '../utils/serviceDiagnostics';
import { rethrowWithServerDetail } from '../api/client';
import {
  cloneProjectConfiguration,
  saveProjectInterfaceLayoutDefault,
  saveProjectTypeInterfaceLayoutDefault,
} from '../api/projects';
import { normalizeProjectConfiguration } from '../features/projectConfiguration/configurationSchema';
import { getCloneConfigOrThrow } from '../features/projectConfiguration/cloneConfigValidation';
import { useConfigEntryMutations } from '../features/projectConfiguration/useConfigEntryMutations';
import { useProjectConfigurationEditor } from '../features/projectConfiguration/useProjectConfigurationEditor';
import GeneralConfigurationPanel from './projectConfiguration/GeneralConfigurationPanel';
import CalibrationConfigurationPanel from './projectConfiguration/CalibrationConfigurationPanel';
import NcrConfigurationPanel from './projectConfiguration/NcrConfigurationPanel';
import TransientStatusBanner from './TransientStatusBanner';
import { isProjectReadOnly } from '../utils/projectLock';
import { getProjectTypeLabel } from '../projectTypes';

const CONFIGURATION_SUBTABS = [
  { id: 'general', label: 'General', panelId: 'configuration-general-panel' },
  { id: 'calibration', label: 'Calibration', panelId: 'configuration-calibration-panel' },
  { id: 'ncrConfiguration', label: 'NCR Configuration', panelId: 'configuration-ncr-panel' },
];
const CONFIGURATION_SUBTAB_IDS = new Set(CONFIGURATION_SUBTABS.map((subtab) => subtab.id));

const ProjectConfigurationPanel = forwardRef(function ProjectConfigurationPanel({
  projectId,
  project = null,
  projectType,
  currentInterfaceLayout = null,
  isAdminUser = false,
  onConfigurationSaved = null,
  onProjectUpdated = null,
  onActiveSubtabChange = null,
  roleReadOnly = false,
}, ref) {
  // Archived projects, and roles that may only view the configuration.
  const readOnly = isProjectReadOnly(project) || roleReadOnly;

  const {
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
    saveConfiguration,
    markConfigurationSynced,
  } = useProjectConfigurationEditor({
    ref,
    projectId,
    projectType,
    readOnly,
    onConfigurationSaved,
  });

  const dismissStatusMessage = useCallback(() => setStatusMessage(''), [setStatusMessage]);
  // "Unsaved changes..." describes ongoing state, not an event, so it is shown
  // quietly in the action bar instead of as a transient banner.
  const isPendingStatus = /^Unsaved changes/.test(statusMessage || '');
  const [copySourceProjectId, setCopySourceProjectId] = useState('');
  const [copyingConfiguration, setCopyingConfiguration] = useState(false);
  const [activeConfigurationSubtab, setActiveConfigurationSubtab] = useState('general');

  useEffect(() => {
    onActiveSubtabChange?.(activeConfigurationSubtab);
  }, [activeConfigurationSubtab, onActiveSubtabChange]);

  const [savingInterfaceLayoutDefault, setSavingInterfaceLayoutDefault] = useState(false);
  const [savingProjectTypeLayoutDefault, setSavingProjectTypeLayoutDefault] = useState(false);
  const hasCompatibleCopySources = availableProjects.length > 0;
  const selectedCopySourceProject = availableProjects.find((project) => project.id === copySourceProjectId) || null;
  const [primaryError, diagnosticError] = typeof error === 'string'
    ? error.split('\n\n', 2)
    : ['', ''];
  const activeProjectType = projectType || currentProjectType;
  // The calibration scale input only exists on the Calibration subtab. An
  // unfinished scale there is never applied to the configuration, so it must
  // not keep blocking saves once that subtab is left.
  const calibrationInputMounted = activeConfigurationSubtab === 'calibration';
  useEffect(() => {
    if (!calibrationInputMounted) {
      updateCalibrationInputValidity(true);
    }
  }, [calibrationInputMounted, updateCalibrationInputValidity]);

  useEffect(() => {
    if (CONFIGURATION_SUBTAB_IDS.has(activeConfigurationSubtab)) {
      return;
    }
    setActiveConfigurationSubtab(CONFIGURATION_SUBTABS[0].id);
  }, [activeConfigurationSubtab]);

  useEffect(() => {
    if (!copySourceProjectId) {
      return;
    }
    const stillAvailable = availableProjects.some((project) => project.id === copySourceProjectId);
    if (!stillAvailable) {
      setCopySourceProjectId('');
    }
  }, [availableProjects, copySourceProjectId]);

  const hasConfiguration = useMemo(
    () =>
      config.image_modalities.length > 0 ||
      config.part_views.length > 0 ||
      config.defect_types.length > 0,
    [config.defect_types.length, config.image_modalities.length, config.part_views.length],
  );

  const saveInterfaceLayoutAsProjectDefault = async () => {
    if (!currentInterfaceLayout || savingInterfaceLayoutDefault) return;
    try {
      setSavingInterfaceLayoutDefault(true);
      setError(null);
      setStatusMessage('');
      const payload = await saveProjectInterfaceLayoutDefault(
        projectId,
        currentInterfaceLayout, { errorLabel: 'Failed to save project interface default' },
      );
      if (payload?.config) {
        setConfig((previous) => normalizeProjectConfiguration({
          ...previous,
          ...payload.config,
        }, activeProjectType));
        if (typeof onConfigurationSaved === 'function') {
          onConfigurationSaved(payload.config);
        }
      }
      setStatusMessage('Current interface saved as this project default.');
    } catch (err) {
      const message = err.message || 'Failed to save project interface default';
      setError(await buildErrorWithServiceDiagnostics(message, projectId));
    } finally {
      setSavingInterfaceLayoutDefault(false);
    }
  };

  const saveInterfaceLayoutAsProjectTypeDefault = async () => {
    if (!currentInterfaceLayout || savingProjectTypeLayoutDefault || !isAdminUser) return;
    try {
      setSavingProjectTypeLayoutDefault(true);
      setError(null);
      setStatusMessage('');
      const payload = await saveProjectTypeInterfaceLayoutDefault(
        projectId,
        currentInterfaceLayout,
        { errorLabel: `Failed to save ${getProjectTypeLabel(activeProjectType)} interface default` },
      );
      if (payload?.config && typeof onConfigurationSaved === 'function') {
        onConfigurationSaved(payload.config);
      }
      setStatusMessage(`Current interface saved as the default for ${getProjectTypeLabel(activeProjectType)} projects.`);
    } catch (err) {
      const message = err.message || 'Failed to save project type interface default';
      setError(await buildErrorWithServiceDiagnostics(message, projectId));
    } finally {
      setSavingProjectTypeLayoutDefault(false);
    }
  };

  const {
    addDefectType,
    updateDefectType,
    removeDefectType,
  } = useConfigEntryMutations(setConfig);

  const copyConfiguration = async () => {
    if (readOnly || !copySourceProjectId || copyingConfiguration) return;

    try {
      setCopyingConfiguration(true);
      setError(null);
      setStatusMessage('');
      const cloneData = await cloneProjectConfiguration(projectId, copySourceProjectId)
        .catch((cloneError) => {
          const detail = cloneError?.payload?.detail;
          if (cloneError?.status === 422 && detail?.code === 'calibration_conflict') {
            const files = (detail.conflicts || []).slice(0, 5).map((c) => c.filename).filter(Boolean);
            throw new Error(
              `Cannot copy: the source calibrations give ${detail.conflict_count} image(s) in this project `
              + `more than one calibration${files.length ? ` (${files.join(', ')})` : ''}.`,
            );
          }
          return rethrowWithServerDetail('Failed to copy project configuration')(cloneError);
        });

      const clonedConfig = getCloneConfigOrThrow(cloneData);
      const nextClonedConfig = normalizeProjectConfiguration(
        clonedConfig,
        currentProjectType || projectType,
      );
      markConfigurationSynced(nextClonedConfig);
      setConfig(nextClonedConfig);
      const copiedFromProject = selectedCopySourceProject?.name || 'existing project';
      setCopySourceProjectId('');
      setStatusMessage(`Configuration copied from ${copiedFromProject}.`);
    } catch (err) {
      setStatusMessage('');
      const message = err.message || 'Failed to copy project configuration';
      setError(await buildErrorWithServiceDiagnostics(message, projectId));
    } finally {
      setCopyingConfiguration(false);
    }
  };

  return (
    <section className="workbench-panel project-configuration-panel" aria-label="Project Configuration">
      <header className="workbench-header">
        <div>
          <h2>Project Configuration</h2>
        </div>
      </header>

      {loading && <div className="loading-text">Loading project configuration…</div>}
      {error && !loading && (
        <div className="alert alert-error service-diagnostic-alert">
          <div>{primaryError}</div>
          {diagnosticError && <pre>{diagnosticError}</pre>}
        </div>
      )}
      {validationError && !loading && !error && (
        <div className="alert alert-error" role="alert" data-testid="configuration-validation-error">
          {validationError}
        </div>
      )}
      <TransientStatusBanner
        message={!loading && !validationError && !isPendingStatus ? statusMessage : ''}
        onDismiss={dismissStatusMessage}
      />

      {!loading && !error && (
        <>
          <div className="configuration-subtabs project-tabs" role="tablist" aria-label="Configuration sections">
            {CONFIGURATION_SUBTABS.map((subtab) => (
              <button
                key={subtab.id}
                type="button"
                className={`project-tab ${activeConfigurationSubtab === subtab.id ? 'active' : ''}`}
                role="tab"
                aria-selected={activeConfigurationSubtab === subtab.id}
                aria-controls={subtab.panelId}
                onClick={() => setActiveConfigurationSubtab(subtab.id)}
              >
                {subtab.label}
              </button>
            ))}
          </div>

          {activeConfigurationSubtab === 'general' && (
            <GeneralConfigurationPanel
              project={project}
              projectId={projectId}
              onProjectUpdated={onProjectUpdated}
              config={config}
              setConfig={setConfig}
              readOnly={readOnly}
              saving={saving}
              addDefectType={addDefectType}
              updateDefectType={updateDefectType}
              removeDefectType={removeDefectType}
              currentProjectType={currentProjectType}
              hasCompatibleCopySources={hasCompatibleCopySources}
              availableProjects={availableProjects}
              copySourceProjectId={copySourceProjectId}
              setCopySourceProjectId={setCopySourceProjectId}
              setError={setError}
              setStatusMessage={setStatusMessage}
              copyingConfiguration={copyingConfiguration}
              copyConfiguration={copyConfiguration}
            />
          )}


          {activeConfigurationSubtab === 'calibration' && (
            <CalibrationConfigurationPanel
              config={config}
              setConfig={setConfig}
              readOnly={readOnly}
              saving={saving}
              updateCalibrationInputValidity={updateCalibrationInputValidity}
              calibrationConflicts={calibrationConflicts}
              projectImages={projectImages}
              saveCalibrationSettings={saveCalibrationSettings}
            />
          )}

          {activeConfigurationSubtab === 'ncrConfiguration' && (
            <NcrConfigurationPanel config={config} setConfig={setConfig} readOnly={readOnly} />
          )}

          <div
            className={[
              'workbench-controls-row',
              'configuration-action-bar',
              activeConfigurationSubtab === 'calibration'
                ? 'configuration-action-bar--calibration-safe'
                : '',
            ].filter(Boolean).join(' ')}
          >
            <button
              className="btn btn-primary"
              type="button"
              disabled={readOnly || saving || !calibrationInputValid || calibrationConflictsBlockSave}
              onClick={saveConfiguration}
            >
              {saving ? 'Saving...' : 'Save Configuration'}
            </button>
            <button
              className="btn btn-secondary"
              type="button"
              disabled={readOnly || !currentInterfaceLayout || savingInterfaceLayoutDefault}
              onClick={saveInterfaceLayoutAsProjectDefault}
            >
              {savingInterfaceLayoutDefault ? 'Saving Layout...' : 'Save Current Interface as Project Default'}
            </button>
            {isAdminUser && (
              <button
                className="btn btn-secondary"
                type="button"
                disabled={readOnly || !currentInterfaceLayout || savingProjectTypeLayoutDefault}
                onClick={saveInterfaceLayoutAsProjectTypeDefault}
              >
                {savingProjectTypeLayoutDefault
                  ? 'Saving Type Layout...'
                  : `Save Current Interface as ${getProjectTypeLabel(activeProjectType)} Default`}
              </button>
            )}
            <span className="configuration-action-status" aria-live="polite">
              {saving
                ? 'Saving…'
                : isPendingStatus
                  ? statusMessage
                  : hasConfiguration ? 'Configuration is populated.' : 'Using defaults until sections are configured.'}
            </span>
          </div>
        </>
      )}
    </section>
  );
});

export default ProjectConfigurationPanel;
