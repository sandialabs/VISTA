import React, { useEffect, useState } from 'react';
import { imageIdFor } from '../../features/analyzeWorkbench/workflowSerialization';
import { imageLabel } from '../../features/analyzeWorkbench/inputSelectionHelpers';
import { imageSelectionFields } from '../../features/analyzeWorkbench/imageSelectionQuery';

const PREVIEW_SIZE = 640;
const MAX_DETAIL_FIELDS = 14;

function previewUrl(imageId) {
  return `/api/images/${encodeURIComponent(imageId)}/thumbnail?width=${PREVIEW_SIZE}&height=${PREVIEW_SIZE}`;
}

/**
 * Previous/next preview of the images in a selection. `index` is controlled
 * by the parent so the preview can follow the selection as it changes.
 */
function ImageSelectionPreview({ images, index, onIndexChange, title = 'Preview', emptyMessage, onUseAsExample, exampleImageId }) {
  const count = images.length;
  const safeIndex = count === 0 ? 0 : Math.min(Math.max(index, 0), count - 1);
  const image = count > 0 ? images[safeIndex] : null;
  const imageId = image ? String(imageIdFor(image)) : '';
  const [failedId, setFailedId] = useState('');

  useEffect(() => {
    if (safeIndex !== index) onIndexChange(safeIndex);
  }, [index, onIndexChange, safeIndex]);

  const go = (delta) => {
    if (count === 0) return;
    onIndexChange((safeIndex + delta + count) % count);
  };

  const fields = image ? [...imageSelectionFields(image).entries()].slice(0, MAX_DETAIL_FIELDS) : [];

  return (
    <section
      className="analyze-settings-section analyze-preview"
      aria-labelledby="analyze-preview-heading"
      onKeyDown={(event) => {
        if (event.target.closest('input, textarea, select')) return;
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          go(-1);
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          go(1);
        }
      }}
    >
      <div className="analyze-settings-section-header">
        <h4 id="analyze-preview-heading">{title}</h4>
        <span className="analyze-preview-position" aria-live="polite">
          {count === 0 ? '0 of 0' : `${safeIndex + 1} of ${count}`}
        </span>
      </div>
      {count === 0 ? (
        <p className="muted analyze-preview-empty">{emptyMessage}</p>
      ) : (
        <>
          <div className="analyze-preview-frame">
            {failedId === imageId ? (
              <div className="analyze-preview-fallback" role="img" aria-label={`No preview for ${image.filename}`}>
                <span>No preview available</span>
                <small>{image.filename}</small>
              </div>
            ) : (
              <img
                key={imageId}
                src={previewUrl(imageId)}
                alt={`Preview of ${image.filename}`}
                onError={() => setFailedId(imageId)}
              />
            )}
          </div>
          <div className="analyze-preview-nav">
            <button type="button" className="btn btn-secondary btn-small" onClick={() => go(-1)} disabled={count < 2} aria-label="Previous image">
              ← Previous
            </button>
            <strong className="analyze-preview-name" title={imageLabel(image)}>{imageLabel(image)}</strong>
            <button type="button" className="btn btn-secondary btn-small" onClick={() => go(1)} disabled={count < 2} aria-label="Next image">
              Next →
            </button>
          </div>
          <dl className="analyze-preview-fields">
            {fields.map(([key, value]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{String(value)}</dd>
              </div>
            ))}
          </dl>
          {onUseAsExample && (
            <button
              type="button"
              className="btn btn-secondary btn-small analyze-preview-example"
              onClick={() => onUseAsExample(imageId)}
              disabled={String(exampleImageId) === imageId}
            >
              {String(exampleImageId) === imageId ? 'Example image' : 'Use as example'}
            </button>
          )}
        </>
      )}
    </section>
  );
}

export default ImageSelectionPreview;
