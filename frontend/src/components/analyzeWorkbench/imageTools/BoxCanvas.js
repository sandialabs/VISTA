import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BOX_HANDLES,
  boxFromPoints,
  handlePosition,
  isUsableBox,
  moveBox,
  resizeBox,
} from '../../../features/analyzeWorkbench/imageTools/boxGeometry';

const HANDLE_RADIUS_PX = 6;
const HANDLE_CURSORS = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize' };

function useUnitsPerPixel(ref, width) {
  const [unitsPerPx, setUnitsPerPx] = useState(width / 600);
  useEffect(() => {
    const element = ref.current;
    const measure = () => {
      const rendered = element?.getBoundingClientRect().width;
      if (rendered > 0) setUnitsPerPx(width / rendered);
    };
    measure();
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, width]);
  return unitsPerPx;
}

/**
 * Image with editable boxes. ``boxes`` are {x, y, width, height} in full-size
 * pixels of a ``width`` x ``height`` image shown from ``src``. With
 * ``multiple`` the user can add any number of boxes; otherwise drawing
 * replaces the single box.
 */
function BoxCanvas({ src, width, height, boxes, onChange, selectedIndex = -1, onSelect, multiple = false, editable = true, label, boxLabel = 'Box', boxClassName = '' }) {
  const svgRef = useRef(null);
  const [drag, setDrag] = useState(null);
  const unitsPerPx = useUnitsPerPixel(svgRef, width);

  const toImagePoint = useCallback((event) => {
    const rect = svgRef.current.getBoundingClientRect();
    const scaleX = rect.width > 0 ? width / rect.width : 1;
    const scaleY = rect.height > 0 ? height / rect.height : 1;
    return { x: (event.clientX - rect.left) * scaleX, y: (event.clientY - rect.top) * scaleY };
  }, [height, width]);

  const begin = useCallback((event, next) => {
    if (!editable || event.button > 0) return;
    event.preventDefault();
    event.stopPropagation();
    svgRef.current?.setPointerCapture?.(event.pointerId);
    setDrag({ ...next, start: toImagePoint(event), draft: next.draft || null });
  }, [editable, toImagePoint]);

  const draftFor = useCallback((current, point) => {
    if (current.mode === 'draw') return boxFromPoints(current.start, point, width, height);
    const original = boxes[current.index];
    if (current.mode === 'move') return moveBox(original, point.x - current.start.x, point.y - current.start.y, width, height);
    return resizeBox(original, current.handle, point, width, height);
  }, [boxes, height, width]);

  const onPointerMove = useCallback((event) => {
    if (!drag) return;
    const point = toImagePoint(event);
    setDrag((current) => (current ? { ...current, draft: draftFor(current, point) } : current));
  }, [draftFor, drag, toImagePoint]);

  const onPointerUp = useCallback(() => {
    if (!drag) return;
    const { draft, mode, index } = drag;
    setDrag(null);
    if (!isUsableBox(draft)) return;
    if (mode === 'draw') {
      const next = multiple ? [...boxes, draft] : [draft];
      onChange(next);
      onSelect?.(next.length - 1);
    } else {
      onChange(boxes.map((box, position) => (position === index ? draft : box)));
    }
  }, [boxes, drag, multiple, onChange, onSelect]);

  const onKeyDown = useCallback((event) => {
    if (!editable || selectedIndex < 0 || !['Delete', 'Backspace'].includes(event.key)) return;
    event.preventDefault();
    onChange(boxes.filter((_, position) => position !== selectedIndex));
    onSelect?.(-1);
  }, [boxes, editable, onChange, onSelect, selectedIndex]);

  const shown = boxes.map((box, index) => (
    drag && drag.mode !== 'draw' && drag.index === index && drag.draft ? drag.draft : box
  ));
  const drawing = drag?.mode === 'draw' && drag.draft ? drag.draft : null;
  const radius = HANDLE_RADIUS_PX * unitsPerPx;

  return (
    <div
      className="analyze-box-canvas"
      // Keep the image's proportions and at most 62vh tall.
      style={{ aspectRatio: `${width} / ${height}`, width: `min(100%, calc(62vh * ${width / height}))` }}
    >
      {src ? <img src={src} alt={label} draggable={false} /> : <div className="analyze-box-canvas-empty" />}
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="application"
        aria-label={`${label}${editable ? '. Drag to draw a box; drag a box or its anchor points to edit it.' : ''}`}
        tabIndex={editable ? 0 : -1}
        onPointerDown={(event) => {
          if (!editable) return;
          onSelect?.(-1);
          begin(event, { mode: 'draw' });
        }}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDrag(null)}
        onKeyDown={onKeyDown}
        className={editable ? 'editable' : ''}
      >
        {shown.map((box, index) => {
          const selected = index === selectedIndex;
          return (
            <g key={`box-${index}`} data-testid={`analyze-box-${index}`} className={selected ? 'selected' : ''}>
              <rect
                x={box.x}
                y={box.y}
                width={box.width}
                height={box.height}
                className={`analyze-box ${boxClassName}`.trim()}
                aria-label={`${boxLabel} ${index + 1}`}
                onPointerDown={(event) => {
                  onSelect?.(index);
                  begin(event, { mode: 'move', index });
                }}
              />
              {editable && selected && BOX_HANDLES.map((handle) => {
                const point = handlePosition(box, handle);
                return (
                  <circle
                    key={handle}
                    cx={point.x}
                    cy={point.y}
                    r={radius}
                    className="analyze-box-handle"
                    data-testid={`analyze-box-${index}-handle-${handle}`}
                    style={{ cursor: HANDLE_CURSORS[handle] }}
                    onPointerDown={(event) => begin(event, { mode: 'resize', index, handle })}
                  />
                );
              })}
            </g>
          );
        })}
        {drawing && <rect {...drawing} className="analyze-box drawing" />}
      </svg>
    </div>
  );
}

export default BoxCanvas;
