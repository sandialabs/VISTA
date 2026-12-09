import React, { useMemo } from 'react';
import { buildConfiguredFilenameFields, extractValues, stripExtension } from '../../../components/FilenameMetadataExtractor';

/** Extract-from-filename settings with a live result for a sample filename. */
export default function ExtractFields({ operation, onChange, sampleFilename, fileNamingScheme, keyListId }) {
  const conventionFields = useMemo(() => buildConfiguredFilenameFields(fileNamingScheme), [fileNamingScheme]);
  const stem = sampleFilename
    ? (operation.strip_extension ? stripExtension(sampleFilename) : sampleFilename)
    : '';
  const { values, error } = stem ? extractValues(stem, operation.mode, operation.pattern) : { values: [], error: null };
  const setKey = (index, key) => {
    const keys = Array.from({ length: Math.max(operation.keys.length, index + 1) }, (_, i) => operation.keys[i] || '');
    keys[index] = key;
    onChange({ ...operation, keys });
  };
  const slots = Math.max(operation.keys.length, values.length);

  const useConvention = () => onChange({
    ...operation,
    mode: 'simple',
    pattern: fileNamingScheme?.delimiter || '_',
    keys: conventionFields.filter((field) => field.key !== 'overlay').map((field) => field.key),
  });

  return (
    <div className="mm-extract">
      <div className="mm-op-fields">
        <select className="form-control" aria-label="Split mode" value={operation.mode}
          onChange={(event) => onChange({ ...operation, mode: event.target.value })}>
          <option value="simple">Split on delimiter</option>
          <option value="advanced">Regex capture groups</option>
        </select>
        <input className="form-control" aria-label={operation.mode === 'simple' ? 'Delimiter' : 'Pattern'}
          value={operation.pattern} placeholder={operation.mode === 'simple' ? '_' : '^(lot\\d+)_([A-Z])'}
          onChange={(event) => onChange({ ...operation, pattern: event.target.value })} />
        <label className="mm-inline-check">
          <input type="checkbox" checked={operation.strip_extension}
            onChange={(event) => onChange({ ...operation, strip_extension: event.target.checked })} />
          Ignore extension
        </label>
        <label className="mm-inline-check">
          <input type="checkbox" checked={operation.overwrite}
            onChange={(event) => onChange({ ...operation, overwrite: event.target.checked })} />
          Overwrite existing values
        </label>
        {conventionFields.length > 0 && (
          <button type="button" className="btn btn-small btn-secondary" onClick={useConvention}>
            Use the project filename convention
          </button>
        )}
      </div>
      <p className="muted mm-help">
        {sampleFilename ? <>Sample: <code>{sampleFilename}</code></> : 'Select images to see a sample filename.'}
        {error ? ` ${error}` : ''}
      </p>
      <ol className="mm-extract-slots">
        {Array.from({ length: Math.max(slots, 1) }, (_, index) => (
          // eslint-disable-next-line react/no-array-index-key
          <li key={index}>
            <code className="mm-extract-value">{values[index] ?? '(none)'}</code>
            <input className="form-control" aria-label={`Key for value ${index + 1}`} list={keyListId}
              placeholder="skip" value={operation.keys[index] || ''}
              onChange={(event) => setKey(index, event.target.value)} />
          </li>
        ))}
      </ol>
      <button type="button" className="btn btn-small btn-secondary"
        onClick={() => onChange({ ...operation, keys: [...operation.keys, ''] })}>
        Add value slot
      </button>
    </div>
  );
}
