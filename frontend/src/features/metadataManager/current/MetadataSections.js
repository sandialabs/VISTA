import React, { useId } from 'react';
import { CATEGORIES, groupByCategory } from './categories';

function Section({ category, rows, valueHeading }) {
  const headingId = useId();
  return (
    <details className={`mm-category mm-category-${category.key}`} open={category.key !== 'internal'}>
      <summary>
        <h4 id={headingId}>{category.label}</h4>
        <span className="mm-category-count">{rows.length} {rows.length === 1 ? 'key' : 'keys'}</span>
      </summary>
      <section aria-labelledby={headingId}>
        <p className="mm-help muted">{category.description}</p>
        {rows.length === 0 ? <p className="muted mm-category-empty">{category.empty}</p> : (
          <table className="mm-current-table" aria-label={`${category.label} metadata`}>
            <thead><tr><th scope="col">Key</th><th scope="col">{valueHeading}</th></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className={row.rowClass}>
                  <th scope="row" className="mm-current-key">{row.keyContent ?? row.key}</th>
                  <td className="mm-current-value">{row.content}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </details>
  );
}

/**
 * Metadata grouped into User supplied, Derived and Internal sections.
 * `entries` are `{key, category, content, keyContent?, rowClass?}`: content is
 * what the value cell shows, keyContent replaces the plain key name.
 */
export default function MetadataSections({ entries, valueHeading = 'Value' }) {
  const groups = groupByCategory(entries);
  return (
    <div className="mm-categories">
      {CATEGORIES.map((category) => (
        <Section key={category.key} category={category} rows={groups[category.key]} valueHeading={valueHeading} />
      ))}
    </div>
  );
}
