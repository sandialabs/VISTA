import React from 'react';

const MAX_VALUES_SHOWN = 5;

/** True when every shown image has this one value (show it plainly). */
export function isUniform(entry, matched, single) {
  return single || (entry.distinct_values === 1 && entry.image_count === matched);
}

/**
 * The values of one key across the images shown, with image counts.
 * `renderValue(value)` may wrap each value (for example to make it editable).
 */
export default function ValueList({ entry, matched, single, renderValue = (value) => value }) {
  const values = entry.values || [];
  if (isUniform(entry, matched, single)) {
    const text = values[0]?.value ?? '';
    return <span className="mm-current-text" title={text}>{renderValue(text)}</span>;
  }
  const shown = values.slice(0, MAX_VALUES_SHOWN);
  const more = entry.distinct_values - shown.length;
  return (
    <>
      <ul className="mm-current-values">
        {shown.map((value) => (
          <li key={value.value} title={value.value}>
            <span className="mm-current-text">{renderValue(value.value)}</span>
            <span className="mm-current-count">{value.count.toLocaleString()}</span>
          </li>
        ))}
      </ul>
      <span className="muted mm-current-note">
        {entry.distinct_values.toLocaleString()} distinct
        {more > 0 ? `, ${more.toLocaleString()} more not shown` : ''}
        {entry.image_count < matched ? `; on ${entry.image_count.toLocaleString()} of ${matched.toLocaleString()} images` : ''}
      </span>
    </>
  );
}
