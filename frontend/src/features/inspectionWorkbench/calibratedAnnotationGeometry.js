import { isFiniteAnnotationBox } from './inspectionAnnotationGeometry';
import { CALIBRATION_SOURCE } from '../../utils/calibration';

export const CALIBRATION_NOTICE = Object.freeze({
  MISSING: 'missing',
  CONFLICT: 'conflict',
});

// Builds calibration-aware geometry helpers for an image ID. Lengths are null
// and boxes are returned unchanged when the source image has no calibration.
export const createCalibratedAnnotationGeometry = ({
  getAnnotationSourceImageIdForImage,
  getCalibrationForImage,
  getCalibrationStatusForImage = null,
  missingCalibrationWarningSuppressed = false,
}) => {
  const getPixelsPerMm = (imageId) => Number(
    getCalibrationForImage(getAnnotationSourceImageIdForImage(imageId))?.pixels_per_mm || 0,
  );
  const getLineDistanceMm = (line, imageId) => {
    const pixelsPerMm = getPixelsPerMm(imageId);
    const distancePx = Math.hypot(line.x2 - line.x1, line.y2 - line.y1);
    return pixelsPerMm > 0 ? distancePx / pixelsPerMm : null;
  };
  const getBoxWithDerivedDimensions = (box, imageId) => {
    if (!isFiniteAnnotationBox(box)) return box;
    const pixelsPerMm = getPixelsPerMm(imageId);
    if (pixelsPerMm <= 0) return box;
    const hasStored = (value) => value !== null && value !== undefined && Number.isFinite(Number(value));
    const widthMm = hasStored(box.widthMm) ? Number(box.widthMm) : Number(box.width) / pixelsPerMm;
    const heightMm = hasStored(box.heightMm) ? Number(box.heightMm) : Number(box.height) / pixelsPerMm;
    return { ...box, widthMm, heightMm };
  };
  const getUnitForImage = (imageId) => (
    getCalibrationForImage(getAnnotationSourceImageIdForImage(imageId))?.unit === 'inches' ? 'inches' : 'mm'
  );
  // Banner shown on an image tile or fullscreen view: a conflict (image matches
  // two or more advanced calibrations) always shows; a missing calibration
  // shows unless the project disabled the warning.
  const getCalibrationNoticeForImage = (imageId) => {
    const sourceImageId = getAnnotationSourceImageIdForImage(imageId);
    if (!sourceImageId || typeof getCalibrationStatusForImage !== 'function') return null;
    const status = getCalibrationStatusForImage(sourceImageId);
    if (status?.source === CALIBRATION_SOURCE.CONFLICT) return CALIBRATION_NOTICE.CONFLICT;
    if (status?.source === CALIBRATION_SOURCE.NONE && !missingCalibrationWarningSuppressed) {
      return CALIBRATION_NOTICE.MISSING;
    }
    return null;
  };
  return {
    getBoxWithDerivedDimensions, getCalibrationNoticeForImage, getLineDistanceMm, getUnitForImage,
  };
};
