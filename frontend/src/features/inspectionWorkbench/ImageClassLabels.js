import { useEffect, useId, useRef, useState } from 'react';

function stop(event) {
  event.stopPropagation();
}

/**
 * Whole-image class labels for one image.
 *
 * - `variant="compact"` (part view tiles): applied classes as chips plus a
 *   "Classes" button that opens a small checklist popover.
 * - `variant="panel"` (single image view): every project class as a compact
 *   checkbox; the definition is shown in the tooltip.
 *
 * All events stop propagating so tile selection, fullscreen opening and the
 * document-level inspection hotkeys never fire from inside the control.
 */
export function ImageClassLabels({ imageId, imageLabel = '', imageClasses, variant = 'compact' }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const popoverId = useId();
  const {
    enabled, classes = [], classesLoaded, classesById, getImageClassifications,
    toggleImageClass, isPending, readOnly, error,
  } = imageClasses || {};

  useEffect(() => {
    if (!open) return undefined;
    const handlePointer = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    };
    const handleKey = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointer);
    document.addEventListener('keydown', handleKey, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointer);
      document.removeEventListener('keydown', handleKey, true);
    };
  }, [open]);

  if (!enabled || !imageId) return null;
  const applied = getImageClassifications(imageId);
  const loaded = applied !== null;
  const appliedIds = new Set((applied || []).map((entry) => String(entry.class_id)));
  const appliedClasses = (applied || [])
    .map((entry) => classesById.get(String(entry.class_id)))
    .filter(Boolean);
  const name = imageLabel || 'image';

  // One compact checkbox row per class; the definition is in the tooltip.
  const renderCheckItem = (imageClass) => {
    const classId = String(imageClass.id);
    const selected = appliedIds.has(classId);
    const busy = isPending(imageId, classId);
    return (
      <li key={classId}>
        <label
          className={`image-class-check${selected ? ' selected' : ''}${busy ? ' pending' : ''}`}
          title={imageClass.description ? `${imageClass.name}: ${imageClass.description}` : imageClass.name}
        >
          <input
            type="checkbox"
            checked={selected}
            aria-label={`${imageClass.name} image class for ${name}`}
            disabled={readOnly || busy || !loaded}
            onClick={stop}
            onChange={() => toggleImageClass(imageId, classId)}
          />
          <span className="image-class-check-name">{imageClass.name}</span>
        </label>
      </li>
    );
  };

  const emptyMessage = !classesLoaded
    ? 'Loading image classes…'
    : 'No image classes are defined. Add them in Project Configuration > General > Image Classes.';

  if (variant === 'panel') {
    // Single image view: a compact checklist (definitions in the tooltip) so
    // the annotation list below keeps most of the height.
    return (
      <section
        className="image-class-panel image-class-panel-compact"
        aria-label={`Image classes for ${name}`}
        data-testid="fullscreen-image-classes"
        onClick={stop}
        onKeyDown={stop}
      >
        <div className="image-class-panel-header">
          <h4>Image Classes</h4>
          <span className="image-class-panel-count" aria-label={`${appliedClasses.length} applied`}>
            {appliedClasses.length}
          </span>
          {readOnly && <span className="muted image-class-panel-note">Read-only</span>}
          {classes.length > 0 && !loaded && <span className="muted image-class-panel-note">Loading…</span>}
        </div>
        {error && <p className="image-class-error" role="alert">{error}</p>}
        {classes.length === 0 ? (
          <p className="muted image-class-empty">{emptyMessage}</p>
        ) : (
          <ul className="image-class-checklist">
            {classes.map(renderCheckItem)}
          </ul>
        )}
      </section>
    );
  }

  return (
    <div
      ref={rootRef}
      className="image-class-labels"
      data-testid="tile-image-classes"
      onClick={stop}
      onKeyDown={stop}
      onPointerDown={stop}
    >
      <ul className="image-class-chips" aria-label={`Image classes applied to ${name}`}>
        {appliedClasses.map((imageClass) => (
          <li key={imageClass.id} className="image-class-chip" title={imageClass.description || imageClass.name}>
            {imageClass.name}
          </li>
        ))}
        {loaded && appliedClasses.length === 0 && (
          <li className="image-class-chip image-class-chip-empty">No classes</li>
        )}
      </ul>
      {/* Anchor: the popover opens directly under this button, right-aligned. */}
      <div className="image-class-menu-anchor">
        <button
          type="button"
          className="image-class-menu-button"
          aria-haspopup="true"
          aria-expanded={open}
          aria-controls={open ? popoverId : undefined}
          aria-label={`Edit image classes for ${name}`}
          onClick={(event) => {
            event.stopPropagation();
            setOpen((value) => !value);
          }}
        >
          Classes
          <span aria-hidden="true">▾</span>
        </button>
        {open && (
          <div id={popoverId} className="image-class-popover" role="group" aria-label={`Image classes for ${name}`}>
            {error && <p className="image-class-error" role="alert">{error}</p>}
            {classes.length === 0 ? (
              <p className="muted image-class-empty">{emptyMessage}</p>
            ) : (
              <ul className="image-class-checklist">
                {classes.map(renderCheckItem)}
              </ul>
            )}
            {readOnly && <p className="muted image-class-empty">Read-only project.</p>}
          </div>
        )}
      </div>
    </div>
  );
}
