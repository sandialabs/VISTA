import React from 'react';
import ProjectAccessGroupControl from './ProjectAccessGroupControl';
import DefectTypesSection from './DefectTypesSection';
import ImageClassesConfigurationPanel from './ImageClassesConfigurationPanel';
import DisplaySettingsSection from './DisplaySettingsSection';
import DataSensitivitySection from './DataSensitivitySection';
import CopyConfigurationSection from './CopyConfigurationSection';

export default function GeneralConfigurationPanel({
  project,
  projectId,
  onProjectUpdated,
  config,
  setConfig,
  readOnly,
  saving,
  addDefectType,
  updateDefectType,
  removeDefectType,
  hasCompatibleCopySources,
  availableProjects,
  copySourceProjectId,
  setCopySourceProjectId,
  setError,
  setStatusMessage,
  copyingConfiguration,
  copyConfiguration,
}) {
  return (
    <div
      id="configuration-general-panel"
      className="configuration-sections-grid"
      data-testid="configuration-sections-grid"
      role="tabpanel"
      aria-label="General configuration"
    >
      <ProjectAccessGroupControl
        project={project}
        projectId={projectId}
        onProjectUpdated={onProjectUpdated}
      />

      <DefectTypesSection
        config={config}
        saving={saving}
        readOnly={readOnly}
        addDefectType={addDefectType}
        updateDefectType={updateDefectType}
        removeDefectType={removeDefectType}
      />

      <ImageClassesConfigurationPanel projectId={projectId} readOnly={readOnly} />

      <DisplaySettingsSection config={config} setConfig={setConfig} readOnly={readOnly} />

      <DataSensitivitySection config={config} setConfig={setConfig} disabled={readOnly} />

      <CopyConfigurationSection
        hasCompatibleCopySources={hasCompatibleCopySources}
        availableProjects={availableProjects}
        copySourceProjectId={copySourceProjectId}
        setCopySourceProjectId={setCopySourceProjectId}
        setError={setError}
        setStatusMessage={setStatusMessage}
        readOnly={readOnly}
        copyingConfiguration={copyingConfiguration}
        copyConfiguration={copyConfiguration}
      />
    </div>
  );
}
