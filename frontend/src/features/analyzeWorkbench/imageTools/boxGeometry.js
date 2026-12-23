// Box math for the Align and Crop editors. Boxes are {x, y, width, height}
// in full-size image pixels; crop boxes are stored as {left, top, right,
// bottom} edges (see backend geometry_methods.crop_edges).
export const MIN_BOX_SIZE = 4;
export const BOX_HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export function boxFromPoints(start, end, width, height) {
  const x1 = clamp(Math.min(start.x, end.x), 0, width);
  const y1 = clamp(Math.min(start.y, end.y), 0, height);
  const x2 = clamp(Math.max(start.x, end.x), 0, width);
  const y2 = clamp(Math.max(start.y, end.y), 0, height);
  return roundBox({ x: x1, y: y1, width: x2 - x1, height: y2 - y1 });
}

export function roundBox(box) {
  return {
    x: Math.round(box.x),
    y: Math.round(box.y),
    width: Math.round(box.width),
    height: Math.round(box.height),
  };
}

export function isUsableBox(box) {
  return Boolean(box) && box.width >= MIN_BOX_SIZE && box.height >= MIN_BOX_SIZE;
}

export function moveBox(box, dx, dy, width, height) {
  return roundBox({
    ...box,
    x: clamp(box.x + dx, 0, Math.max(0, width - box.width)),
    y: clamp(box.y + dy, 0, Math.max(0, height - box.height)),
  });
}

/** Drag one handle of ``box`` to ``point``; the opposite edges stay put. */
export function resizeBox(box, handle, point, width, height) {
  let left = box.x;
  let top = box.y;
  let right = box.x + box.width;
  let bottom = box.y + box.height;
  const px = clamp(point.x, 0, width);
  const py = clamp(point.y, 0, height);
  if (handle.includes('w')) left = Math.min(px, right - MIN_BOX_SIZE);
  if (handle.includes('e')) right = Math.max(px, left + MIN_BOX_SIZE);
  if (handle.includes('n')) top = Math.min(py, bottom - MIN_BOX_SIZE);
  if (handle.includes('s')) bottom = Math.max(py, top + MIN_BOX_SIZE);
  left = clamp(left, 0, width);
  top = clamp(top, 0, height);
  right = clamp(right, 0, width);
  bottom = clamp(bottom, 0, height);
  return roundBox({ x: left, y: top, width: right - left, height: bottom - top });
}

export function handlePosition(box, handle) {
  const x = handle.includes('w') ? box.x : handle.includes('e') ? box.x + box.width : box.x + box.width / 2;
  const y = handle.includes('n') ? box.y : handle.includes('s') ? box.y + box.height : box.y + box.height / 2;
  return { x, y };
}

export function cropBoxToRect(cropBox) {
  if (!cropBox || typeof cropBox !== 'object') return null;
  const values = ['left', 'top', 'right', 'bottom'].map((key) => Number(cropBox[key]));
  if (!values.every(Number.isFinite)) return null;
  const [left, top, right, bottom] = values;
  return {
    x: Math.min(left, right),
    y: Math.min(top, bottom),
    width: Math.abs(right - left),
    height: Math.abs(bottom - top),
  };
}

export function rectToCropBox(rect) {
  return {
    left: Math.round(rect.x),
    top: Math.round(rect.y),
    right: Math.round(rect.x + rect.width),
    bottom: Math.round(rect.y + rect.height),
  };
}

/** Set one crop edge from a typed pixel value, clamped to the image. */
export function withCropEdge(cropBox, edge, value, width, height) {
  const base = cropBoxToRect(cropBox) ? cropBox : { left: 0, top: 0, right: width, bottom: height };
  const limit = edge === 'left' || edge === 'right' ? width : height;
  const parsed = Number.parseInt(value, 10);
  const next = { ...base, [edge]: clamp(Number.isFinite(parsed) ? parsed : 0, 0, limit) };
  return next;
}

/** The other side of a locked-aspect resize for an image of inWidth x inHeight. */
export function lockedSide(value, changed, inWidth, inHeight) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0 || !inWidth || !inHeight) return 0;
  return changed === 'width'
    ? Math.max(1, Math.round((parsed * inHeight) / inWidth))
    : Math.max(1, Math.round((parsed * inWidth) / inHeight));
}

/** Output size the backend will produce (mirrors geometry_methods.resize_target). */
export function resizeTarget({ width, height, lockAspectRatio }, inWidth, inHeight) {
  let w = Math.max(0, Number.parseInt(width, 10) || 0);
  let h = Math.max(0, Number.parseInt(height, 10) || 0);
  if (lockAspectRatio && inWidth && inHeight) {
    if (w > 0) h = Math.round((w * inHeight) / inWidth);
    else if (h > 0) w = Math.round((h * inWidth) / inHeight);
  }
  return { width: w || inWidth || 0, height: h || inHeight || 0 };
}
