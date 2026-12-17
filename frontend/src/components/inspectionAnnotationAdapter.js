import { MM_PER_INCH } from '../utils/calibration';

const VALID_ANNOTATION_KINDS = new Set(['annotation', 'measurement']);
const DEFAULT_ANNOTATION_COLOR = '#ef4444';

const optionalFiniteNumber = (value) => {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  try {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : null;
  } catch (_) {
    return null;
  }
};

const firstNonBlankString = (...values) => (
  values
    .filter((value) => typeof value === 'string')
    .map((value) => value.trim())
    .find(Boolean)
  || ''
);

function isAnalysisOverlayRef(entry = {}) {
  const metadata = entry?.metadata && typeof entry.metadata === 'object' ? entry.metadata : {};
  const modality = String(entry?.modality || metadata.modality || '').trim().toLowerCase();
  return Boolean(
    entry?.analysisOutput === true
    || entry?.analysis_output === true
    || metadata.analysis_output === true
    || String(entry?.analysis_output || metadata.analysis_output || '').trim().toLowerCase() === 'true'
    || entry?.analysis_source_image_id
    || metadata.analysis_source_image_id
    || entry?.analysis_method_id
    || metadata.analysis_method_id
    || entry?.analysis_method_name
    || metadata.analysis_method_name
    || entry?.analysis_workflow_name
    || metadata.analysis_workflow_name
    || modality === 'analyze-overlay'
  );
}

// Retired 3D segmentation annotations ('vista_segment' kind or a
// geometry.segment payload) may still exist in stored part data. The 2D
// workbench has no surface for them, so they are left out of every list and
// overlay instead of being shown as plain annotations.
const RETIRED_ANNOTATION_KINDS = new Set(['vista_segment']);

export function isRetiredInspectionAnnotation(annotation) {
  if (!annotation || typeof annotation !== 'object') return true;
  const explicit = String(annotation.annotation_kind || '').trim().toLowerCase();
  if (RETIRED_ANNOTATION_KINDS.has(explicit)) return true;
  const geometry = annotation.geometry;
  return Boolean(geometry && typeof geometry === 'object' && geometry.segment);
}

export function filterSupportedInspectionAnnotations(annotations) {
  if (!Array.isArray(annotations)) return [];
  return annotations.filter((annotation) => !isRetiredInspectionAnnotation(annotation));
}

export function getInspectionAnnotationKind(annotation) {
  const explicit = String(annotation?.annotation_kind || '').trim().toLowerCase();
  if (VALID_ANNOTATION_KINDS.has(explicit)) return explicit;
  if (annotation?.geometry?.line || String(annotation?.defect_class || '').trim().toLowerCase() === 'measurement') {
    return 'measurement';
  }
  return 'annotation';
}

export function getInspectionAnnotationTypeLabel(annotation) {
  const defectClass = String(annotation?.defect_class || '').trim();
  if (defectClass) return defectClass;
  if (annotation?.geometry?.line) return 'Measurement';
  if (annotation?.geometry?.box || annotation?.bbox) return 'Bounding Box';
  return 'Annotation';
}

const normalizeDisplayUnit = (unit) => (unit === 'inches' ? 'inches' : 'mm');

const formatCalibratedLength = (mmValue, unit) => (
  unit === 'inches'
    ? `${(mmValue / MM_PER_INCH).toFixed(3)}"`
    : `${mmValue.toFixed(2)} mm`
);

// `unit` is the calibration unit for the annotation's image ('mm' | 'inches').
// Calibrated values are stored in millimetres and converted for display only.
export function getInspectionAnnotationDisplayName(annotation, { unit = 'mm' } = {}) {
  const displayUnit = normalizeDisplayUnit(unit);
  const measurements = annotation?.measurements && typeof annotation.measurements === 'object'
    ? annotation.measurements
    : {};
  const lengthMm = optionalFiniteNumber(measurements.length_mm);
  if (lengthMm !== null) return formatCalibratedLength(lengthMm, displayUnit);
  const lengthPx = optionalFiniteNumber(measurements.length_px);
  if (lengthPx !== null) return `${lengthPx.toFixed(1)} px`;

  const widthMm = optionalFiniteNumber(measurements.width_mm);
  const heightMm = optionalFiniteNumber(measurements.height_mm);
  if (widthMm > 0 && heightMm > 0) {
    return displayUnit === 'inches'
      ? `${formatCalibratedLength(widthMm, displayUnit)} x ${formatCalibratedLength(heightMm, displayUnit)}`
      : `${widthMm.toFixed(2)} x ${heightMm.toFixed(2)} mm`;
  }
  const widthMeasurementPx = optionalFiniteNumber(measurements.width_px);
  const heightMeasurementPx = optionalFiniteNumber(measurements.height_px);
  if (widthMeasurementPx > 0 && heightMeasurementPx > 0) {
    return `${widthMeasurementPx.toFixed(1)} x ${heightMeasurementPx.toFixed(1)} px`;
  }

  const comment = String(annotation?.comment || '').trim();
  if (comment) return comment;

  const bboxWidth = optionalFiniteNumber(annotation?.bbox?.width);
  const bboxHeight = optionalFiniteNumber(annotation?.bbox?.height);
  if (bboxWidth > 0 && bboxHeight > 0) {
    return `${bboxWidth.toFixed(1)} x ${bboxHeight.toFixed(1)} px`;
  }

  const firstMeasurement = Object.entries(measurements).find(([, value]) => (
    (typeof value === 'string' && value.trim())
    || optionalFiniteNumber(value) !== null
  ));
  if (firstMeasurement) {
    const [label, value] = firstMeasurement;
    return `${label}: ${value}`;
  }

  return firstNonBlankString(annotation?.defect_class, 'Annotation');
}

export function annotationToInspectionItem(annotation, { unit = 'mm' } = {}) {
  const kind = getInspectionAnnotationKind(annotation);
  const id = String(annotation?.id || '');
  const label = firstNonBlankString(annotation?.comment, annotation?.defect_class, 'Annotation');
  return {
    key: `annotation:${id}`,
    id,
    kind,
    label,
    typeLabel: getInspectionAnnotationTypeLabel(annotation),
    displayName: getInspectionAnnotationDisplayName(annotation, { unit }),
    visible: annotation?.hidden !== true,
    color: String(annotation?.metadata?.annotation_color || annotation?.metadata?.measurement_color || DEFAULT_ANNOTATION_COLOR),
    source: { resource: 'annotation', resourceId: id },
    annotation,
  };
}

export function overlayRefToInspectionItem(entry) {
  const resourceId = String(entry?.imageId || entry?.imageRef || entry?.filename || '').trim();
  if (!entry?.overlay || !resourceId) return null;
  const label = firstNonBlankString(entry.label, entry.filename, entry.imageRef, 'Assigned overlay');
  const color = String(entry.color || entry.overlay_color || entry.metadata?.overlay_color || '#a78bfa');
  const analysisOverlay = isAnalysisOverlayRef(entry);
  return {
    key: `overlay:${resourceId}`,
    id: `overlay:${resourceId}`,
    kind: 'external_overlay',
    label,
    typeLabel: analysisOverlay ? 'Analysis overlay' : 'External overlay',
    displayName: `${analysisOverlay ? 'Analysis' : 'External'}: ${label}`,
    visible: entry.hidden !== true,
    color,
    source: { resource: 'source_image', resourceId },
    overlay: entry,
  };
}

export function buildInspectionAnnotationItems(annotations = [], imageRefs = [], { getUnitForAnnotation } = {}) {
  const annotationKeyOccurrences = new Map();
  const usedAnnotationKeys = new Set();
  const items = filterSupportedInspectionAnnotations(annotations).map((annotation) => {
    const unit = typeof getUnitForAnnotation === 'function' ? getUnitForAnnotation(annotation) : 'mm';
    const item = annotationToInspectionItem(annotation, { unit });
    const baseKey = item.id ? item.key : 'annotation:<missing>';
    let occurrence = (annotationKeyOccurrences.get(baseKey) || 0) + 1;
    annotationKeyOccurrences.set(baseKey, occurrence);
    let key = item.id && occurrence === 1 ? baseKey : `${baseKey}::${occurrence}`;
    while (usedAnnotationKeys.has(key)) {
      occurrence += 1;
      annotationKeyOccurrences.set(baseKey, occurrence);
      key = `${baseKey}::${occurrence}`;
    }
    usedAnnotationKeys.add(key);
    return key === item.key ? item : { ...item, key };
  });
  const seenOverlayKeys = new Set();
  (Array.isArray(imageRefs) ? imageRefs : []).forEach((entry) => {
    const item = overlayRefToInspectionItem(entry);
    if (!item || seenOverlayKeys.has(item.key)) return;
    seenOverlayKeys.add(item.key);
    items.push(item);
  });
  return items;
}
