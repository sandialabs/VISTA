import React, { useState } from 'react';
import { imageIdFor } from '../../../features/analyzeWorkbench/workflowSerialization';
import { imageLabel } from '../../../features/analyzeWorkbench/inputSelectionHelpers';

const TRANSFORM_OPTIONS = [
  ['euclidean', 'Euclidean (rotation and shift)'],
  ['affine', 'Affine (adds scale and shear)'],
  ['homography', 'Homography (adds perspective)'],
];

/**
 * Integer pixel field. Values are passed to the input as strings so React
 * replaces typed leading zeros ("06" -> "6"); a field the user cleared stays
 * empty while focused instead of showing the stored 0.
 */
export function NumberField({ id, label, value, onChange, min = 0, max }) {
  const [cleared, setCleared] = useState(false);
  // ``cleared`` only hides a 0; another image's or an auto-filled value shows.
  const shown = (cleared && !Number(value)) || value === '' || value == null ? '' : String(value);
  return (
    <label className="analyze-field" htmlFor={id}>
      <span>{label}</span>
      <input
        id={id}
        type="number"
        min={min}
        max={max}
        step={1}
        value={shown}
        onChange={(event) => {
          setCleared(event.target.value === '');
          onChange(event.target.value);
        }}
        onBlur={() => setCleared(false)}
      />
    </label>
  );
}

function SelectField({ id, label, value, options, onChange }) {
  return (
    <label className="analyze-field" htmlFor={id}>
      <span>{label}</span>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map(([optionValue, optionLabel]) => (
          <option key={optionValue} value={optionValue}>{optionLabel}</option>
        ))}
      </select>
    </label>
  );
}

export const toInteger = (value) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
};

export function AlignSettings({ parameters, onChange, images, exampleImageId = '', selectedBox, onSelectBox }) {
  const boxes = Array.isArray(parameters.feature_boxes) ? parameters.feature_boxes : [];
  // No reference set means the Input Images example: name that image, so the
  // default shows which image is used. It keeps following the example.
  const example = images.find((image) => String(imageIdFor(image)) === String(exampleImageId));
  const referenceId = String(parameters.reference_image_id || '');
  const knownReference = !referenceId || images.some((image) => String(imageIdFor(image)) === referenceId);
  return (
    <>
      <label className="analyze-field" htmlFor="analyze-tool-align-reference">
        <span>Reference image</span>
        <select
          id="analyze-tool-align-reference"
          value={referenceId}
          onChange={(event) => onChange('reference_image_id', event.target.value)}
        >
          <option value="">{example ? `${imageLabel(example)} (Input Images example)` : 'Input Images example'}</option>
          {!knownReference && <option value={referenceId}>Image not in the current selection</option>}
          {images.map((image) => (
            <option key={imageIdFor(image)} value={imageIdFor(image)}>{imageLabel(image)}</option>
          ))}
        </select>
      </label>
      <SelectField
        id="analyze-tool-align-transform"
        label="Alignment type"
        value={parameters.transform || 'euclidean'}
        options={TRANSFORM_OPTIONS}
        onChange={(value) => onChange('transform', value)}
      />
      <SelectField
        id="analyze-tool-align-detector"
        label="Feature detector"
        value={parameters.feature_detector || 'orb'}
        options={[['orb', 'ORB (fast)'], ['sift', 'SIFT (more robust, slower)']]}
        onChange={(value) => onChange('feature_detector', value)}
      />
      <NumberField
        id="analyze-tool-align-min-matches"
        label="Minimum matches"
        min={2}
        max={1000}
        value={parameters.min_matches ?? 10}
        onChange={(value) => onChange('min_matches', Math.max(2, toInteger(value)))}
      />
      <NumberField
        id="analyze-tool-align-max-features"
        label="Max features"
        min={100}
        max={50000}
        value={parameters.max_features ?? 3000}
        onChange={(value) => onChange('max_features', Math.min(50000, Math.max(100, toInteger(value))))}
      />
      <label className="analyze-switch" htmlFor="analyze-tool-align-pass-unaligned">
        <input
          id="analyze-tool-align-pass-unaligned"
          type="checkbox"
          checked={parameters.pass_unaligned !== false}
          onChange={(event) => onChange('pass_unaligned', event.target.checked)}
        />
        <span>Pass images that fail to align to the next block</span>
      </label>
      <p className="muted" data-testid="analyze-tool-align-pass-unaligned-hint">
        {parameters.pass_unaligned !== false
          ? 'An image that cannot be aligned goes on unaligned, with a warning.'
          : 'An image that cannot be aligned is left out of the next blocks, with a warning.'}
      </p>
      <div className="analyze-tool-box-list">
        <strong>Alignment boxes</strong>
        {boxes.length === 0 && (
          <p className="muted">Show the reference image and drag on it to box corners, fiducials or other distinct features.</p>
        )}
        {boxes.map((box, index) => (
          <div key={`box-${index}`} className={`analyze-tool-box-row${index === selectedBox ? ' selected' : ''}`}>
            <button type="button" className="btn btn-small btn-secondary" onClick={() => onSelectBox(index)}>
              {`Box ${index + 1}: ${box.width} x ${box.height} at ${box.x}, ${box.y}`}
            </button>
            <button
              type="button"
              className="btn btn-small btn-danger"
              aria-label={`Delete box ${index + 1}`}
              onClick={() => {
                onChange('feature_boxes', boxes.filter((_, position) => position !== index));
                onSelectBox(-1);
              }}
            >
              Delete
            </button>
          </div>
        ))}
        {boxes.length > 0 && (
          <button type="button" className="btn btn-small btn-secondary" onClick={() => onChange('feature_boxes', [])}>
            Clear boxes
          </button>
        )}
      </div>
    </>
  );
}
