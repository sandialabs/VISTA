import { useCallback } from 'react';
import { CALIBRATION_SOURCE, resolveImageCalibration } from '../../utils/calibration';

const NONE_RESOLUTION = Object.freeze({
  source: CALIBRATION_SOURCE.NONE,
  calibration: null,
  ruleIds: [],
});

/**
 * Resolves the measurement calibration for an image from the project
 * configuration (simple calibration plus metadata-keyed advanced rules).
 *
 * Calibration is never required: annotations on uncalibrated or conflicting
 * images are measured in pixels.
 */
export function useInspectionCalibrationLookup({
  projectConfiguration,
  projectImageLookup,
}) {
  const getCalibrationStatusForImage = useCallback((imageId) => {
    const key = String(imageId || '');
    if (!key) return NONE_RESOLUTION;
    return resolveImageCalibration(projectImageLookup?.[key], projectConfiguration);
  }, [projectConfiguration, projectImageLookup]);
  const getCalibrationForImage = useCallback(
    (imageId) => getCalibrationStatusForImage(imageId).calibration,
    [getCalibrationStatusForImage],
  );
  const missingCalibrationWarningSuppressed = projectConfiguration
    ?.calibration_settings?.suppress_missing_calibration_warning === true;
  return {
    getCalibrationForImage,
    getCalibrationStatusForImage,
    missingCalibrationWarningSuppressed,
  };
}

/**
 * Annotations are owned by the exact image that was drawn on. Overlays and
 * same-view images are never mapped to a shared base image, so this only
 * normalizes the id.
 */
export function useInspectionCalibrationActions() {
  const getAnnotationSourceImageIdForImage = useCallback((imageId) => String(imageId || ''), []);
  return { getAnnotationSourceImageIdForImage };
}
