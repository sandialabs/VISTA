/**
 * Metadata categories shown in the Current metadata pane. The backend decides
 * each key's category (services/metadata_manager/categories.py); this file
 * only orders and labels them.
 */
export const CATEGORIES = [
  {
    key: 'user',
    label: 'User supplied',
    description: 'Entered by people at upload, extracted from filenames, or set here, such as lot number and modality.',
    empty: 'No user supplied metadata.',
  },
  {
    key: 'derived',
    label: 'Derived',
    description: 'Determined by VISTA from the data file, such as pixel_dtype, width and height.',
    empty: 'No derived metadata.',
  },
  {
    key: 'internal',
    label: 'Internal',
    description: 'Bookkeeping VISTA uses internally. Change these only if you know what uses them.',
    empty: 'No internal metadata.',
  },
];

const KNOWN = new Set(CATEGORIES.map((entry) => entry.key));

/** `{user: [...], derived: [...], internal: [...]}`; unknown categories count as user supplied. */
export function groupByCategory(entries) {
  const groups = Object.fromEntries(CATEGORIES.map((entry) => [entry.key, []]));
  (entries || []).forEach((entry) => {
    const category = KNOWN.has(entry.category) ? entry.category : 'user';
    groups[category].push(entry);
  });
  return groups;
}
