import React from 'react';
import { cropBoxToRect, withCropEdge } from '../../../features/analyzeWorkbench/imageTools/boxGeometry';
import {
  NO_CROP,
  cropBoxEdit,
  cropForImage,
  cropModeForImage,
  cropOverrideCounts,
  withCropOverride,
} from '../../../features/analyzeWorkbench/imageTools/cropBoxes';
import { NumberField } from './ImageToolSettings';

const MODES = [
  ['default', 'Use default box'],
  ['own', 'Own box'],
  ['none', 'No crop'],
];

const plural = (count, word) => `${count} image${count === 1 ? '' : 's'}${word ? ` ${word}` : ''}`;

function statusText(source, usingDefault) {
  if (source === 'override') return 'This image has its own box. Other images keep using the default.';
  if (source === 'no_crop') return 'This image is not cropped. Other images keep using the default.';
  if (source === 'default') {
    return `This image uses the default box. Editing it changes it for ${usingDefault === 1 ? 'the 1 image' : `all ${usingDefault} images`} that use it.`;
  }
  return 'No default box yet, so this image is not cropped. Draw on the image or enter edges to set a default for all images.';
}

const isAre = (count) => (count === 1 ? 'is' : 'are');
const hasHave = (count) => (count === 1 ? 'has' : 'have');

/** One line on how every image is cropped, leaving out empty groups. */
export function cropOverview({ hasDefault, usingDefault, own, noCrop }) {
  const parts = [];
  if (usingDefault) {
    parts.push(hasDefault
      ? `${plural(usingDefault)} ${isAre(usingDefault)} cropped with the default box`
      : `${plural(usingDefault)} ${isAre(usingDefault)} not cropped (no default box)`);
  }
  if (own) parts.push(`${plural(own)} ${hasHave(own)} ${own === 1 ? 'its' : 'their'} own box`);
  if (noCrop) parts.push(`${plural(noCrop)} ${isAre(noCrop)} set to no crop`);
  if (!parts.length) return hasDefault ? 'Default box set.' : 'No default box.';
  const text = parts.join(', ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

/**
 * Crop settings: one default box for every image, and for the shown image a
 * choice of the default, its own box, or no crop. The box on the canvas and
 * the edge fields edit whichever box this image uses.
 */
function CropSettings({ parameters, onChange, imageSize, imageId, imageIds = [] }) {
  const { width = 0, height = 0 } = imageSize || {};
  const { box, source } = cropForImage(parameters, imageId);
  const mode = cropModeForImage(parameters, imageId);
  const { own, noCrop, usingDefault } = cropOverrideCounts(parameters, imageIds);
  const whole = { left: 0, top: 0, right: width, bottom: height };
  const setBox = (next) => onChange(...cropBoxEdit(parameters, imageId, next));
  const setOverride = (override) => onChange('crop_boxes', withCropOverride(parameters, imageId, override));
  const chooseMode = (next) => {
    if (next === 'default') setOverride(null);
    else if (next === 'none') setOverride(NO_CROP);
    else setOverride(box || whole);
  };
  const edge = (name) => (box ? box[name] : '');
  const setEdge = (name) => (value) => setBox(withCropEdge(box || {}, name, value, width, height));
  const hasDefault = Boolean(cropBoxToRect(parameters.crop_box));
  const editing = mode === 'own' ? "This image's box (px)" : `Default box (px), used by ${plural(usingDefault)}`;

  return (
    <>
      <fieldset className="analyze-crop-mode">
        <legend>This image</legend>
        <div className="analyze-segmented" role="radiogroup" aria-label="Crop for this image">
          {MODES.map(([value, label]) => (
            <label key={value} className={mode === value ? 'active' : ''} htmlFor={`analyze-tool-crop-mode-${value}`}>
              <input
                id={`analyze-tool-crop-mode-${value}`}
                type="radio"
                name="analyze-tool-crop-mode"
                value={value}
                checked={mode === value}
                onChange={() => chooseMode(value)}
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <p role="status" data-testid="analyze-tool-crop-status">{statusText(source, usingDefault)}</p>
      <fieldset className="analyze-crop-edges" disabled={mode === 'none'}>
        <legend>{mode === 'none' ? 'No crop for this image' : editing}</legend>
        <div className="analyze-tool-edge-grid">
          <NumberField id="analyze-tool-crop-left" label="Left (px)" max={width || undefined} value={edge('left')} onChange={setEdge('left')} />
          <NumberField id="analyze-tool-crop-top" label="Top (px)" max={height || undefined} value={edge('top')} onChange={setEdge('top')} />
          <NumberField id="analyze-tool-crop-right" label="Right (px)" max={width || undefined} value={edge('right')} onChange={setEdge('right')} />
          <NumberField id="analyze-tool-crop-bottom" label="Bottom (px)" max={height || undefined} value={edge('bottom')} onChange={setEdge('bottom')} />
        </div>
        <div className="analyze-tool-actions">
          <button type="button" className="btn btn-small btn-secondary" disabled={!width} onClick={() => setBox(whole)}>
            Whole image
          </button>
          {mode === 'own' && (
            <button
              type="button"
              className="btn btn-small btn-secondary"
              onClick={() => {
                onChange('crop_box', box);
                setOverride(null);
              }}
            >
              Make this the default
            </button>
          )}
          {mode === 'default' && (
            <button type="button" className="btn btn-small btn-secondary" disabled={!hasDefault} onClick={() => setBox(null)}>
              Clear default
            </button>
          )}
        </div>
      </fieldset>
      <p className="muted" data-testid="analyze-tool-crop-overview">
        {cropOverview({ hasDefault, usingDefault, own, noCrop })}
        {width > 0 && ` Incoming image: ${width} x ${height} px.`}
      </p>
    </>
  );
}

export default CropSettings;
