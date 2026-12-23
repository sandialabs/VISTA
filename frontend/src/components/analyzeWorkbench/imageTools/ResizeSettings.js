import React from 'react';
import { lockedSide, resizeTarget } from '../../../features/analyzeWorkbench/imageTools/boxGeometry';
import {
  NO_RESIZE,
  defaultSizeOf,
  hasPixels,
  resizeEdits,
  resizeModeForImage,
  resizeOverrideCounts,
  resizeSpecForImage,
} from '../../../features/analyzeWorkbench/imageTools/resizeSizes';
import { NumberField, toInteger } from './ImageToolSettings';

const MODES = [
  ['default', 'Use default size'],
  ['own', 'Own size'],
  ['none', 'No resize'],
];

const plural = (count) => `${count} image${count === 1 ? '' : 's'}`;
const isAre = (count) => (count === 1 ? 'is' : 'are');
const hasHave = (count) => (count === 1 ? 'has' : 'have');

function statusText(source, usingDefault) {
  if (source === 'override') return 'This image has its own size. Other images keep using the default.';
  if (source === 'no_resize') return 'This image is not resized. Other images keep using the default.';
  if (source === 'default') {
    return `This image uses the default size. Editing it changes it for ${usingDefault === 1 ? 'the 1 image' : `all ${usingDefault} images`} that use it.`;
  }
  return 'No default size yet, so this image is not resized. Enter a width or height to set a default for all images.';
}

/** One line on how every image is resized, leaving out empty groups. */
export function resizeOverview({ hasDefault, usingDefault, own, noResize }) {
  const parts = [];
  if (usingDefault) {
    parts.push(hasDefault
      ? `${plural(usingDefault)} ${isAre(usingDefault)} resized to the default size`
      : `${plural(usingDefault)} ${isAre(usingDefault)} not resized (no default size)`);
  }
  if (own) parts.push(`${plural(own)} ${hasHave(own)} ${own === 1 ? 'its' : 'their'} own size`);
  if (noResize) parts.push(`${plural(noResize)} ${isAre(noResize)} set to no resize`);
  if (!parts.length) return hasDefault ? 'Default size set.' : 'No default size.';
  const text = parts.join(', ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

/**
 * Resize settings: one default size for every image, and for the shown image
 * a choice of the default, its own size, or no resize. The width and height
 * fields edit whichever size this image uses. 0 keeps that incoming side.
 */
function ResizeSettings({ parameters, onChange, imageSize, imageId, imageIds = [] }) {
  const { width: inWidth = 0, height: inHeight = 0 } = imageSize || {};
  const { spec, source } = resizeSpecForImage(parameters, imageId);
  const mode = resizeModeForImage(parameters, imageId);
  const { own, noResize, usingDefault } = resizeOverrideCounts(parameters, imageIds);
  const defaultSize = defaultSizeOf(parameters);
  const current = mode === 'own' ? spec : defaultSize;
  const locked = current.lock_aspect_ratio !== false;
  const target = resizeTarget(
    { width: current.width || 0, height: current.height || 0, lockAspectRatio: locked },
    inWidth,
    inHeight,
  );

  const apply = (edit) => resizeEdits(parameters, edit).forEach(([name, value]) => onChange(name, value));
  const setOverride = (override) => apply({ imageId, override });
  const update = (changes) => {
    const next = { width: 0, height: 0, lock_aspect_ratio: true, ...current, ...changes };
    if (mode === 'own') setOverride(next);
    else apply({ defaultSize: next });
  };
  const chooseMode = (next) => {
    if (next === 'default') setOverride(null);
    else if (next === 'none') setOverride(NO_RESIZE);
    else setOverride({ ...defaultSize });
  };
  const setSide = (side) => (value) => {
    const next = toInteger(value);
    const other = side === 'width' ? 'height' : 'width';
    update(locked ? { [side]: next, [other]: lockedSide(next, side, inWidth, inHeight) } : { [side]: next });
  };
  const setLocked = (checked) => {
    const width = toInteger(current.width);
    update(checked && width > 0
      ? { lock_aspect_ratio: true, height: lockedSide(width, 'width', inWidth, inHeight) }
      : { lock_aspect_ratio: checked });
  };
  const hasDefault = hasPixels(defaultSize);
  const editing = mode === 'own' ? "This image's size (px)" : `Default size (px), used by ${plural(usingDefault)}`;

  return (
    <>
      <fieldset className="analyze-crop-mode">
        <legend>This image</legend>
        <div className="analyze-segmented" role="radiogroup" aria-label="Resize for this image">
          {MODES.map(([value, label]) => (
            <label key={value} className={mode === value ? 'active' : ''} htmlFor={`analyze-tool-resize-mode-${value}`}>
              <input
                id={`analyze-tool-resize-mode-${value}`}
                type="radio"
                name="analyze-tool-resize-mode"
                value={value}
                checked={mode === value}
                onChange={() => chooseMode(value)}
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <p role="status" data-testid="analyze-tool-resize-status">{statusText(source, usingDefault)}</p>
      <fieldset className="analyze-crop-edges" disabled={mode === 'none'}>
        <legend>{mode === 'none' ? 'No resize for this image' : editing}</legend>
        <label className="analyze-switch" htmlFor="analyze-tool-resize-lock">
          <input
            id="analyze-tool-resize-lock"
            type="checkbox"
            checked={locked}
            onChange={(event) => setLocked(event.target.checked)}
          />
          <span>Lock aspect ratio</span>
        </label>
        <div className="analyze-tool-edge-grid">
          <NumberField id="analyze-tool-resize-width" label="Width (px)" max={20000} value={current.width ?? 0} onChange={setSide('width')} />
          <NumberField id="analyze-tool-resize-height" label="Height (px)" max={20000} value={current.height ?? 0} onChange={setSide('height')} />
        </div>
        <div className="analyze-tool-actions">
          {mode === 'own' && (
            <button
              type="button"
              className="btn btn-small btn-secondary"
              onClick={() => apply({ defaultSize: { ...spec }, imageId, override: null })}
            >
              Make this the default
            </button>
          )}
          {mode !== 'own' && (
            <button
              type="button"
              className="btn btn-small btn-secondary"
              disabled={!hasDefault}
              onClick={() => apply({ defaultSize: {} })}
            >
              Clear default
            </button>
          )}
        </div>
      </fieldset>
      <p className="muted" data-testid="analyze-tool-resize-overview">
        {resizeOverview({ hasDefault, usingDefault, own, noResize })}
      </p>
      <p className="muted" data-testid="analyze-tool-resize-summary">
        {inWidth > 0
          ? `Incoming ${inWidth} x ${inHeight} px, output ${spec ? target.width : inWidth} x ${spec ? target.height : inHeight} px.`
          : 'Waiting for the incoming image.'}
        {mode !== 'none' && locked && ' With the aspect ratio locked, the width sets the size (the height when width is 0) and each image keeps its own aspect ratio; unlock it to give images exactly this size.'}
        {mode !== 'none' && ' 0 keeps the incoming size.'}
      </p>
    </>
  );
}

export default ResizeSettings;
