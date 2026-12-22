import { stopMiddleMouseDefault } from './inspectionUtils';
import { FullscreenAnnotationOverlay } from './FullscreenAnnotationOverlay';
import TextFileView from '../../components/TextFileView';
import useNonPassiveWheel from '../../utils/useNonPassiveWheel';

// Class name and pointer handlers for the fullscreen image surface.
function buildFullscreenSurface({ model, modal, tools, display, fullscreenHandlers }) {
  const {
    fullscreenShowsExternalOverlay,
  } = model;
  const {
    fullscreenImageModal,
    fullscreenImageRef,
    fullscreenPanDragRef,
  } = modal;
  const {
    fullscreenMeasureActive,
    fullscreenBoxActive,
    fullscreenCropActive,
    fullscreenEditingEndpoint,
    fullscreenEditingBoxCorner,
    annotationDraftsRef,
  } = tools;
  const {
    annotationOpacityMultiplier,
  } = display;
  const {
    handleFullscreenMeasurePointerDown,
    handleFullscreenBoxPointerDown,
    handleFullscreenMeasurePointerUp,
    handleFullscreenBoxPointerUp,
    handleFullscreenBoxPointerCancel,
    cancelAnnotationDraft,
  } = fullscreenHandlers;
	    const fullscreenSurfaceClassName = `inspection-fullscreen-image ${fullscreenShowsExternalOverlay ? 'analysis-overlay-image' : ''} ${fullscreenMeasureActive || fullscreenBoxActive || fullscreenCropActive || fullscreenEditingEndpoint || fullscreenEditingBoxCorner ? 'measurement-active' : ''}`;
	    const fullscreenSurfaceProps = {
	      ref: fullscreenImageRef,
	      className: fullscreenSurfaceClassName,
	      style: fullscreenShowsExternalOverlay
	        ? { opacity: annotationOpacityMultiplier }
	        : undefined,
	      'aria-label': `${fullscreenImageModal.label} fullscreen`,
	      onMouseDown: (event) => {
	        handleFullscreenMeasurePointerDown(event);
	        handleFullscreenBoxPointerDown(event);
	      },
	      onMouseUp: (event) => {
	        handleFullscreenMeasurePointerUp(event);
	        handleFullscreenBoxPointerUp(event);
	      },
	      onMouseLeave: (event) => {
	        handleFullscreenBoxPointerCancel(event);
	        if (!fullscreenPanDragRef.current && fullscreenMeasureActive && annotationDraftsRef.current.fullscreen.measure) {
	          cancelAnnotationDraft('fullscreen', ['measure', 'preview']);
	        }
	      },
	      onClick: (event) => {
	        // Measurements are drawn by press-drag-release (mousedown/mouseup); the
	        // click that follows must not start or commit a second line.
	        if (fullscreenEditingEndpoint?.lineId || fullscreenEditingBoxCorner?.boxId) {
	          handleFullscreenMeasurePointerDown(event);
	        }
	      },
	    };
  return { fullscreenSurfaceClassName, fullscreenSurfaceProps };
}

export function FullscreenImageStage({ readOnly, model, modal, tools, display, annotations, fullscreenHandlers }) {
  const {
    fullscreenImageId,
    fullscreenBaseImageId,
    renderedFullscreenMeasurementLines,
    renderedFullscreenBoxAnnotations,
    fullscreenShowsExternalOverlay,
  } = model;
  const {
    fullscreenImageModal,
    fullscreenImageZoom,
    fullscreenImagePanning,
  } = modal;
  const {
    handleFullscreenImageWheel,
    handleFullscreenPanMouseDown,
    handleFullscreenImagePointerMove,
    handleFullscreenPanMouseUp,
  } = fullscreenHandlers;
  const { fullscreenSurfaceProps } = buildFullscreenSurface({ model, modal, tools, display, fullscreenHandlers });
  const fullscreenFrameWheelRef = useNonPassiveWheel(handleFullscreenImageWheel);
  return (
              <div
	                className={`inspection-fullscreen-image-frame ${fullscreenImageZoom.scale > 1 ? 'zoomed' : ''} ${fullscreenImagePanning ? 'panning' : ''}`}
	                onMouseDown={handleFullscreenPanMouseDown}
	                onMouseMove={(event) => handleFullscreenImagePointerMove(event, renderedFullscreenMeasurementLines, renderedFullscreenBoxAnnotations)}
	                onMouseUp={handleFullscreenPanMouseUp}
	                onAuxClick={stopMiddleMouseDefault}
	                onMouseLeave={() => {
	                  handleFullscreenPanMouseUp();
	                }}
                ref={fullscreenFrameWheelRef}
              >
                <div
                  className="inspection-fullscreen-image-zoom-layer"
	                  style={{
	                    transform: `translate(${fullscreenImageZoom.panX || 0}px, ${fullscreenImageZoom.panY || 0}px) scale(${fullscreenImageZoom.scale})`,
	                    transformOrigin: `${fullscreenImageZoom.originX}% ${fullscreenImageZoom.originY}%`,
	                  }}
                >
                  {fullscreenShowsExternalOverlay && (
                    <img
                      src={`/api/images/${encodeURIComponent(fullscreenBaseImageId)}/content`}
                      alt={`${fullscreenImageModal.label} source fullscreen`}
                      className="inspection-fullscreen-image"
                    />
                  )}
                  {fullscreenImageModal.isText ? (
                    <TextFileView imageId={fullscreenImageId} className="inspection-fullscreen-text" />
                  ) : (
                    <img
                      {...fullscreenSurfaceProps}
                      src={`/api/images/${encodeURIComponent(
                        fullscreenShowsExternalOverlay ? fullscreenImageId : (fullscreenBaseImageId || fullscreenImageId),
                      )}/content`}
                      alt={`${fullscreenImageModal.label} fullscreen`}
		                />
                  )}
                <FullscreenAnnotationOverlay
                  readOnly={readOnly}
                  model={model}
                  modal={modal}
                  tools={tools}
                  display={display}
                  annotations={annotations}
                  fullscreenHandlers={fullscreenHandlers}
                />
	                </div>

              </div>
  );
}
