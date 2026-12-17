import {
  IMAGE_CLASS_DEFINITION_MAX_LENGTH,
  IMAGE_CLASS_NAME_MAX_LENGTH,
  foldClassName,
  getImageClassDefinitionProblem,
  getImageClassErrorMessage,
  getImageClassNameProblem,
  sanitizeImageClasses,
} from '../imageClasses';

const classes = [
  { id: 'c1', name: 'Porosity' },
  { id: 'c2', name: 'Crack' },
];

describe('foldClassName', () => {
  test('trims and lowercases, tolerating missing values', () => {
    expect(foldClassName('  PoroSity ')).toBe('porosity');
    expect(foldClassName(null)).toBe('');
    expect(foldClassName(undefined)).toBe('');
  });
});

describe('getImageClassNameProblem', () => {
  test('requires a non-blank name', () => {
    expect(getImageClassNameProblem('')).toBe('Enter a class name.');
    expect(getImageClassNameProblem('   ')).toBe('Enter a class name.');
    expect(getImageClassNameProblem(null)).toBe('Enter a class name.');
  });

  test('accepts a name at the length limit and rejects one past it', () => {
    expect(getImageClassNameProblem('a'.repeat(IMAGE_CLASS_NAME_MAX_LENGTH))).toBe('');
    expect(getImageClassNameProblem('a'.repeat(IMAGE_CLASS_NAME_MAX_LENGTH + 1))).toMatch(/at most 255/);
  });

  test('measures the trimmed name', () => {
    expect(getImageClassNameProblem(`  ${'a'.repeat(IMAGE_CLASS_NAME_MAX_LENGTH)}  `)).toBe('');
  });

  test.each([
    ['tab', 'Bad\tName'],
    ['newline', 'Bad\nName'],
    ['NUL', 'Bad\u0000Name'],
    ['DEL', 'Bad\u007fName'],
    ['zero-width space', 'Bad\u200bName'],
    ['bidi override', 'Bad\u202eName'],
    ['BOM', 'Bad\ufeffName'],
  ])('rejects %s characters', (_, name) => {
    expect(getImageClassNameProblem(name)).toMatch(/control characters/);
  });

  test('accepts unicode letters, punctuation and emoji', () => {
    expect(getImageClassNameProblem('Überhitzung – Zone 2 (α) 🔥')).toBe('');
  });

  test('rejects duplicates ignoring case and surrounding whitespace', () => {
    expect(getImageClassNameProblem(' porosity ', classes)).toBe('A class with this name already exists.');
    expect(getImageClassNameProblem('CRACK', classes)).toBe('A class with this name already exists.');
    expect(getImageClassNameProblem('Inclusion', classes)).toBe('');
  });

  test('ignores the class being edited, comparing ids as strings', () => {
    expect(getImageClassNameProblem('porosity', classes, 'c1')).toBe('');
    expect(getImageClassNameProblem('porosity', [{ id: 7, name: 'Porosity' }], '7')).toBe('');
    expect(getImageClassNameProblem('crack', classes, 'c1')).toBe('A class with this name already exists.');
  });

  test('tolerates a missing class list', () => {
    expect(getImageClassNameProblem('Porosity', null)).toBe('');
  });
});

describe('getImageClassDefinitionProblem', () => {
  test('allows empty and limit-length definitions, rejects longer ones', () => {
    expect(getImageClassDefinitionProblem('')).toBe('');
    expect(getImageClassDefinitionProblem(null)).toBe('');
    expect(getImageClassDefinitionProblem('d'.repeat(IMAGE_CLASS_DEFINITION_MAX_LENGTH))).toBe('');
    expect(getImageClassDefinitionProblem('d'.repeat(IMAGE_CLASS_DEFINITION_MAX_LENGTH + 1))).toMatch(/at most 2000/);
  });

  test('allows multi-line definitions', () => {
    expect(getImageClassDefinitionProblem('Line one\nLine two')).toBe('');
  });
});

describe('getImageClassErrorMessage', () => {
  test('uses a string detail from the API', () => {
    expect(getImageClassErrorMessage({ payload: { detail: 'Already exists' } }, 'fallback')).toBe('Already exists');
  });

  test('joins pydantic validation messages and strips the "Value error" prefix', () => {
    const error = { payload: { detail: [{ msg: 'Value error, Name must not be blank' }, { msg: 'Other' }, {}] } };
    expect(getImageClassErrorMessage(error, 'fallback')).toBe('Name must not be blank Other');
  });

  test('explains 403 as read-only and otherwise falls back', () => {
    expect(getImageClassErrorMessage({ status: 403 }, 'fallback')).toBe('This project is read-only.');
    expect(getImageClassErrorMessage({ status: 500 }, 'fallback')).toBe('fallback');
    expect(getImageClassErrorMessage(null, 'fallback')).toBe('fallback');
    expect(getImageClassErrorMessage({ payload: { detail: [] } }, 'fallback')).toBe('fallback');
  });
});

describe('sanitizeImageClasses', () => {
  test('keeps well-formed entries in order and drops malformed ones', () => {
    const input = [
      { id: 'b', name: 'Second' },
      null,
      { id: '', name: 'No id' },
      { id: 'x' },
      { id: 'y', name: 42 },
      { id: 'a', name: 'First' },
    ];
    expect(sanitizeImageClasses(input)).toEqual([
      { id: 'b', name: 'Second' },
      { id: 'a', name: 'First' },
    ]);
  });

  test('returns an empty list for non-arrays', () => {
    expect(sanitizeImageClasses(null)).toEqual([]);
    expect(sanitizeImageClasses({ id: 'a', name: 'x' })).toEqual([]);
  });
});
