import React, { useId, useState } from 'react';
import {
  GROUPING_METHODS,
  PART_NAME_JOINER,
  filenameStem,
  metadataFieldId,
  splitByDelimiter,
  simpleFieldId,
} from './filenameGrouping';

const CLICK_ORDER_HELP = (
  <p>Click the pieces you want to use, in order. Images with the same values go into the same part, and the click order sets the part name. Click a piece again to remove it. <em>Example:</em> clicking lot then serial for <code>MC5007 LOT-06 SN 06001_V1.jpg</code> makes part <code>06-06001</code>.</p>
);

const HELP = {
  simple: (
    <>
      <p>Type the character(s) that separate the pieces of your filenames, such as <code>_</code>, <code>-</code>, <code>.</code> or a space. Then click the piece that identifies the part.</p>
      <p><em>Example:</em> for <code>D1001_LOT01_SN0001_front.png</code>, type <code>_</code> to get <code>D1001</code> · <code>LOT01</code> · <code>SN0001</code> · <code>front</code>, then click <code>SN0001</code>.</p>
      {CLICK_ORDER_HELP}
    </>
  ),
  pattern: (
    <>
      <p>Type the filename&apos;s shape. Put <code>{'{name}'}</code> around each piece that changes, and type the fixed text as it appears. Use <code>{'{*}'}</code> to skip a piece. Spaces and capital letters don&apos;t have to match exactly.</p>
      <p><em>Example:</em> for <code>MC5007 LOT-06 SN 06001_V1.jpg</code>, type <code>{'{model} LOT-{lot} SN {serial}_{view}'}</code> to get model <code>MC5007</code>, lot <code>06</code>, serial <code>06001</code> and view <code>V1</code>.</p>
      {CLICK_ORDER_HELP}
    </>
  ),
  regex: (
    <>
      <p>Enter a regular expression. Each pair of parentheses <code>( )</code> captures a value; name one with <code>{'(?<name>…)'}</code>. Check the preview to confirm it matches.</p>
      <p><em>Example:</em> for <code>scan-2026-12-20T101500Z-serialAB12C-cam3.png</code>, <code>{'serial(?<serial>[A-Z0-9]+)-cam'}</code> captures serial <code>AB12C</code>.</p>
      {CLICK_ORDER_HELP}
    </>
  ),
  metadata: (
    <>
      <p>Choose a metadata key; another dropdown appears so you can add more. Images with the same values go into the same part, in the order of the keys. Use × to remove a key. Pick a <strong>Sample filename</strong> to preview that image&apos;s values and part name.</p>
      <p><em>Example:</em> <code>lot_number</code> then <code>serial_number</code> for lot <code>06</code> and serial <code>06001</code> makes part <code>06-06001</code>.</p>
    </>
  ),
};

// Make leading/trailing spaces visible in piece chips.
const showSpaces = (value) => (value === '' ? '∅' : value.replace(/^ +| +$/g, (spaces) => '␣'.repeat(spaces.length)));

function PieceChip({ label, ariaLabel, order, index, onClick }) {
  const selected = order >= 0;
  return (
    <button
      type="button"
      className={`filename-grouping-piece ${selected ? 'selected' : ''}`}
      aria-pressed={selected}
      aria-label={ariaLabel}
      onClick={onClick}
    >
      <span className="filename-grouping-piece-index">{selected ? `#${order + 1}` : index}</span>
      {label}
    </button>
  );
}

function FilenameGroupingControls({
  config,
  onChange,
  parser,
  groupBy,
  sampleImages = [],
  sampleFilename,
  onSampleChange,
  preview,
}) {
  const id = useId();
  const [helpOpen, setHelpOpen] = useState(false);
  const [showUnmatched, setShowUnmatched] = useState(false);
  const isMetadata = config.method === 'metadata';

  const update = (patch) => onChange({ ...config, ...patch });
  // Selection order = click order = grouping and naming order.
  const setGroupBy = (next) => update({ groupBy: { ...config.groupBy, [config.method]: next } });
  const toggleField = (fieldId) => setGroupBy(groupBy.includes(fieldId)
    ? groupBy.filter((item) => item !== fieldId)
    : [...groupBy, fieldId]);

  const sampleValues = parser.ok && !isMetadata ? parser.extract?.(sampleFilename || '') : null;

  // Metadata: chosen keys (in order) and the selected sample image's values for them.
  const metadataKeys = isMetadata ? parser.fields.map((field) => field.label) : [];
  const chosenKeys = isMetadata ? groupBy.map((fieldId) => fieldId.replace(/^meta:/, '')) : [];
  const sampleImage = sampleImages.find((image) => image.filename === sampleFilename) || null;
  const sampleMetadataValues = isMetadata && sampleImage ? parser.extractImage(sampleImage).values : {};
  const missingKeys = chosenKeys.filter((key) => !sampleMetadataValues[metadataFieldId(key)]);
  const setChosenKey = (index, key) => {
    const next = [...chosenKeys];
    if (key) next[index] = key; else next.splice(index, 1);
    setGroupBy(next.map(metadataFieldId));
  };
  const removeChosenKey = (index) => setChosenKey(index, '');

  let samplePartName = '';
  if (groupBy.length > 0) {
    if (isMetadata) {
      samplePartName = missingKeys.length === 0 && sampleImage
        ? groupBy.map((fieldId) => sampleMetadataValues[fieldId]).join(PART_NAME_JOINER)
        : '';
    }
    else if (sampleValues?.matched && groupBy.every((fieldId) => sampleValues.values[fieldId])) {
      samplePartName = groupBy.map((fieldId) => sampleValues.values[fieldId]).join(PART_NAME_JOINER);
    }
  }
  const totalImages = (preview?.matched?.length || 0) + (preview?.unmatched?.length || 0);

  return (
    <div className="filename-grouping" aria-label="Group images into parts">
      <div className="filename-grouping-row">
        <label htmlFor={`${id}-method`}><strong>Parsing method</strong></label>
        <select
          id={`${id}-method`}
          aria-label="Parsing method"
          value={config.method}
          onChange={(event) => { setHelpOpen(false); update({ method: event.target.value }); }}
        >
          {GROUPING_METHODS.map((method) => <option key={method.id} value={method.id}>{method.label}</option>)}
        </select>
      </div>

      <div className="filename-grouping-help">
        <button
          type="button"
          className="filename-grouping-help-toggle"
          aria-expanded={helpOpen}
          aria-controls={`${id}-help`}
          onClick={() => setHelpOpen((open) => !open)}
        >
          {helpOpen ? '▾' : '▸'} How does this work?
        </button>
        {helpOpen && (
          <div id={`${id}-help`} className="filename-grouping-help-body" role="note">
            {HELP[config.method]}
          </div>
        )}
      </div>

      {/* Row 3: Sample filename, or the Metadata key dropdowns. */}
      {isMetadata ? (
        <div className="filename-grouping-row">
          <label htmlFor={`${id}-metadata-key-0`}>Metadata key</label>
          <div className="filename-grouping-keys" role="group" aria-label="Metadata keys">
            {[...chosenKeys, ''].map((key, index) => {
              const isTrailing = index === chosenKeys.length;
              const available = metadataKeys.filter((candidate) => candidate === key || !chosenKeys.includes(candidate));
              if (isTrailing && available.length === 0 && chosenKeys.length > 0) return null;
              return (
                <span className="filename-grouping-key" key={isTrailing ? '__new__' : key}>
                  <select
                    id={`${id}-metadata-key-${index}`}
                    aria-label={`Metadata key ${index + 1}`}
                    value={key}
                    onChange={(event) => setChosenKey(index, event.target.value)}
                    disabled={metadataKeys.length === 0}
                  >
                    <option value="">{metadataKeys.length === 0 ? 'No metadata keys' : 'Choose a key…'}</option>
                    {available.map((candidate) => <option key={candidate} value={candidate}>{candidate}</option>)}
                  </select>
                  {!isTrailing ? (
                    <button
                      type="button"
                      className="filename-grouping-key-remove"
                      onClick={() => removeChosenKey(index)}
                      aria-label={`Remove metadata key ${key}`}
                      title={`Remove ${key}`}
                    >
                      ×
                    </button>
                  ) : null}
                </span>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="filename-grouping-row">
          <label htmlFor={`${id}-sample`}>Sample filename</label>
          <select
            id={`${id}-sample`}
            aria-label="Sample filename"
            value={sampleFilename || ''}
            onChange={(event) => onSampleChange(event.target.value)}
            disabled={sampleImages.length === 0}
          >
            {sampleImages.length === 0 ? <option value="">No unassigned images</option> : null}
            {sampleImages.map((image) => (
              <option key={image.key || image.id || image.filename} value={image.filename}>{image.displayName || image.filename}</option>
            ))}
          </select>
        </div>
      )}

      {/* Row 4 for Metadata: pick the sample image whose part name is previewed. */}
      {isMetadata && (
        <div className="filename-grouping-method">
          <div className="filename-grouping-row">
            <label htmlFor={`${id}-sample`}>Sample filename</label>
            <select
              id={`${id}-sample`}
              aria-label="Sample filename"
              value={sampleFilename || ''}
              onChange={(event) => onSampleChange(event.target.value)}
              disabled={sampleImages.length === 0}
            >
              {sampleImages.length === 0 ? <option value="">No unassigned images</option> : null}
              {sampleImages.map((image) => (
                <option key={image.key || image.id || image.filename} value={image.filename}>{image.displayName || image.filename}</option>
              ))}
            </select>
            <label className="filename-grouping-checkbox">
              <input
                type="checkbox"
                checked={config.metadataIgnoreCase !== false}
                onChange={(event) => update({ metadataIgnoreCase: event.target.checked })}
              />
              Ignore case
            </label>
          </div>
          {chosenKeys.length > 0 && sampleImage ? (
            <>
              <ul className="filename-grouping-metadata-values" aria-label="Sample metadata values">
                {chosenKeys.map((key, index) => (
                  <li key={key} className={sampleMetadataValues[metadataFieldId(key)] ? '' : 'is-missing'}>
                    <span className="filename-grouping-piece-index">{`#${index + 1}`}</span>
                    <span className="filename-grouping-piece-field">
                      <span className="filename-grouping-piece-name">{key}</span>
                      <span className="filename-grouping-piece-text">{sampleMetadataValues[metadataFieldId(key)] || '—'}</span>
                    </span>
                  </li>
                ))}
              </ul>
              {missingKeys.length > 0 ? (
                <div className="filename-extractor-error" role="alert">
                  {`This image has no value for ${missingKeys.join(', ')}, so it won't be grouped.`}
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      )}

      {config.method === 'simple' && (
        <div className="filename-grouping-method">
          <div className="filename-grouping-row">
            <label htmlFor={`${id}-delimiter`}>Delimiter</label>
            <input
              id={`${id}-delimiter`}
              aria-label="Delimiter"
              type="text"
              className="filename-grouping-delimiter"
              value={config.delimiter}
              placeholder="e.g.  _  or  -  or a space"
              maxLength={20}
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => update({ delimiter: event.target.value })}
            />
            {config.delimiter ? <span className="muted">{`Splitting on "${showSpaces(config.delimiter)}"`}</span> : null}
          </div>
          {config.delimiter && sampleFilename ? (
            <div className="filename-grouping-pieces" role="group" aria-label="Sample filename pieces">
              {splitByDelimiter(sampleFilename, config.delimiter).map((piece, index) => {
                const fieldId = simpleFieldId(index + 1);
                return (
                  <PieceChip
                    key={fieldId}
                    index={index + 1}
                    order={groupBy.indexOf(fieldId)}
                    ariaLabel={`Piece ${index + 1}: ${piece || 'empty'}`}
                    onClick={() => toggleField(fieldId)}
                    label={<span className="filename-grouping-piece-text">{showSpaces(piece)}</span>}
                  />
                );
              })}
            </div>
          ) : null}
        </div>
      )}

      {config.method === 'pattern' && (
        <div className="filename-grouping-method">
          <div className="filename-grouping-row">
            <label htmlFor={`${id}-pattern`}>Pattern</label>
            <input
              id={`${id}-pattern`}
              aria-label="Pattern"
              type="text"
              className={`filename-grouping-text ${parser.error ? 'input-error' : ''}`}
              value={config.pattern}
              placeholder="e.g. {model} LOT-{lot} SN {serial}_{view}"
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => update({ pattern: event.target.value })}
            />
          </div>
        </div>
      )}

      {config.method === 'regex' && (
        <div className="filename-grouping-method">
          <div className="filename-grouping-row">
            <label htmlFor={`${id}-regex`}>Regex</label>
            <input
              id={`${id}-regex`}
              aria-label="Regex"
              type="text"
              className={`filename-grouping-text ${parser.error ? 'input-error' : ''}`}
              value={config.regex}
              placeholder="e.g. serial(?<serial>[A-Z0-9]+)-cam"
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => update({ regex: event.target.value })}
            />
            <label className="filename-grouping-checkbox">
              <input type="checkbox" checked={config.ignoreCase} onChange={(event) => update({ ignoreCase: event.target.checked })} />
              Ignore case
            </label>
          </div>
        </div>
      )}

      {parser.error ? <div className="filename-extractor-error" role="alert">{parser.error}</div> : null}

      {/* Pattern / Regex: one clickable chip per extracted piece. */}
      {(config.method === 'pattern' || config.method === 'regex') && parser.ok && sampleFilename ? (
        <>
          {!sampleValues?.matched ? (
            <div className="filename-extractor-error" role="alert">{`Pattern does not match filename "${filenameStem(sampleFilename)}"`}</div>
          ) : null}
          <div className="filename-grouping-pieces" role="group" aria-label="Sample filename values">
            {parser.fields.map((field, index) => {
              const value = sampleValues?.matched ? (sampleValues.values[field.id] ?? '—') : '—';
              return (
                <PieceChip
                  key={field.id}
                  index={index + 1}
                  order={groupBy.indexOf(field.id)}
                  ariaLabel={`${field.label}: ${value}`}
                  onClick={() => toggleField(field.id)}
                  label={(
                    <span className="filename-grouping-piece-field">
                      <span className="filename-grouping-piece-name">{field.label}</span>
                      <span className="filename-grouping-piece-text">{value}</span>
                    </span>
                  )}
                />
              );
            })}
          </div>
        </>
      ) : null}

      {samplePartName ? (
        <div className="filename-grouping-partname">{'Part name for sample: '}<strong>{samplePartName}</strong></div>
      ) : null}

      {parser.ok && groupBy.length > 0 && preview && (
        <div className="filename-grouping-match-summary">
          <span>{`Matched ${preview.matched.length} of ${totalImages} unassigned image${totalImages === 1 ? '' : 's'}`}</span>
          {preview.unmatched.length > 0 ? (
            <>
              <button
                type="button"
                className="btn-secondary btn-sm"
                aria-expanded={showUnmatched}
                onClick={() => setShowUnmatched((open) => !open)}
              >
                {`${showUnmatched ? 'Hide' : 'Show'} ${preview.unmatched.length} unmatched`}
              </button>
              {showUnmatched ? (
                <ul className="filename-grouping-unmatched" aria-label="Unmatched images">
                  {preview.unmatched.map((image) => <li key={image.key || image.id || image.filename}>{image.displayName || image.filename}</li>)}
                </ul>
              ) : null}
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}

export default FilenameGroupingControls;
