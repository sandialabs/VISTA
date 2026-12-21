import { renderAnnotationOverlay } from './annotationOverlayRendering';
import { FullscreenBoxHandles, FullscreenMeasurementLines } from './FullscreenAnnotationHandles';
import { AnnotationOverlaySvg } from './AnnotationOverlaySvg';

export function FullscreenAnnotationOverlay({ readOnly, model, tools, display, annotations, fullscreenHandlers }) {
  const {
    renderedFullscreenBoxAnnotations,
    fullscreenPreviewBoxes,
    fullscreenOverlayWidth,
    fullscreenOverlayHeight,
    fullscreenAnnotationUnit,
  } = model;
  const {
    annotationOpacityMultiplier,
  } = display;
  const {
    selectedAnnotationId,
  } = annotations;
  return (
    <AnnotationOverlaySvg
      className="inspection-fullscreen-measurement-overlay"
      imageWidth={fullscreenOverlayWidth}
      imageHeight={fullscreenOverlayHeight}
      ariaLabel="fullscreen measurement overlay"
      renderContent={(frame) => (
        <>
          <FullscreenMeasurementLines
            readOnly={readOnly}
            model={model}
            tools={tools}
            display={display}
            fullscreenHandlers={fullscreenHandlers}
            frame={frame}
          />
          {renderAnnotationOverlay({ measurementLines: [], boxes: [...renderedFullscreenBoxAnnotations, ...fullscreenPreviewBoxes], fontSize: 20, selectedAnnotationId, opacityMultiplier: annotationOpacityMultiplier, unit: fullscreenAnnotationUnit, frame })}
          <FullscreenBoxHandles
            readOnly={readOnly}
            model={model}
            tools={tools}
            fullscreenHandlers={fullscreenHandlers}
            frame={frame}
          />
        </>
      )}
    />
  );
}
