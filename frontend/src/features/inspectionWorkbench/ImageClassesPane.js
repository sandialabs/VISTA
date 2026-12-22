import { useMemo, useState } from 'react';

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'unlabelled', label: 'Unlabelled' },
  { value: 'labelled', label: 'Labelled' },
];

function classTitle(imageClass) {
  return imageClass.description ? `${imageClass.name}: ${imageClass.description}` : imageClass.name;
}

function SelectedImageClasses({ entry, position, total, onStep, imageClasses }) {
  const { classes, classesLoaded, getImageClassifications, toggleImageClass, isPending, readOnly } = imageClasses;
  const applied = getImageClassifications(entry.imageId);
  const loaded = applied !== null;
  const appliedIds = new Set((applied || []).map((item) => String(item.class_id)));
  const appliedCount = classes.filter((imageClass) => appliedIds.has(String(imageClass.id))).length;

  return (
    <section className="image-classes-selected" aria-label={`Image classes for ${entry.label}`} data-testid="image-classes-selected">
      <div className="image-classes-selected-header">
        <div className="image-classes-selected-title">
          <span className="image-classes-eyebrow">Selected image</span>
          <strong title={entry.label}>{entry.label}</strong>
          {(entry.partLabel || entry.overlayLabel) && (
            <small>{[entry.partLabel, entry.overlayLabel].filter(Boolean).join(' · ')}</small>
          )}
        </div>
        <div className="image-classes-stepper" role="group" aria-label="Step through images">
          <button
            type="button"
            className="btn btn-secondary btn-small"
            aria-label="Previous image"
            disabled={total < 2}
            onClick={() => onStep(-1)}
          >
            ‹
          </button>
          <span aria-live="polite">{position > 0 ? `${position} / ${total}` : `– / ${total}`}</span>
          <button
            type="button"
            className="btn btn-secondary btn-small"
            aria-label="Next image"
            disabled={total < 2}
            onClick={() => onStep(1)}
          >
            ›
          </button>
        </div>
      </div>
      {position === 0 && total > 0 && (
        <p className="muted image-classes-note">This image is hidden by the current filters.</p>
      )}
      {!classesLoaded ? (
        <p className="muted image-classes-note">Loading image classes…</p>
      ) : classes.length === 0 ? (
        <p className="muted image-classes-note">
          No image classes are defined. Add them in Project Configuration &gt; General &gt; Image Classes.
        </p>
      ) : (
        <>
          <p className="image-classes-count" aria-live="polite">
            {loaded ? `${appliedCount} of ${classes.length} classes applied` : 'Loading labels…'}
          </p>
          <ul className="image-classes-options">
            {classes.map((imageClass) => {
              const classId = String(imageClass.id);
              const selected = appliedIds.has(classId);
              const busy = isPending(entry.imageId, classId);
              return (
                <li key={classId}>
                  <label
                    className={`image-classes-option${selected ? ' selected' : ''}${busy ? ' pending' : ''}`}
                    title={classTitle(imageClass)}
                  >
                    <input
                      type="checkbox"
                      checked={selected}
                      disabled={readOnly || busy || !loaded}
                      aria-label={`${imageClass.name} image class for ${entry.label}`}
                      onChange={() => toggleImageClass(entry.imageId, classId)}
                    />
                    <span className="image-classes-option-text">
                      <span className="image-classes-option-name">{imageClass.name}</span>
                      {imageClass.description && (
                        <span className="image-classes-option-definition">{imageClass.description}</span>
                      )}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

/**
 * Inspection right-column "Classes" tab. Image classes are assigned per
 * image: the top card edits the selected tile's image (step with ‹ ›); the
 * list below shows every image in view with its classes and selects it.
 */
export function ImageClassesPane({
  entries,
  selectedEntry,
  selectedIndex,
  onSelectImage,
  imageClasses,
  selectedPart,
  isAllImagesSelection = false,
}) {
  const [filter, setFilter] = useState('all');
  const { classesById, getImageClassifications, readOnly, error, clearError } = imageClasses;

  const rows = useMemo(() => entries.map((entry) => {
    const applied = getImageClassifications(entry.imageId);
    const appliedClasses = (applied || [])
      .map((item) => classesById.get(String(item.class_id)))
      .filter(Boolean);
    return { entry, loaded: applied !== null, appliedClasses };
  }), [classesById, entries, getImageClassifications]);

  const labelledCount = rows.filter((row) => row.appliedClasses.length > 0).length;
  const visibleRows = rows.filter((row) => {
    if (filter === 'labelled') return row.appliedClasses.length > 0;
    if (filter === 'unlabelled') return row.loaded && row.appliedClasses.length === 0;
    return true;
  });

  const step = (delta) => {
    if (entries.length === 0) return;
    const start = selectedIndex >= 0 ? selectedIndex : (delta > 0 ? -1 : 0);
    const next = (start + delta + entries.length) % entries.length;
    onSelectImage(entries[next]);
  };

  const scope = isAllImagesSelection
    ? 'All images in view'
    : `For selected part: ${selectedPart?.serial_number || selectedPart?.display_name || 'No part selected'}`;

  return (
    <section
      className="workbench-tabbed-panel image-classes-pane"
      data-layout-region="image_classes"
      aria-label="Image classes"
    >
      <p className="muted image-classes-scope">{scope}</p>
      {readOnly && <p className="muted image-classes-note">Read-only project: classes cannot be changed.</p>}
      {error && (
        <div className="image-class-error" role="alert">
          {error}
          {clearError && (
            <button type="button" className="image-classes-dismiss" aria-label="Dismiss error" onClick={clearError}>×</button>
          )}
        </div>
      )}

      {selectedEntry ? (
        <SelectedImageClasses
          entry={selectedEntry}
          position={selectedIndex + 1}
          total={entries.length}
          onStep={step}
          imageClasses={imageClasses}
        />
      ) : (
        <p className="muted image-classes-note">
          {entries.length === 0 ? 'No images in view.' : 'Select an image tile to assign classes.'}
        </p>
      )}

      {entries.length > 0 && (
        <section className="image-classes-overview" aria-label="Images in view">
          <div className="image-classes-overview-header">
            <h4>
              Images
              <span className="image-classes-overview-count">{`${labelledCount} of ${entries.length} labelled`}</span>
            </h4>
            <div className="annotation-list-tabs image-classes-filter" role="tablist" aria-label="Image class filter">
              {FILTERS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="tab"
                  aria-selected={filter === option.value}
                  className={`annotation-list-tab ${filter === option.value ? 'active' : ''}`}
                  onClick={() => setFilter(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          {visibleRows.length === 0 ? (
            <p className="muted image-classes-note">
              {filter === 'unlabelled' ? 'Every image has a class.' : 'No labelled images yet.'}
            </p>
          ) : (
            <ul className="image-classes-image-list" data-testid="image-classes-image-list">
              {visibleRows.map(({ entry, loaded, appliedClasses }) => {
                const isSelected = selectedEntry?.imageId === entry.imageId;
                return (
                  <li key={entry.key}>
                    <button
                      type="button"
                      className={`image-classes-image-row${isSelected ? ' selected' : ''}`}
                      aria-current={isSelected ? 'true' : undefined}
                      aria-label={`Select ${entry.label}${appliedClasses.length > 0 ? `, classes: ${appliedClasses.map((item) => item.name).join(', ')}` : loaded ? ', no classes' : ''}`}
                      onClick={() => onSelectImage(entry)}
                    >
                      <span className="image-classes-image-name" title={entry.label}>
                        {entry.label}
                        {entry.partLabel && <small>{entry.partLabel}</small>}
                      </span>
                      <span className="image-classes-image-chips" aria-hidden="true">
                        {!loaded && <span className="muted">…</span>}
                        {loaded && appliedClasses.length === 0 && <span className="image-classes-none">No classes</span>}
                        {appliedClasses.map((imageClass) => (
                          <span key={imageClass.id} className="image-class-chip">{imageClass.name}</span>
                        ))}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </section>
  );
}
