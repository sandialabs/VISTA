import { CALIBRATION_NOTICE } from './calibratedAnnotationGeometry';

/**
 * Small non-blocking banner for an image without a usable calibration.
 * Calibrations are configured only in Project Configuration.
 */
export function CalibrationNoticeBanner({ notice, imageName = '', variant = 'tile' }) {
  if (!notice) return null;
  const isConflict = notice === CALIBRATION_NOTICE.CONFLICT;
  const label = isConflict
    ? `Calibration conflict${imageName ? ` for ${imageName}` : ''}`
    : `No calibration${imageName ? ` for ${imageName}` : ''}`;
  return (
    <div
      className={`inspection-calibration-banner inspection-calibration-banner--${variant} ${isConflict ? 'is-conflict' : 'is-missing'}`}
      role="status"
      aria-label={label}
      data-testid="calibration-notice-banner"
      title={isConflict
        ? 'This image matches more than one advanced calibration in Project Configuration.'
        : 'Set a calibration in Project Configuration to measure in mm or inches.'}
    >
      {isConflict
        ? 'Calibration conflict — measurements shown in px'
        : 'No calibration — measurements shown in px'}
    </div>
  );
}
