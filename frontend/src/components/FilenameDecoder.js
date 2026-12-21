import React, { useId, useState } from 'react';
import { DECODER_METHODS } from '../features/imageUpload/filenameDecoder';
import { filenameStem, splitByDelimiter } from './imagesToParts/filenameGrouping';

const HELP = {
  simple: (
    <>
      <p>Type the character(s) that separate the pieces of your filenames, such as <code>_</code>, <code>-</code>, <code>.</code> or a space. Then type a metadata key under each piece you want to keep; leave a box empty to skip that piece.</p>
      <p><em>Example:</em> for <code>D1001_LOT01_SN0001_front.png</code>, type <code>_</code>, then <code>lot_number</code> under <code>LOT01</code> and <code>serial_number</code> under <code>SN0001</code>.</p>
    </>
  ),
  pattern: (
    <>
      <p>Type the filename&apos;s shape. Put <code>{'{key}'}</code> around each piece that changes, using the metadata key as the name, and type the fixed text as it appears. Use <code>{'{*}'}</code> to skip a piece. Spaces and capital letters don&apos;t have to match exactly.</p>
      <p><em>Example:</em> for <code>MC5007 LOT-06 SN 06001_V1.jpg</code>, type <code>{'{design_number} LOT-{lot_number} SN {serial_number}_{side}'}</code>.</p>
    </>
  ),
  regex: (
    <>
      <p>Enter a regular expression. Each pair of parentheses <code>( )</code> captures a value; type its metadata key under it. Named groups <code>{'(?<key>…)'}</code> fill in the key for you. Check the preview to confirm it matches.</p>
      <p><em>Example:</em> for <code>scan-2026-12-20T101500Z-serialAB12C-cam3.png</code>, <code>{'serial(?<serial_number>[A-Z0-9]+)-cam(\\d)'}</code> gives <code>serial_number</code> = <code>AB12C</code>; type <code>camera</code> under the second group to keep <code>3</code>.</p>
    </>
  ),
};

const showSpaces = (value) => (value === '' ? '∅' : value.replace(/^ +| +$/g, (spaces) => '␣'.repeat(spaces.length)));

// Upload filename decoder UI. Controlled: `config` + `onChange`; `decoder` is
// the compiled result from buildFilenameDecoder.
function FilenameDecoder({
  config,
  onChange,
  decoder,
  sampleNames = [],
  sampleName,
  onSampleChange,
  unmatchedCount = 0,
  title = 'Filename Regex & Delimiter Decoder',
}) {
  const id = useId();
  const [helpOpen, setHelpOpen] = useState(false);
  const parser = decoder.parser;
  const update = (patch) => onChange({ ...config, ...patch });
  const setFieldKey = (fieldId, value) => update({
    keys: { ...config.keys, [config.method]: { ...(config.keys?.[config.method] || {}), [fieldId]: value } },
  });

  const sample = parser?.ok && sampleName ? parser.extract(sampleName) : null;
  const preview = decoder.isValid && sampleName ? decoder.extractMetadata(sampleName) : null;
  const showPieces = Boolean(parser?.ok && sampleName);
  const editableKeys = config.method !== 'pattern';

  return (
    <div className="filename-extractor filename-decoder" aria-label={title}>
      <h3 className="filename-extractor-title">{title}</h3>
      <div className="filename-grouping">
        <div className="filename-grouping-row">
          <label htmlFor={`${id}-method`}><strong>Parsing method</strong></label>
          <select
            id={`${id}-method`}
            aria-label="Parsing method"
            value={config.method}
            onChange={(event) => { setHelpOpen(false); update({ method: event.target.value }); }}
          >
            {DECODER_METHODS.map((method) => <option key={method.id} value={method.id}>{method.label}</option>)}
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
            <div id={`${id}-help`} className="filename-grouping-help-body" role="note">{HELP[config.method]}</div>
          )}
        </div>

        <div className="filename-grouping-row">
          <label htmlFor={`${id}-sample`}>Sample filename</label>
          <select
            id={`${id}-sample`}
            aria-label="Sample filename"
            value={sampleName || ''}
            onChange={(event) => onSampleChange?.(event.target.value)}
            disabled={sampleNames.length === 0}
          >
            {sampleNames.length === 0 ? <option value="">Select files or load S3 files to preview</option> : null}
            {sampleNames.map((name, index) => <option key={`${name}-${index}`} value={name}>{name}</option>)}
          </select>
        </div>

        <div className="filename-grouping-method">
          <div className="filename-grouping-row">
            {config.method === 'simple' && (
              <>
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
              </>
            )}
            {config.method === 'pattern' && (
              <>
                <label htmlFor={`${id}-pattern`}>Pattern</label>
                <input
                  id={`${id}-pattern`}
                  aria-label="Pattern"
                  type="text"
                  className={`filename-grouping-text ${decoder.error && !decoder.isValid ? 'input-error' : ''}`}
                  value={config.pattern}
                  placeholder="e.g. {design_number} LOT-{lot_number} SN {serial_number}_{side}"
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(event) => update({ pattern: event.target.value })}
                />
              </>
            )}
            {config.method === 'regex' && (
              <>
                <label htmlFor={`${id}-regex`}>Regex</label>
                <input
                  id={`${id}-regex`}
                  aria-label="Regex"
                  type="text"
                  className={`filename-grouping-text ${decoder.error && !decoder.isValid ? 'input-error' : ''}`}
                  value={config.regex}
                  placeholder="e.g. serial(?<serial_number>[A-Z0-9]+)-cam"
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(event) => update({ regex: event.target.value })}
                />
                <label className="filename-grouping-checkbox">
                  <input type="checkbox" checked={config.ignoreCase} onChange={(event) => update({ ignoreCase: event.target.checked })} />
                  Ignore case
                </label>
              </>
            )}
          </div>
        </div>

        {decoder.error ? <div className="filename-extractor-error" role="alert">{decoder.error}</div> : null}

        {showPieces && config.method !== 'simple' && !sample?.matched ? (
          <div className="filename-extractor-error" role="alert">{`Pattern does not match filename "${filenameStem(sampleName)}"`}</div>
        ) : null}

        {showPieces ? (
          <div className="filename-decoder-pieces" role="group" aria-label="Sample filename pieces">
            {(config.method === 'simple'
              ? splitByDelimiter(sampleName, config.delimiter).map((piece, index) => ({ id: `piece${index + 1}`, label: `Piece ${index + 1}`, value: piece }))
              : parser.fields.map((field) => ({ id: field.id, label: field.label, value: sample?.matched ? (sample.values[field.id] ?? '—') : '—' }))
            ).map((piece) => {
              const key = decoder.fieldKeys?.[piece.id] || '';
              return (
                <div key={piece.id} className={`filename-decoder-piece ${key ? 'has-key' : ''}`}>
                  <span className="filename-decoder-piece-label">{piece.label}</span>
                  <span className="filename-decoder-piece-value">{config.method === 'simple' ? showSpaces(piece.value) : piece.value}</span>
                  {editableKeys ? (
                    <input
                      type="text"
                      aria-label={`Key for ${piece.label}`}
                      className="filename-decoder-key"
                      value={key}
                      placeholder="key (optional)"
                      spellCheck={false}
                      autoComplete="off"
                      onChange={(event) => setFieldKey(piece.id, event.target.value)}
                    />
                  ) : (
                    <span className="filename-decoder-key is-fixed" aria-label={`Key for ${piece.label}`}>{key}</span>
                  )}
                </div>
              );
            })}
          </div>
        ) : null}

        {decoder.hasPattern && decoder.isValid && sampleName ? (
          <div className="form-group">
            <label htmlFor={`${id}-preview`}>{`Key-Value Preview ("${sampleName}")`}</label>
            <pre id={`${id}-preview`} className="filename-extractor-json-preview">{JSON.stringify(preview || {}, null, 2)}</pre>
          </div>
        ) : null}

        {unmatchedCount > 0 ? (
          <div className="filename-extractor-warning" role="status">
            {`${unmatchedCount} of ${sampleNames.length} file${sampleNames.length === 1 ? '' : 's'} ${unmatchedCount === 1 ? "doesn't" : "don't"} match and will upload without extracted metadata.`}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default FilenameDecoder;
