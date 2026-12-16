import React from 'react';
import ProjectCalibrationControl from './ProjectCalibrationControl';

/** The Calibration subtab of Project Configuration. */
export default function CalibrationConfigurationPanel({
  config,
  setConfig,
  readOnly,
  saving,
  updateCalibrationInputValidity,
  calibrationConflicts = [],
  projectImages = [],
  saveCalibrationSettings,
}) {
  return (
    <div
      id="configuration-calibration-panel"
      className="configuration-calibration-panel"
      role="tabpanel"
      aria-label="Calibration configuration"
    >
      <ProjectCalibrationControl
        calibration={config.calibration}
        calibrationSettings={config.calibration_settings}
        disabled={readOnly || saving}
        // A save in flight must not disable the scale field: disabling it
        // drops focus while the user is still editing. Edits made during a
        // save are picked up by the autosave loop.
        scaleInputDisabled={readOnly}
        onChange={(calibration) => {
          setConfig((previous) => ({
            ...previous,
            calibration,
          }));
        }}
        onSettingsChange={saveCalibrationSettings}
        onValidityChange={updateCalibrationInputValidity}
        conflicts={calibrationConflicts}
        images={projectImages}
      />
    </div>
  );
}
