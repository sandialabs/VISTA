import React, { useState } from 'react';

/**
 * Renders only the rows in view (fixed row height), so long previews stay
 * fast. Calls `onEndReached` when the last loaded rows scroll into view.
 */
export default function VirtualList({ items, rowHeight = 34, height = 360, overscan = 8, renderRow, onEndReached, label }) {
  const [scrollTop, setScrollTop] = useState(0);
  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const visible = Math.ceil(height / rowHeight) + overscan * 2;
  const last = Math.min(items.length, first + visible);
  const handleScroll = (event) => {
    const { scrollTop: top, scrollHeight, clientHeight } = event.currentTarget;
    setScrollTop(top);
    if (onEndReached && top + clientHeight >= scrollHeight - rowHeight * 4) onEndReached();
  };
  return (
    <div className="mm-virtual" role="list" aria-label={label} style={{ maxHeight: height }} onScroll={handleScroll}>
      <div style={{ height: items.length * rowHeight, position: 'relative' }}>
        {items.slice(first, last).map((item, offset) => (
          <div key={item.key || item.image_id || first + offset} role="listitem" className="mm-virtual-row"
            style={{ position: 'absolute', top: (first + offset) * rowHeight, height: rowHeight, left: 0, right: 0 }}>
            {renderRow(item, first + offset)}
          </div>
        ))}
      </div>
    </div>
  );
}
