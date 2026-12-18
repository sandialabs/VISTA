import React from 'react';
import MetadataSections from '../current/MetadataSections';
import ValueList from '../current/ValueList';

function signature(entry) {
  return JSON.stringify([entry.image_count, entry.distinct_values, entry.values]);
}

/**
 * Compare key summaries before and after the staged changes: every key of
 * either side, marked added, removed, changed or unchanged.
 */
export function compareKeys(beforeKeys, afterKeys) {
  const before = new Map((beforeKeys || []).map((entry) => [entry.key, entry]));
  const after = new Map((afterKeys || []).map((entry) => [entry.key, entry]));
  const keys = [...new Set([...before.keys(), ...after.keys()])].sort((a, b) => a.localeCompare(b));
  return keys.map((key) => {
    const old = before.get(key);
    const next = after.get(key);
    let state = 'unchanged';
    if (!old) state = 'added';
    else if (!next) state = 'removed';
    else if (signature(old) !== signature(next)) state = 'changed';
    return { key, before: old, after: next, state };
  });
}

const BADGES = { added: 'added', removed: 'removed', changed: 'changed' };

/** The metadata as it will be after the staged changes, with changes marked. */
export default function PreviewMetadata({ beforeKeys, afterKeys, view }) {
  const rows = compareKeys(beforeKeys, afterKeys);
  const matched = view.single ? 1 : view.matched;
  const entries = rows.map(({ key, before, after, state }) => ({
    key,
    category: (after || before).category,
    rowClass: `mm-preview-row mm-preview-${state}`,
    keyContent: (
      <>
        {key}
        {BADGES[state] && <span className={`mm-badge mm-badge-${state}`}>{BADGES[state]}</span>}
      </>
    ),
    content: after ? (
      <ValueList entry={after} matched={matched} single={view.single} />
    ) : (
      <span className="mm-removed-values">
        <ValueList entry={before} matched={matched} single={view.single} />
      </span>
    ),
  }));
  return (
    <div className="mm-preview-metadata" aria-label="Metadata after the changes">
      <MetadataSections entries={entries} valueHeading={view.single ? 'Value' : 'Values (images)'} />
    </div>
  );
}
