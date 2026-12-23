import { buildFullscreenModalModel } from './fullscreenModalModel';
import { FullscreenModalHeader } from './FullscreenModalHeader';
import { FullscreenImageStage } from './FullscreenImageStage';
import { FullscreenAnnotationList } from './FullscreenAnnotationList';
import { CalibrationNoticeBanner } from './CalibrationNoticeBanner';
import { ImageClassLabels } from './ImageClassLabels';

export function FullscreenImageModal({ readOnly, modal, tools, display, annotations, tileView, selection, fullscreenHandlers, handlers }) {
  if (!modal.fullscreenBackingImageId) return null;
  const model = buildFullscreenModalModel({
    ...selection,
    ...tileView,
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
  const calibrationNotice = getCalibrationNoticeForImage(model.fullscreenAnnotationSourceImageId);
  const imageClasses = tileView?.imageClasses;
  const showImageClasses = Boolean(imageClasses?.enabled);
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
