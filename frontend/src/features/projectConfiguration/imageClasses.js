// Shared rules for project image classes (mirror backend/schemas/image_classes.py).

export const IMAGE_CLASS_NAME_MAX_LENGTH = 255;
export const IMAGE_CLASS_DEFINITION_MAX_LENGTH = 2000;

// Control/format characters (the backend rejects them in names).
// eslint-disable-next-line no-control-regex
const NAME_FORBIDDEN_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/;

export function foldClassName(name) {
  return String(name || '').trim().toLowerCase();
}

/** Return a user-facing problem with `name`, or '' when it is acceptable. */
export function getImageClassNameProblem(name, classes = [], excludeId = null) {
  const trimmed = String(name || '').trim();
  if (!trimmed) return 'Enter a class name.';
  if (trimmed.length > IMAGE_CLASS_NAME_MAX_LENGTH) {
    return `Class names can be at most ${IMAGE_CLASS_NAME_MAX_LENGTH} characters.`;
  }
  if (NAME_FORBIDDEN_CHARACTERS.test(trimmed)) return 'Class names cannot contain tabs or control characters.';
  const folded = trimmed.toLowerCase();
  const duplicate = (classes || []).some(
    (imageClass) => String(imageClass.id) !== String(excludeId) && foldClassName(imageClass.name) === folded,
  );
  return duplicate ? 'A class with this name already exists.' : '';
}

export function getImageClassDefinitionProblem(definition) {
  if (String(definition || '').trim().length > IMAGE_CLASS_DEFINITION_MAX_LENGTH) {
    return `Definitions can be at most ${IMAGE_CLASS_DEFINITION_MAX_LENGTH} characters.`;
  }
  return '';
}

/** Readable message from an apiJson error (string or pydantic list detail). */
export function getImageClassErrorMessage(error, fallback) {
  const detail = error?.payload?.detail;
  if (typeof detail === 'string' && detail) return detail;
  if (Array.isArray(detail) && detail.length > 0) {
    const messages = detail
      .map((entry) => (typeof entry === 'string' ? entry : entry?.msg))
      .filter((entry) => typeof entry === 'string' && entry)
      .map((message) => message.replace(/^Value error, /, ''));
    if (messages.length > 0) return messages.join(' ');
  }
  if (error?.status === 403) return 'This project is read-only.';
  return fallback;
}

/** Drop malformed entries; keep the backend's oldest-first order. */
export function sanitizeImageClasses(classes) {
  return Array.isArray(classes) ? classes.filter((entry) => entry && entry.id && typeof entry.name === 'string') : [];
}
