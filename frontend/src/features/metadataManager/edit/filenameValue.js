/**
 * The filename text that follows a key's name, used to propose a value for
 * "Extract from filename". Mirrors `value_after_key` in
 * backend/services/metadata_manager/operations.py; both are checked against
 * `__fixtures__/filenameValueCases.json`.
 */
const VALUE_DELIMITERS = new Set('_- .,;()[]{}'.split(''));
const KEY_VALUE_SEPARATORS = new Set('_-=: '.split(''));

function stripExtension(name) {
  const index = name.lastIndexOf('.');
  return index > 0 ? name.slice(0, index) : name;
}

function isAlphanumeric(char) {
  return /[\p{L}\p{N}]/u.test(char);
}

/** `lot_number` also matches `lot-number`, `lot number` and `lotnumber`. */
export function keyNameVariants(key) {
  const folded = String(key || '').toLowerCase();
  const words = folded.split(/[\s_-]+/).filter(Boolean);
  const variants = [folded];
  ['_', '-', ' ', ''].forEach((joiner) => {
    const candidate = words.join(joiner);
    if (candidate && !variants.includes(candidate)) variants.push(candidate);
  });
  return variants.filter(Boolean);
}

/** The value after `key` in `filename`, or null when the filename does not contain it. */
export function valueAfterKey(filename, key) {
  const stem = stripExtension(String(filename || ''));
  const folded = stem.toLowerCase();
  for (const name of keyNameVariants(key)) {
    let start = 0;
    let index = folded.indexOf(name, start);
    while (index >= 0) {
      start = index + 1;
      if (!(index > 0 && isAlphanumeric(folded[index - 1]))) {
        let position = index + name.length;
        while (position < stem.length && KEY_VALUE_SEPARATORS.has(stem[position])) position += 1;
        let end = position;
        while (end < stem.length && !VALUE_DELIMITERS.has(stem[end])) end += 1;
        if (end > position) return stem.slice(position, end);
      }
      index = folded.indexOf(name, start);
    }
  }
  return null;
}
