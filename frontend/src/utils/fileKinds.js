// Detection helpers for text files stored as images, mirroring
// backend/services/images/file_kinds.py so the UI shows a text view
// instead of a broken <img> for these files.

const TEXT_EXTENSIONS = new Set([
  '.txt',
  '.csv',
  '.tsv',
  '.json',
  '.log',
  '.md',
  '.yaml',
  '.yml',
  '.xml',
]);

const TEXT_CONTENT_TYPES = new Set(['application/json']);

function extensionOf(filename) {
  if (!filename) return '';
  const match = /\.[^./\\]+$/.exec(String(filename));
  return match ? match[0].toLowerCase() : '';
}

export function isTextExtension(filename) {
  return TEXT_EXTENSIONS.has(extensionOf(filename));
}

export function isTextContentType(contentType) {
  if (!contentType) return false;
  const base = String(contentType).split(';')[0].trim().toLowerCase();
  if (!base) return false;
  return base.startsWith('text/') || TEXT_CONTENT_TYPES.has(base);
}

// filename and content_type are the two signals the UI has available
// (no byte sniffing client-side); either one is enough.
export function isTextFile({ filename, content_type: contentType } = {}) {
  return isTextExtension(filename) || isTextContentType(contentType);
}
