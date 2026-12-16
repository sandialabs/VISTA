import React, { useId } from 'react';

/** "Show: all selected images | one of the matching images". */
export default function ShowPicker({ sample, matched, value, onChange }) {
  const id = useId();
  if (!sample.length) return null;
  return (
    <div className="mm-current-picker">
      <label htmlFor={id}>Show</label>
      <select id={id} className="form-control" value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">All {matched.toLocaleString()} selected image(s)</option>
        {sample.map((image) => <option key={image.id} value={image.id}>{image.filename}</option>)}
      </select>
      {sample.length < matched && <p className="mm-help muted">The first {sample.length} matching images are listed.</p>}
    </div>
  );
}
