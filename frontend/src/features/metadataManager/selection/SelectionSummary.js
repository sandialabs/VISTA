import React from 'react';

/** "N of M images match" plus the first matching filenames. */
export default function SelectionSummary({ count }) {
  const { loading, result, error, problems } = count;
  if (problems.length) return <p className="muted mm-summary" role="status">{problems[0]}</p>;
  if (error) return <p className="error-message mm-summary" role="alert">{error}</p>;
  if (!result) return <p className="muted mm-summary" role="status">Counting...</p>;
  const sample = Array.isArray(result.sample) ? result.sample : [];
  const matched = Number(result.matched) || 0;
  const total = Number(result.total) || 0;
  const shown = sample.length;
  return (
    <div className="mm-summary" aria-busy={loading}>
      <p role="status">
        <strong>{matched.toLocaleString()}</strong> of {total.toLocaleString()} images match
        {loading ? ' (updating)' : ''}.
      </p>
      {shown > 0 && (
        <details className="mm-sample">
          <summary>{shown < matched ? `First ${shown} matching filenames` : 'Matching filenames'}</summary>
          <ul>
            {sample.map((image) => <li key={image.id}>{image.filename}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}
