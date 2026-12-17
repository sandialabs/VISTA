import { buildFullscreenModalModel } from './fullscreenModalModel';
import { FullscreenModalHeader } from './FullscreenModalHeader';
import { FullscreenImageStage } from './FullscreenImageStage';
import { FullscreenAnnotationList } from './FullscreenAnnotationList';
import { CalibrationNoticeBanner } from './CalibrationNoticeBanner';
import { ImageClassLabels } from './ImageClassLabels';

export function FullscreenImageModal({ readOnly, projectType, modal, tools, display, annotations, navigation, volume, tileView, selection, fullscreenHandlers, handlers }) {
  if (!modal.fullscreenBackingImageId) return null;
  const model = buildFullscreenModalModel({
    ...selection,
    ...tileView,
    ...navigation,
    ...volume,
    ...display,
    ...annotations,
    ...modal,
    ...tools,
    ...handlers,
    ...fullscreenHandlers,
  });
  const {
    closeFullscreenImageModal,
    getCalibrationNoticeForImage = () => null,
  } = fullscreenHandlers;
  // 3D (MPR) slices are measured against volume geometry, not project calibration.
  const calibrationNotice = model.isMprFullscreen
    ? null
    : getCalibrationNoticeForImage(model.fullscreenAnnotationSourceImageId);
  // Whole-image labels apply to real images, not MPR slices.
  const imageClasses = tileView?.imageClasses;
  const showImageClasses = Boolean(imageClasses?.enabled) && modal.fullscreenImageModal?.sourceKind !== 'mpr';
  return (
      <div className="modal inspection-fullscreen-modal" style={{ display: 'flex' }} onClick={closeFullscreenImageModal}>
        <div className="modal-content inspection-fullscreen-modal-content" onClick={(event) => event.stopPropagation()}>
          <FullscreenModalHeader
            readOnly={readOnly}
            model={model}
            modal={modal}
            tools={tools}
            display={display}
            fullscreenHandlers={fullscreenHandlers}
            handlers={handlers}
          />
          <CalibrationNoticeBanner
            notice={calibrationNotice}
            imageName={modal.fullscreenImageModal?.label || ''}
            variant="fullscreen"
          />
	          <div className="inspection-fullscreen-stage">
            <div className="inspection-fullscreen-workspace">
              <FullscreenImageStage
                readOnly={readOnly}
                model={model}
                modal={modal}
                tools={tools}
                display={display}
                annotations={annotations}
                navigation={navigation}
                volume={volume}
                fullscreenHandlers={fullscreenHandlers}
              />
              <div className="inspection-fullscreen-sidebar">
                {showImageClasses && (
                  <ImageClassLabels
                    imageId={modal.fullscreenBackingImageId}
                    imageLabel={String(modal.fullscreenImageModal?.label || '')}
                    imageClasses={imageClasses}
                  />
                )}
                <FullscreenAnnotationList
                  readOnly={readOnly}
                  projectType={projectType}
                  model={model}
                  tools={tools}
                  annotations={annotations}
                  fullscreenHandlers={fullscreenHandlers}
                  handlers={handlers}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
  );
}
