import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { buildWorkflow, imageIdFor } from '../../../features/analyzeWorkbench/workflowSerialization';
import { imageLabel } from '../../../features/analyzeWorkbench/inputSelectionHelpers';
import {
  ALIGN_METHOD_ID,
  CROP_METHOD_ID,
  IMAGE_TOOL_LABELS,
} from '../../../features/analyzeWorkbench/imageTools/imageToolMethods';
import {
  cropBoxToRect,
  rectToCropBox,
} from '../../../features/analyzeWorkbench/imageTools/boxGeometry';
import useBlockPreview, { previewImageSrc } from '../../../features/analyzeWorkbench/imageTools/useBlockPreview';
import BoxCanvas from './BoxCanvas';
import { AlignSettings } from './ImageToolSettings';
import CropSettings from './CropSettings';
import { cropBoxEdit, cropForImage } from '../../../features/analyzeWorkbench/imageTools/cropBoxes';
import ResizeSettings from './ResizeSettings';
import './imageTools.css';

function PreviewImage({ image, label, testId }) {
  if (!image) return null;
  return <img className="analyze-tool-preview-image" src={previewImageSrc(image)} alt={label} data-testid={testId} />;
}

function IncomingPane({ methodId, imageId, preview, parameters, onChangeParameter, isReference, selectedBox, onSelectBox }) {
  const input = preview.input;
  if (!input) {
    return <p className="muted">{preview.loading ? 'Loading incoming image...' : 'No incoming image.'}</p>;
  }
  const src = previewImageSrc(input);
  const label = 'Incoming image';
  if (methodId === CROP_METHOD_ID) {
    // The default box is drawn dashed; editing it changes it for every image
    // that uses it. An image set to "No crop" shows no box and cannot draw.
    const { box, source } = cropForImage(parameters, imageId);
    const rect = cropBoxToRect(box);
    return (
      <BoxCanvas
        src={src}
        width={input.width}
        height={input.height}
        label={label}
        boxLabel={source === 'override' ? "This image's crop box" : 'Default crop box'}
        boxClassName={source === 'override' ? 'own' : 'default'}
        editable={source !== 'no_crop'}
        boxes={rect ? [rect] : []}
        selectedIndex={rect ? 0 : -1}
        onChange={(boxes) => onChangeParameter(
          ...cropBoxEdit(parameters, imageId, boxes.length ? rectToCropBox(boxes[0]) : null),
        )}
      />
    );
  }
  if (methodId === ALIGN_METHOD_ID) {
    const boxes = Array.isArray(parameters.feature_boxes) ? parameters.feature_boxes : [];
    return (
      <>
        <BoxCanvas
          src={src}
          width={input.width}
          height={input.height}
          label={label}
          boxLabel="Alignment box"
          boxes={isReference ? boxes : []}
          multiple
          editable={isReference}
          selectedIndex={selectedBox}
          onSelect={onSelectBox}
          onChange={(next) => onChangeParameter('feature_boxes', next)}
        />
        {!isReference && (
          <p className="muted">Alignment boxes are placed on the reference image. Use &quot;Show reference&quot; to edit them.</p>
        )}
      </>
    );
  }
  return <PreviewImage image={input} label={label} testId="analyze-tool-incoming-image" />;
}

/**
 * Editor for the Align, Crop and Resize blocks: the block's incoming image,
 * a preview of what it sends to the next block, and image navigation.
 */
function ImageToolModal({ projectId, node, nodes, methodById, inputSource, images, exampleImageId, onChangeParameter, onClose }) {
  const methodId = node.method_id;
  const toolName = IMAGE_TOOL_LABELS[methodId] || node.label;
  const parameters = node.parameters || {};
  const imageIds = useMemo(() => images.map((image) => String(imageIdFor(image))), [images]);
  const referenceId = String(parameters.reference_image_id || exampleImageId || '');
  const [imageIndex, setImageIndex] = useState(() => Math.max(0, imageIds.indexOf(String(exampleImageId))));
  const [selectedBox, setSelectedBox] = useState(-1);
  const backdropPressed = useRef(false);
  const imageId = imageIds[Math.min(imageIndex, imageIds.length - 1)] || '';
  const isReference = Boolean(imageId) && imageId === referenceId;

  const workflow = useMemo(() => buildWorkflow({
    nodes,
    inputSource,
    selectedImageIds: imageId ? [imageId] : [],
    exampleImageId,
    runScope: 'all',
    methodById,
  }), [exampleImageId, imageId, inputSource, methodById, nodes]);
  const preview = useBlockPreview({ projectId, workflow, nodeId: node.id, imageId });

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const step = (delta) => {
    setSelectedBox(-1);
    setImageIndex((current) => (current + delta + imageIds.length) % imageIds.length);
  };
  const currentImage = images[imageIds.indexOf(imageId)];
  // Only this block failing on this image gets the tool prefix; invalid
  // settings, upstream failures and request errors are shown as they are.
  const failedHere = preview.failureKind === 'image' && preview.failedNodeId === node.id;
  const imageSize = preview.input ? { width: preview.input.width, height: preview.input.height } : null;
  const settingsProps = { parameters, onChange: onChangeParameter, imageSize };

  return createPortal(
    <div
      className="modal-backdrop analyze-tool-backdrop"
      role="presentation"
      // Close only on a full click on the backdrop: closing on mousedown let the
      // click land on whatever was under the tool (for example its Open button,
      // which reopened it), and a drag that ends outside should not close it.
      onMouseDown={(event) => {
        backdropPressed.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (backdropPressed.current && event.target === event.currentTarget) onClose();
        backdropPressed.current = false;
      }}
    >
      <section className="modal-content analyze-tool-modal" role="dialog" aria-modal="true" aria-label={`${toolName} tool`}>
        <div className="modal-header">
          <div>
            <p className="analyze-eyebrow">Tool settings</p>
            <h3>{`${toolName} tool: ${node.label}`}</h3>
          </div>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label={`Close ${toolName} tool`}>&times;</button>
        </div>
        <div className="analyze-tool-nav" aria-label="Image navigation">
          <button type="button" className="btn btn-secondary" aria-label="Previous image" disabled={imageIds.length < 2} onClick={() => step(-1)}>
            &larr;
          </button>
          <span data-testid="analyze-tool-image-position">
            {imageIds.length
              ? `Image ${imageIds.indexOf(imageId) + 1} of ${imageIds.length}: ${currentImage ? imageLabel(currentImage) : imageId}`
              : 'No input images'}
          </span>
          <button type="button" className="btn btn-secondary" aria-label="Next image" disabled={imageIds.length < 2} onClick={() => step(1)}>
            &rarr;
          </button>
          {methodId === ALIGN_METHOD_ID && (
            <span className="analyze-tool-reference-actions">
              {isReference
                ? <span className="analyze-tool-badge">This is the reference image</span>
                : (
                  <>
                    <button type="button" className="btn btn-small btn-secondary" disabled={!imageIds.includes(referenceId)} onClick={() => setImageIndex(imageIds.indexOf(referenceId))}>
                      Show reference
                    </button>
                    <button type="button" className="btn btn-small btn-secondary" disabled={!imageId} onClick={() => onChangeParameter('reference_image_id', imageId)}>
                      Use this image as reference
                    </button>
                  </>
                )}
            </span>
          )}
        </div>
        <div className="analyze-tool-body">
          <figure className="analyze-tool-pane">
            <figcaption>Incoming image</figcaption>
            <IncomingPane
              methodId={methodId}
              imageId={imageId}
              preview={preview}
              parameters={parameters}
              onChangeParameter={onChangeParameter}
              isReference={isReference}
              selectedBox={selectedBox}
              onSelectBox={setSelectedBox}
            />
          </figure>
          <figure className="analyze-tool-pane">
            <figcaption>
              {`${toolName} preview (sent to the next block)`}
              {preview.loading && <span className="muted"> Updating...</span>}
            </figcaption>
            {preview.error && (
              <div className="alert alert-error" role="alert" data-testid="analyze-tool-error">
                {failedHere ? `${toolName} failed on this image: ${preview.error}` : preview.error}
              </div>
            )}
            {/* Over the preview image the warning floats on its bottom edge, so
                the image stays level with the incoming pane. */}
            <div className={`analyze-tool-preview-frame${preview.output ? ' has-image' : ''}`}>
              <PreviewImage image={preview.output} label={`${toolName} preview`} testId="analyze-tool-output-image" />
              {preview.warning && (
                <div className="alert alert-warning analyze-tool-warning" role="status" data-testid="analyze-tool-warning">
                  {(!preview.failedNodeId || preview.failedNodeId === node.id)
                    ? `${toolName} failed on this image: ${preview.warning}`
                    : preview.warning}
                </div>
              )}
            </div>
            {preview.output && (
              <p className="muted">{`${preview.output.width} x ${preview.output.height} px`}</p>
            )}
          </figure>
          <aside className="analyze-tool-settings" aria-label={`${toolName} settings`}>
            {methodId === ALIGN_METHOD_ID && (
              <AlignSettings {...settingsProps} images={images} exampleImageId={exampleImageId} selectedBox={selectedBox} onSelectBox={setSelectedBox} />
            )}
            {methodId === CROP_METHOD_ID && <CropSettings {...settingsProps} imageId={imageId} imageIds={imageIds} />}
            {methodId !== ALIGN_METHOD_ID && methodId !== CROP_METHOD_ID && <ResizeSettings {...settingsProps} imageId={imageId} imageIds={imageIds} />}
          </aside>
        </div>
      </section>
    </div>,
    document.body,
  );
}

export default ImageToolModal;
