import React from 'react';

/** The staged changes, in the order they will apply. */
export default function StagedList({ changes }) {
  if (!changes.length) return null;
  return (
    <div className="mm-staged">
      <h4>Staged changes ({changes.length})</h4>
      <ol aria-label="Staged changes">
        {changes.map((change) => <li key={change.id}>{change.description}</li>)}
      </ol>
    </div>
  );
}
