import React from 'react';
import VirtualList from './VirtualList';
import './preview.css';

function show(value) {
  if (value === null) return 'null';
  if (typeof value === 'string') return value === '' ? '""' : value;
  return JSON.stringify(value);
}

export function describeChange(key, change) {
  if (!('from' in change)) return `${key}: added ${show(change.to)}`;
  if (!('to' in change)) return `${key}: removed (was ${show(change.from)})`;
  return `${key}: ${show(change.from)} → ${show(change.to)}`;
}

export function DiffRow({ item }) {
  const text = Object.entries(item.changes).map(([key, change]) => describeChange(key, change)).join('; ');
  const detail = [text, ...item.conflicts].filter(Boolean).join(' | ');
  return (
    <div className="mm-diff-row" title={`${item.filename}\n${detail}`}>
      <span className="mm-diff-file">{item.filename}</span>
      <span className="mm-diff-changes">
        {text || <span className="muted">no change</span>}
        {item.conflicts.length > 0 && <span className="mm-conflict"> {item.conflicts.join(' ')}</span>}
      </span>
    </div>
  );
}

/** Summary counts, per-key totals and the per-image diff list of a preview. */
export default function PreviewPanel({ preview }) {
  const { result, items, filters, stale } = preview;
  if (!result) return null;
  const { summary } = result;
  return (
    <div className="mm-preview">
      {stale && <p className="error-message" role="alert">The images changed since this preview. Preview again before confirming.</p>}
      <dl className="mm-counts" aria-label="Preview summary">
        <div><dt>Selected</dt><dd>{summary.selected}</dd></div>
        <div><dt>Images changed</dt><dd>{summary.changed}</dd></div>
        <div><dt>Unchanged</dt><dd>{summary.unchanged}</dd></div>
        <div><dt>Keys added</dt><dd>{summary.added}</dd></div>
        <div><dt>Values changed</dt><dd>{summary.modified}</dd></div>
        <div><dt>Keys removed</dt><dd>{summary.removed}</dd></div>
        <div><dt>Conflicts</dt><dd>{summary.conflicts}</dd></div>
      </dl>
      {result.per_key.length > 0 && (
        <table className="mm-key-totals" aria-label="Changes per key">
          <thead><tr><th scope="col">Key</th><th scope="col">Added</th><th scope="col">Changed</th><th scope="col">Removed</th></tr></thead>
          <tbody>
            {result.per_key.map((totals) => (
              <tr key={totals.key} className={filters.key === totals.key ? 'active' : ''}>
                <td>
                  <button type="button" className="mm-link" aria-pressed={filters.key === totals.key}
                    onClick={() => preview.setFilters({ key: filters.key === totals.key ? null : totals.key })}>
                    {totals.key}
                  </button>
                </td>
                <td>{totals.added}</td><td>{totals.changed}</td><td>{totals.removed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="mm-preview-filters">
        <label className="mm-inline-check">
          <input type="checkbox" checked={filters.changed_only}
            onChange={(event) => preview.setFilters({ changed_only: event.target.checked })} />
          Changed images only
        </label>
        {filters.key && (
          <button type="button" className="btn btn-small btn-secondary" onClick={() => preview.setFilters({ key: null })}>
            Show all keys (filtered by {filters.key})
          </button>
        )}
        <span className="muted">Showing {items.length} of {result.item_total}</span>
      </div>
      {items.length === 0 ? (
        <p className="muted">No images to show with these filters.</p>
      ) : (
        <VirtualList items={items} label="Per-image changes" onEndReached={preview.loadMore}
          renderRow={(item) => <DiffRow item={item} />} />
      )}
    </div>
  );
}
