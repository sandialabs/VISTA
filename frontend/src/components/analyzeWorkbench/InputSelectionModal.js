import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { imageIdFor } from '../../features/analyzeWorkbench/workflowSerialization';
import { imageLabel, partIdFor, partLabel } from '../../features/analyzeWorkbench/inputSelectionHelpers';
import { evaluateSelectionQuery, selectionFieldCatalog } from '../../features/analyzeWorkbench/imageSelectionQuery';
import ExampleImageParameter from './ExampleImageParameter';
import ImageSelectionQueryEditor from './ImageSelectionQueryEditor';
import ImageSelectionPreview from './ImageSelectionPreview';

function SourceImageRow({ image, mode, processImageSet, onChooseExample, onDragStart, onMoveImage, onRemoveImage }) {
  const id = imageIdFor(image);
  const inProcess = processImageSet.has(String(id));
  return (
    <div key={`${mode}-${id}`} className="analyze-source-image-row">
      <button
        type="button"
        className="analyze-source-image-name"
        draggable
        onDragStart={(event) => {
          event.dataTransfer?.setData('text/plain', id);
          onDragStart({ type: 'image', id });
        }}
        onClick={() => onChooseExample(id)}
        title="Click to use as the example image, or drag between columns."
      >
        {imageLabel(image)}
      </button>
      <button
        type="button"
        className="btn btn-small btn-secondary"
        onClick={() => (inProcess ? onRemoveImage(id) : onMoveImage(id))}
      >
        {inProcess ? 'Remove' : 'Process'}
      </button>
    </div>
  );
}

function SourcePartColumn({
  title,
  description,
  parts,
  imagesByPart,
  filterImage,
  dropzoneTestId,
  partClick,
  emptyMessage,
  processImageSet,
  onChooseExample,
  onDragStart,
  onDrop,
  onMoveImage,
  onRemoveImage,
  hasVisibleContent,
}) {
  return (
    <section
      className={`analyze-source-column${dropzoneTestId === 'analyze-process-dropzone' ? ' process' : ''}`}
      data-testid={dropzoneTestId}
      onDragOver={(event) => event.preventDefault()}
      onDrop={onDrop}
    >
      <h4>{title}</h4>
      <p className="muted">{description}</p>
      {parts.map((part) => {
        const id = partIdFor(part);
        const visibleImages = (imagesByPart.get(String(id)) || []).filter((image) => filterImage(image));
        if (visibleImages.length === 0) return null;
        return (
          <article className="analyze-source-part" key={`${dropzoneTestId}-${id}`}>
            <button
              type="button"
              className="analyze-source-part-name"
              draggable
              onDragStart={(event) => {
                event.dataTransfer?.setData('text/plain', id);
                onDragStart({ type: 'part', id });
              }}
              onClick={() => partClick(id)}
            >
              {partLabel(part)}
            </button>
            <div>
              {visibleImages.map((image) => (
                <SourceImageRow
                  key={imageIdFor(image)}
                  image={image}
                  mode={dropzoneTestId}
                  processImageSet={processImageSet}
                  onChooseExample={onChooseExample}
                  onDragStart={onDragStart}
                  onMoveImage={onMoveImage}
                  onRemoveImage={onRemoveImage}
                />
              ))}
            </div>
          </article>
        );
      })}
      {!hasVisibleContent && <p className="muted">{emptyMessage}</p>}
    </section>
  );
}

const idsSignature = (images) => images.map((image) => imageIdFor(image)).join('|');

/**
 * Input Images settings: metadata query selection, a previous/next preview,
 * and manual add/remove of individual images on top of the query result.
 */
function InputSelectionModal({
  inputSource,
  processImageSet,
  availableImages,
  stagedImages,
  exampleImageId,
  selectionQuery = '',
  onApplyQuery,
  onChooseExample,
  onClose,
  onDragStart,
  onDrop,
  onMoveImage,
  onRemoveImage,
  onMovePart,
  onRemovePart,
}) {
  const parts = useMemo(() => inputSource?.parts || [], [inputSource]);
  const loadedImages = useMemo(() => inputSource?.images || [], [inputSource]);
  const [draft, setDraft] = useState(selectionQuery);
  const [previewIndex, setPreviewIndex] = useState(0);
  const [applyMessage, setApplyMessage] = useState('');
  const dialogRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Focus the query on open, close on Escape, restore focus on close.
  useEffect(() => {
    const previouslyFocused = document.activeElement;
    dialogRef.current?.querySelector('#analyze-selection-query')?.focus();
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onCloseRef.current?.();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') previouslyFocused.focus();
    };
  }, []);

  const catalog = useMemo(() => selectionFieldCatalog(loadedImages), [loadedImages]);
  const draftEvaluation = useMemo(() => evaluateSelectionQuery(draft, loadedImages), [draft, loadedImages]);
  const appliedEvaluation = useMemo(
    () => evaluateSelectionQuery(selectionQuery, loadedImages),
    [loadedImages, selectionQuery],
  );
  const imagesByPart = useMemo(() => {
    const map = new Map();
    loadedImages.forEach((image) => {
      const key = String(image.part_id || '');
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(image);
    });
    return map;
  }, [loadedImages]);

  // Preview the draft's matches while it differs from the applied query;
  // otherwise preview the current process set.
  const previewingDraft = draft.trim() !== selectionQuery && draftEvaluation.ok;
  const previewImages = previewingDraft ? draftEvaluation.matches : stagedImages;
  const previewSignature = idsSignature(previewImages);
  const lastSignatureRef = useRef(previewSignature);
  useEffect(() => {
    if (lastSignatureRef.current !== previewSignature) {
      lastSignatureRef.current = previewSignature;
      setPreviewIndex(0);
    }
  }, [previewSignature]);

  const manualChanges = useMemo(() => {
    if (!appliedEvaluation.ok) return { added: 0, removed: 0 };
    const matched = new Set(appliedEvaluation.matchIds);
    const added = stagedImages.filter((image) => !matched.has(String(imageIdFor(image)))).length;
    const removed = appliedEvaluation.matchIds.filter((id) => !processImageSet.has(id)).length;
    return { added, removed };
  }, [appliedEvaluation, processImageSet, stagedImages]);

  const apply = useCallback((query) => {
    const result = onApplyQuery(query);
    if (!result?.ok) return;
    setDraft(query.trim());
    setApplyMessage(result.empty
      ? `Query cleared: all ${result.matchIds.length} images selected.`
      : `Query applied: ${result.matchIds.length} images selected.`);
  }, [onApplyQuery]);

  const hasManualChanges = manualChanges.added > 0 || manualChanges.removed > 0;

  return createPortal(
    <div
      className="modal-backdrop analyze-input-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="modal-content analyze-input-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="analyze-input-title"
      >
        <div className="modal-header">
          <div>
            <p className="analyze-eyebrow">Tool settings</p>
            <h3 id="analyze-input-title">Input Images</h3>
          </div>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close Input Images settings">&times;</button>
        </div>

        <div className="analyze-selection-summary" data-testid="analyze-selection-summary" role="status">
          <span><strong>{stagedImages.length}</strong> of {loadedImages.length} images selected</span>
          <span>{selectionQuery ? 'by metadata query' : 'no query (all images)'}</span>
          {hasManualChanges && (
            <span className="analyze-selection-manual">
              {`manual changes: ${manualChanges.added} added, ${manualChanges.removed} removed`}
            </span>
          )}
          {hasManualChanges && (
            <button
              type="button"
              className="btn btn-secondary btn-small"
              onClick={() => apply(selectionQuery)}
              title="Discard manual changes and select exactly the images matching the applied query"
            >
              Reset to query
            </button>
          )}
          {applyMessage && <span className="analyze-selection-applied">{applyMessage}</span>}
        </div>

        <div className="analyze-settings-grid">
          <ImageSelectionQueryEditor
            draft={draft}
            onDraftChange={(value) => {
              setDraft(value);
              setApplyMessage('');
            }}
            appliedQuery={selectionQuery}
            evaluation={draftEvaluation}
            catalog={catalog}
            totalCount={loadedImages.length}
            onApply={() => apply(draft)}
            onClear={() => {
              setDraft('');
              if (selectionQuery || hasManualChanges) apply('');
            }}
          />
          <ImageSelectionPreview
            images={previewImages}
            index={previewIndex}
            onIndexChange={setPreviewIndex}
            title={previewingDraft ? 'Preview: query matches (not applied)' : 'Preview: selected images'}
            emptyMessage={previewingDraft
              ? 'No images match this query.'
              : 'No images are selected. Clear the query or add images below.'}
            onUseAsExample={previewingDraft ? null : onChooseExample}
            exampleImageId={exampleImageId}
          />
        </div>

        <div className="analyze-example-select">
          <ExampleImageParameter
            images={stagedImages.length > 0 ? stagedImages : loadedImages}
            value={exampleImageId}
            onChange={onChooseExample}
            inputId="analyze-param-example-image-modal"
          />
        </div>

        <details className="analyze-settings-section analyze-manual-selection">
          <summary>
            Manual adjustments
            <span className="muted">{` ${availableImages.length} not selected / ${stagedImages.length} selected`}</span>
          </summary>
          <p className="muted analyze-settings-help">
            Add or remove individual images or whole parts after the query. Applying a query again replaces these changes.
          </p>
          <div className="analyze-source-modal-grid">
            <SourcePartColumn
              title="Not selected"
              description="Images in loaded parts that are not in the processing set."
              parts={parts}
              imagesByPart={imagesByPart}
              filterImage={(image) => !processImageSet.has(String(imageIdFor(image)))}
              dropzoneTestId="analyze-loaded-dropzone"
              partClick={onMovePart}
              emptyMessage="Every loaded image is selected."
              processImageSet={processImageSet}
              onChooseExample={onChooseExample}
              onDragStart={onDragStart}
              onDrop={() => onDrop('loaded')}
              onMoveImage={onMoveImage}
              onRemoveImage={onRemoveImage}
              hasVisibleContent={availableImages.length > 0}
            />

            <SourcePartColumn
              title="Process"
              description="Run Example uses the chosen example. Run uses this full processing set."
              parts={parts}
              imagesByPart={imagesByPart}
              filterImage={(image) => processImageSet.has(String(imageIdFor(image)))}
              dropzoneTestId="analyze-process-dropzone"
              partClick={onRemovePart}
              emptyMessage="Drop images or part names here."
              processImageSet={processImageSet}
              onChooseExample={onChooseExample}
              onDragStart={onDragStart}
              onDrop={() => onDrop('process')}
              onMoveImage={onMoveImage}
              onRemoveImage={onRemoveImage}
              hasVisibleContent={stagedImages.length > 0}
            />
          </div>
        </details>

        <div className="modal-footer">
          <button type="button" className="btn btn-primary" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default InputSelectionModal;
