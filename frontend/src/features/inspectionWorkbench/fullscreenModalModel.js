import { getAnnotationBoxHeightLabel, getAnnotationBoxWidthLabel, getMeasurementLineLabel, isFiniteAnnotationBox, isFiniteMeasurementLine } from './inspectionAnnotationGeometry';
import { getAnnotationListType } from './annotationListHelpers';
import { isInspectionItemForImageEntry } from './partImageRefs';

// Identity of the image shown fullscreen and where its annotations live.
function resolveFullscreenIdentity(ctx) {
  const {
    fullscreenImageModal,
    fullscreenBackingImageId,
    projectImageLookup,
    getAnnotationSourceImageIdForImage,
  } = ctx;
    const fullscreenImageId = fullscreenBackingImageId;
    const fullscreenAnnotationSourceImageId = getAnnotationSourceImageIdForImage(fullscreenImageId);
    const fullscreenAnnotationLookupKey = fullscreenAnnotationSourceImageId;
    // The base image is only a visual backdrop for an overlay; annotations
    // stay keyed to the overlay's own image id.
    const fullscreenBaseImageId = String(fullscreenImageModal.baseImageId || '');
    const fullscreenImageRecord = projectImageLookup[fullscreenImageId] || {};
  return {
    fullscreenImageId,
    fullscreenAnnotationSourceImageId,
    fullscreenAnnotationLookupKey,
    fullscreenBaseImageId,
    fullscreenImageRecord,
  };
}

// Saved, drag-previewed, and draft geometry drawn on the fullscreen image.
function buildFullscreenGeometry(ctx) {
  const {
    fullscreenImageId,
    fullscreenAnnotationSourceImageId,
    fullscreenAnnotationLookupKey,
    fullscreenMeasurements,
    fullscreenGeometryDragPreview,
    fullscreenAnnotationPreview,
    annotationsVisible,
    inspectionAnnotationItems,
    measurementLinesByImageId,
    boxAnnotationsByImageId,
    getBoxWithDerivedDimensions,
  } = ctx;
	    const fullscreenExternalOverlayItem = inspectionAnnotationItems.find((item) => (
	      item.kind === 'external_overlay'
	      && [
	        item.source?.resourceId,
	        item.overlay?.imageId,
	        item.overlay?.imageRef,
	        item.overlay?.filename,
	      ].some((identity) => String(identity || '') === fullscreenImageId)
	    ));
	    const fullscreenExternalOverlayVisible = !fullscreenExternalOverlayItem
	      || (annotationsVisible && fullscreenExternalOverlayItem.visible !== false);
	    const fullscreenMeasurementLines = [
	      ...(measurementLinesByImageId[fullscreenAnnotationSourceImageId] || []),
	      ...fullscreenMeasurements.filter((line) => String(line.imageId || '') === String(fullscreenAnnotationLookupKey || '')),
	    ].filter(isFiniteMeasurementLine);
	    const fullscreenBoxAnnotations = (boxAnnotationsByImageId[fullscreenAnnotationSourceImageId] || [])
	      .filter(isFiniteAnnotationBox)
	      .map((box) => getBoxWithDerivedDimensions(box, fullscreenAnnotationSourceImageId));
	    const renderedFullscreenMeasurementLines = fullscreenMeasurementLines.map((line) => (
	      fullscreenGeometryDragPreview?.kind === 'line'
	      && String(fullscreenGeometryDragPreview.geometry?.id) === String(line.id)
	        ? fullscreenGeometryDragPreview.geometry
	        : line
	    ));
	    const renderedFullscreenBoxAnnotations = fullscreenBoxAnnotations.map((box) => (
	      fullscreenGeometryDragPreview?.kind === 'box'
	      && String(fullscreenGeometryDragPreview.geometry?.id) === String(box.id)
	        ? fullscreenGeometryDragPreview.geometry
	        : box
	    ));
	    const fullscreenPreviewLines = fullscreenAnnotationPreview?.mode === 'measure'
	      ? [fullscreenAnnotationPreview.line].filter(isFiniteMeasurementLine)
	      : [];
	    const fullscreenPreviewBoxes = ['box', 'crop'].includes(fullscreenAnnotationPreview?.mode)
	      ? [fullscreenAnnotationPreview.box].filter(isFiniteAnnotationBox).map((box) => getBoxWithDerivedDimensions(box, fullscreenAnnotationSourceImageId))
	      : [];
  return {
    fullscreenExternalOverlayItem,
    fullscreenExternalOverlayVisible,
    fullscreenMeasurementLines,
    fullscreenBoxAnnotations,
    renderedFullscreenMeasurementLines,
    renderedFullscreenBoxAnnotations,
    fullscreenPreviewLines,
    fullscreenPreviewBoxes,
  };
}

// Rows for the fullscreen annotation side list.
function buildFullscreenAnnotationItems(ctx) {
  const {
    renderedFullscreenMeasurementLines,
    renderedFullscreenBoxAnnotations,
    inspectionAnnotationItems,
    fullscreenAnnotationSourceImageId,
    fullscreenImageId,
    fullscreenBaseImageId,
    projectImageLookup,
    getUnitForImage = () => 'mm',
  } = ctx;
	    const fullscreenAnnotationUnit = getUnitForImage(fullscreenAnnotationSourceImageId);
	    const fullscreenInspectionItemById = new Map(
	      inspectionAnnotationItems.map((item) => [String(item.id), item]),
	    );
	    const fullscreenGeometryItems = [
	      ...renderedFullscreenMeasurementLines.map((line, index) => ({
	        ...line,
	        annotationType: 'measurement',
	        title: line.name || `Measurement ${index + 1}`,
	        summary: getMeasurementLineLabel(line, fullscreenAnnotationUnit),
	        inspectionItem: fullscreenInspectionItemById.get(String(line.id)),
	      })),
	      ...renderedFullscreenBoxAnnotations.map((box, index) => ({
	        ...box,
	        annotationType: 'box',
	        title: box.name || `Box ${index + 1}`,
	        summary: `${getAnnotationBoxWidthLabel(box, fullscreenAnnotationUnit)} • ${getAnnotationBoxHeightLabel(box, fullscreenAnnotationUnit)}`,
	        inspectionItem: fullscreenInspectionItemById.get(String(box.id)),
	      })),
	    ];
	    const fullscreenGeometryIds = new Set(fullscreenGeometryItems.map((item) => String(item.id)));
	    // Only list items for the opened image (and its base image for overlays).
	    const fullscreenImageEntries = [fullscreenImageId, fullscreenAnnotationSourceImageId, fullscreenBaseImageId]
	      .filter(Boolean)
	      .map((imageId) => ({ imageId }));
	    const fullscreenUnifiedItems = inspectionAnnotationItems
	      .filter((item) => !fullscreenGeometryIds.has(String(item.id)))
	      .filter((item) => fullscreenImageEntries.some(
	        (entry) => isInspectionItemForImageEntry(item, entry, projectImageLookup),
	      ))
	      .map((item) => ({
	        id: item.id,
	        annotationType: item.kind,
	        title: item.kind === 'external_overlay' ? `External: ${item.label}` : item.label,
	        summary: item.kind === 'external_overlay'
	          ? 'Assigned external image'
	          : getAnnotationListType(item.annotation),
	        color: item.color,
	        inspectionItem: item,
	      }));
	    const fullscreenAnnotationItems = [...fullscreenGeometryItems, ...fullscreenUnifiedItems];
  return {
    fullscreenInspectionItemById,
    fullscreenGeometryItems,
    fullscreenGeometryIds,
    fullscreenUnifiedItems,
    fullscreenAnnotationItems,
    fullscreenAnnotationUnit,
  };
}

// Overlay sizing for the fullscreen annotation layer.
function buildFullscreenOverlayLayout(ctx) {
  const {
    renderedFullscreenMeasurementLines,
    renderedFullscreenBoxAnnotations,
    fullscreenPreviewLines,
    fullscreenPreviewBoxes,
  } = ctx;
  const fullscreenOverlayGeometry = [
    ...renderedFullscreenMeasurementLines,
    ...renderedFullscreenBoxAnnotations,
    ...fullscreenPreviewLines,
    ...fullscreenPreviewBoxes,
  ][0];
  const fullscreenOverlayWidth = Math.max(1, Number(fullscreenOverlayGeometry?.imageWidth) || 1000);
  const fullscreenOverlayHeight = Math.max(1, Number(fullscreenOverlayGeometry?.imageHeight) || 1000);
  return {
    fullscreenOverlayGeometry,
    fullscreenOverlayWidth,
    fullscreenOverlayHeight,
    fullscreenOverlayViewBox: `0 0 ${fullscreenOverlayWidth} ${fullscreenOverlayHeight}`,
  };
}

// Pure derivation of everything the fullscreen image modal renders. Takes the
// flattened panel state and returns it extended with the derived values.
export function buildFullscreenModalModel(input) {
  const ctx = { ...input };
  Object.assign(ctx, resolveFullscreenIdentity(ctx));
  Object.assign(ctx, buildFullscreenGeometry(ctx));
  Object.assign(ctx, buildFullscreenAnnotationItems(ctx));
  ctx.fullscreenShowsExternalOverlay = Boolean(ctx.fullscreenBaseImageId && ctx.fullscreenExternalOverlayVisible);
  Object.assign(ctx, buildFullscreenOverlayLayout(ctx));
  return ctx;
}
