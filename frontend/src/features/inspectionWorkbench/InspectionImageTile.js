import { isFiniteAnnotationBox, isFiniteMeasurementLine } from './inspectionAnnotationGeometry';
import { getExternalOverlayOpacity } from './inspectionAnnotationDisplay';
import { getProjectImageRecord, getInspectionTileFilename, getImageMetadataOverlayLines } from './imageLookup';
import { safeDecodeFilename } from './inspectionUtils';
import { renderAnnotationOverlay, renderTileAnnotationEditingTargets } from './annotationOverlayRendering';
import { AnnotationOverlaySvg } from './AnnotationOverlaySvg';
import { CalibrationNoticeBanner } from './CalibrationNoticeBanner';
import TextFileView from '../../components/TextFileView';
import { isTextFile } from '../../utils/fileKinds';

export function InspectionImageTile({ entry, tabKey, readOnly, isHighlighted = false, selection, tileView, handlers }) {
  const {
    isAllImagesSelection,
    selectedImageRef,
    projectImageLookup,
  } = selection;
  const {
    imageEnabled,
    annotationOpacityMultiplier,
    measurementLinesByImageId,
    boxAnnotationsByImageId,
    tileGeometryDragPreview,
    tileAnnotationPreview,
    selectedAnnotationId,
    annotationDrawToolActive = false,
    deletingOverlayId,
    suppressNextTileClickRef,
    getBoxWithDerivedDimensions,
    getUnitForImage,
    getCalibrationNoticeForImage = () => null,
  } = tileView;
  const {
    setSelectedImageRef,
    updateCropChildSubtitle,
    deleteAnalyzeOverlay,
    handleTileBoxPointerDown,
    handleTileAnnotationPointerMove,
    handleTileBoxPointerUp,
    handleTileBoxPointerCancel,
    handleTileAnnotationPointerDown,
    setFullscreenImageModal,
    startTileAnnotationGeometryDrag,
    handleTileAnnotationGeometryDragMove,
    finishTileAnnotationGeometryDrag,
  } = handlers;
  // The Image Metadata tab shows metadata over a dimmed image. Annotation
  // lines and boxes belong to the View Parts tab: on this tab they are neither
  // drawn nor drawable, so draw tools cannot create shapes that stay hidden.
  const annotationsShown = tabKey !== 'image_metadata';
  const noop = () => {};
  const onTilePointerDown = annotationsShown ? handleTileBoxPointerDown : noop;
  const onTilePointerMove = annotationsShown ? handleTileAnnotationPointerMove : noop;
  const onTilePointerUp = annotationsShown ? handleTileBoxPointerUp : noop;
  const onTilePointerCancel = annotationsShown ? handleTileBoxPointerCancel : noop;
  const onTileAnnotationClick = annotationsShown ? handleTileAnnotationPointerDown : () => false;
                // Accessible names use the image's own label (title/filename),
                // not a value synthesized from user metadata.
                const tileLabel = String(entry.label || entry.filename || entry.imageRef || '');
                const imageRef = String(entry.imageRef || '');
                const isSelectedTileImage = String(selectedImageRef || '') === imageRef;
                const imageRecord = getProjectImageRecord(projectImageLookup, {
                  image_id: entry.imageId,
                  filename: entry.filename || imageRef,
                });
                const imageId = imageRecord?.id ? String(imageRecord.id) : '';
                const baseRecord = entry.overlay
                  ? getProjectImageRecord(projectImageLookup, {
                    image_id: entry.overlayBaseImageId,
                    filename: entry.overlayBaseFilename,
                  })
                  : null;
                const baseImageId = baseRecord?.id ? String(baseRecord.id) : '';
                const imageDisplayName = getInspectionTileFilename(entry, projectImageLookup);
                // Image alt text names the actual image files shown.
                const imageAltName = safeDecodeFilename(imageDisplayName || tileLabel);
                const baseAltName = safeDecodeFilename(
                  baseRecord?.displayName || baseRecord?.filename || entry.overlayBaseFilename || '',
                );
                const isTileImageText = isTextFile(imageRecord);
                const metadataOverlayLines = tabKey === 'image_metadata'
                  ? getImageMetadataOverlayLines(entry, projectImageLookup)
                  : [];
                // Annotations belong to this tile's own image only; they are not
                // shared with overlays or other images of the same view.
                const tileAnnotationSourceImageId = imageId;
	                const tileMeasurementLines = (measurementLinesByImageId[tileAnnotationSourceImageId] || [])
	                  .filter(isFiniteMeasurementLine)
                      .map((line) => (
                        tileGeometryDragPreview?.kind === 'line'
                        && String(tileGeometryDragPreview.imageId || '') === tileAnnotationSourceImageId
                        && String(tileGeometryDragPreview.geometry?.id || '') === String(line.id || '')
                          ? tileGeometryDragPreview.geometry
                          : line
                      ));
		                const tileBoxes = (boxAnnotationsByImageId[tileAnnotationSourceImageId] || [])
		                  .filter(isFiniteAnnotationBox)
		                  .map((box) => (
                        tileGeometryDragPreview?.kind === 'box'
                        && String(tileGeometryDragPreview.imageId || '') === tileAnnotationSourceImageId
                        && String(tileGeometryDragPreview.geometry?.id || '') === String(box.id || '')
                          ? tileGeometryDragPreview.geometry
                          : box
                      ))
		                  .map((box) => getBoxWithDerivedDimensions(box, tileAnnotationSourceImageId));
	                const tilePreviewLines = tileAnnotationPreview?.mode === 'measure' && tileAnnotationPreview.imageId === tileAnnotationSourceImageId
	                  ? [tileAnnotationPreview.line].filter(isFiniteMeasurementLine)
	                  : [];
	                const tilePreviewBoxes = ['box', 'crop'].includes(tileAnnotationPreview?.mode) && tileAnnotationPreview.imageId === tileAnnotationSourceImageId
		                  ? [tileAnnotationPreview.box].filter(isFiniteAnnotationBox).map((box) => getBoxWithDerivedDimensions(box, tileAnnotationSourceImageId))
		                  : [];
                const tileAnnotationUnit = getUnitForImage(tileAnnotationSourceImageId);
                const tileOverlayGeometry = [...tileMeasurementLines, ...tileBoxes, ...tilePreviewLines, ...tilePreviewBoxes][0];
                const tileOverlayWidth = Math.max(1, Number(tileOverlayGeometry?.imageWidth) || 1000);
                const tileOverlayHeight = Math.max(1, Number(tileOverlayGeometry?.imageHeight) || 1000);
                const tileAnnotationOverlay = annotationsShown && (
                  <AnnotationOverlaySvg
                    imageWidth={tileOverlayWidth}
                    imageHeight={tileOverlayHeight}
                    ariaLabel="tile measurement overlay"
                    renderContent={(frame) => (
                      <>
                        {renderAnnotationOverlay({ measurementLines: [...tileMeasurementLines, ...tilePreviewLines], boxes: [...tileBoxes, ...tilePreviewBoxes], fontSize: 30, selectedAnnotationId, opacityMultiplier: annotationOpacityMultiplier, unit: tileAnnotationUnit, frame })}
                        {!readOnly && !annotationDrawToolActive && renderTileAnnotationEditingTargets({
                          measurementLines: tileMeasurementLines,
                          boxes: tileBoxes,
                          selectedAnnotationId,
                          frame,
                          onStartDrag: (event, kind, operation, geometry) => startTileAnnotationGeometryDrag(
                            event,
                            kind,
                            operation,
                            geometry,
                            tileAnnotationSourceImageId,
                          ),
                          onDragMove: handleTileAnnotationGeometryDragMove,
                          onDragFinish: finishTileAnnotationGeometryDrag,
                          onDragCancel: (event) => finishTileAnnotationGeometryDrag(event, { cancel: true }),
                        })}
                      </>
                    )}
                  />
                );
                const tileOverlayOpacity = Math.min(1, annotationOpacityMultiplier * getExternalOverlayOpacity(entry, 1));
                const metadataImageOpacity = tabKey === 'image_metadata' ? 0.5 : 1;
                return (
                  <div
                    key={entry.id}
                    className={`view-cell ${isSelectedTileImage ? 'selected' : ''} ${isHighlighted ? 'inspection-item-highlighted' : ''} ${tabKey === 'image_metadata' ? 'inspection-tile-metadata-mode' : ''}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      setSelectedImageRef(imageRef);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setSelectedImageRef(imageRef);
                      }
                    }}
                  >
                    <div className={`view-cell-title ${entry.cropChild ? 'view-cell-title-crop-child' : ''}`}>
                      <div className="view-cell-title-text">
                        <span aria-label={`Filename ${safeDecodeFilename(imageDisplayName)}`}>
                          {safeDecodeFilename(imageDisplayName)}
                        </span>
                        {entry.aggregatePartLabel && (
                          <small className="inspection-image-part-label">
                            {entry.aggregatePartLabel}
                          </small>
                        )}
                        {entry.overlay && entry.overlaySourceLabel && (
                          <small className="inspection-image-overlay-kind">
                            {entry.overlaySourceLabel}
                          </small>
                        )}
                        {entry.cropChild && (
                          <input
                            type="text"
                            className="view-cell-subtitle-input"
                            aria-label={`Subtitle for ${entry.label || 'crop child image'}`}
                            placeholder="Add subtitle (e.g. Feature 1)"
                            value={entry.cropSubtitle || ''}
                            disabled={readOnly}
                            readOnly={readOnly}
                            onClick={(event) => event.stopPropagation()}
                            onKeyDown={(event) => event.stopPropagation()}
                            onChange={(event) => updateCropChildSubtitle(entry, event.target.value)}
                          />
                        )}
                      </div>
                      {!readOnly && !isAllImagesSelection && entry.overlay && entry.imageId && (
                        <button
                          type="button"
                          className="inspection-overlay-delete"
                          aria-label={`Delete overlay ${tileLabel}`}
                          disabled={deletingOverlayId === String(entry.imageId)}
                          onClick={(event) => {
                            event.stopPropagation();
                            deleteAnalyzeOverlay(entry);
                          }}
                        >
                          ×
                        </button>
                      )}
                    </div>
                    <div className="view-cell-body">
                      {imageId && (
                        <CalibrationNoticeBanner
                          notice={getCalibrationNoticeForImage(imageId)}
                          imageName={safeDecodeFilename(imageDisplayName)}
                        />
                      )}
                      {!imageEnabled ? (
                        <span className="view-cell-empty">Image hidden</span>
                      ) : entry.overlay && imageId && baseImageId ? (
                        <div
                          className="inspection-overlay-composite inspection-image-annotation-surface"
	                          data-testid="inspection-overlay-composite"
	                          onPointerDown={(event) => onTilePointerDown(event, imageId)}
	                          onPointerMove={(event) => onTilePointerMove(event, imageId)}
	                          onPointerUp={(event) => onTilePointerUp(event, imageId)}
	                          onPointerCancel={onTilePointerCancel}
	                          onClick={(event) => {
	                            event.stopPropagation();
	                            if (suppressNextTileClickRef.current) {
	                              suppressNextTileClickRef.current = false;
	                              return;
	                            }
	                            if (onTileAnnotationClick(event, imageId)) return;
	                            setSelectedImageRef(imageRef);
	                            setFullscreenImageModal({
	                              imageId: String(imageId),
	                              baseImageId: String(baseImageId),
                              label: tileLabel,
                              isText: isTileImageText,
                            });
                          }}
                        >
                          <img
                            className="inspection-view-image"
                            src={`/api/images/${encodeURIComponent(String(baseImageId))}/content`}
                            alt={`${baseAltName} source`}
                            loading="lazy"
                            style={tabKey === 'image_metadata' ? { opacity: metadataImageOpacity } : undefined}
                          />
                          {isTileImageText ? (
                            <TextFileView
                              imageId={imageId}
                              className="inspection-view-image-text inspection-overlay-text-panel"
                            />
                          ) : (
                            <img
                              className="inspection-view-image analysis-overlay-image"
                              src={`/api/images/${encodeURIComponent(String(imageId))}/content`}
                              alt={`${imageAltName} overlay`}
                              loading="lazy"
                              style={{ opacity: tileOverlayOpacity * metadataImageOpacity }}
                            />
                          )}
                          {tabKey === 'image_metadata' && metadataOverlayLines.length > 0 && (
                            <div className="inspection-tile-metadata-overlay" aria-label={`Metadata for ${imageDisplayName}`}>
                              {metadataOverlayLines.map(([key, value]) => (
                                <div key={`${key}-${value}`} className="inspection-tile-metadata-row">
                                  <strong>{key}</strong>
                                  <span>{value}</span>
                                </div>
                              ))}
                            </div>
                          )}
	                          {tileAnnotationOverlay}
	                        </div>
	                      ) : imageId ? (
                        <div
                          className="inspection-image-annotation-surface"
	                          onPointerDown={(event) => onTilePointerDown(event, imageId)}
	                          onPointerMove={(event) => onTilePointerMove(event, imageId)}
	                          onPointerUp={(event) => onTilePointerUp(event, imageId)}
	                          onPointerCancel={onTilePointerCancel}
                          onClick={(event) => {
                            event.stopPropagation();
                            if (suppressNextTileClickRef.current) {
                              suppressNextTileClickRef.current = false;
                              return;
                            }
                            if (onTileAnnotationClick(event, imageId)) return;
                            setSelectedImageRef(imageRef);
                            setFullscreenImageModal({ imageId: String(imageId), label: tileLabel, isText: isTileImageText });
                          }}
                        >
                          {isTileImageText ? (
                            <TextFileView imageId={imageId} className="inspection-view-image-text" />
                          ) : (
                            <img
                              className="inspection-view-image"
                              src={`/api/images/${encodeURIComponent(String(imageId))}/content`}
                              alt={`${imageAltName} view`}
                              loading="lazy"
	                              style={entry.overlay || tabKey === 'image_metadata' ? { opacity: entry.overlay ? tileOverlayOpacity * metadataImageOpacity : metadataImageOpacity } : undefined}
	                            />
                          )}
                          {tabKey === 'image_metadata' && metadataOverlayLines.length > 0 && (
                            <div className="inspection-tile-metadata-overlay" aria-label={`Metadata for ${imageDisplayName}`}>
                              {metadataOverlayLines.map(([key, value]) => (
                                <div key={`${key}-${value}`} className="inspection-tile-metadata-row">
                                  <strong>{key}</strong>
                                  <span>{value}</span>
                                </div>
                              ))}
                            </div>
                          )}
	                          {tileAnnotationOverlay}
	                        </div>
                      ) : imageRef ? (
                        <span className="view-cell-empty">Image not found: {safeDecodeFilename(imageRef)}</span>
                      ) : (
                        <span className="view-cell-empty">No image mapped</span>
                      )}
                    </div>
                  </div>
                );
}
