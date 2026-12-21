import {
  embeddedPartAnnotationEntries,
  findImagePartId,
  findSelectedEntryPartId,
  flattenPartAnnotations,
  resolveAllImagesPartId,
} from '../annotationTargetParts';

const refs = [
  { imageRef: 'img-a', imageId: 'img-a', aggregatePartId: 'part-a' },
  { imageRef: 'img-shared', imageId: 'img-shared', aggregatePartId: 'part-a' },
  { imageRef: 'img-shared', imageId: 'img-shared', aggregatePartId: 'part-b' },
  { imageRef: 'b-file.png', imageId: 'img-b', aggregatePartId: 'part-b' },
];

describe('flattenPartAnnotations', () => {
  test('keeps only the shown parts, in their order, and maps annotations to parts', () => {
    const entries = [
      { part_id: 'part-b', annotations: [{ id: 'b1' }] },
      { part_id: 'part-a', annotations: [{ id: 'a1' }, { id: 'a2' }] },
      { part_id: 'part-hidden', annotations: [{ id: 'h1' }] },
    ];
    const { annotations, partIdByAnnotationId } = flattenPartAnnotations(entries, ['part-a', 'part-b']);
    expect(annotations.map((annotation) => annotation.id)).toEqual(['a1', 'a2', 'b1']);
    expect(partIdByAnnotationId).toEqual({ a1: 'part-a', a2: 'part-a', b1: 'part-b' });
  });

  test('tolerates missing lists and annotations without ids', () => {
    const { annotations, partIdByAnnotationId } = flattenPartAnnotations(
      [{ part_id: 'part-a', annotations: null }, { part_id: 'part-b', annotations: [{ comment: 'no id' }] }],
      ['part-a', 'part-b', 'part-missing'],
    );
    expect(annotations).toEqual([{ comment: 'no id' }]);
    expect(partIdByAnnotationId).toEqual({});
    expect(flattenPartAnnotations(undefined, undefined)).toEqual({ annotations: [], partIdByAnnotationId: {} });
  });
});

test('embeddedPartAnnotationEntries reads each part\'s metadata copy', () => {
  expect(embeddedPartAnnotationEntries([
    { id: 'part-a', metadata: { annotations: [{ id: 'a1' }] } },
    { id: 'part-b', metadata: {} },
  ])).toEqual([
    { part_id: 'part-a', annotations: [{ id: 'a1' }] },
    { part_id: 'part-b', annotations: [] },
  ]);
});

describe('image and selection lookups', () => {
  test('finds the part of an image by id or image ref', () => {
    expect(findImagePartId(refs, 'img-a')).toBe('part-a');
    expect(findImagePartId(refs, 'img-b')).toBe('part-b');
    expect(findImagePartId(refs, 'b-file.png')).toBe('part-b');
    expect(findImagePartId(refs, 'unknown')).toBe('');
    expect(findImagePartId(refs, '')).toBe('');
  });

  test('an image mapped to several parts uses the selected tile, then the first match', () => {
    expect(findImagePartId(refs, 'img-shared')).toBe('part-a');
    expect(findImagePartId(refs.slice(2), 'img-shared', 'img-shared')).toBe('part-b');
  });

  test('finds the selected tile\'s part', () => {
    expect(findSelectedEntryPartId(refs, 'b-file.png')).toBe('part-b');
    expect(findSelectedEntryPartId(refs, '')).toBe('');
  });
});

describe('resolveAllImagesPartId', () => {
  const base = { imageRefs: refs, partIdByAnnotationId: { a1: 'part-a', b1: 'part-b' }, selectedImageRef: 'img-a' };

  test('prefers the tile entry, then the annotation, then the image', () => {
    expect(resolveAllImagesPartId({ ...base, entry: { aggregatePartId: 'part-b' }, annotationId: 'a1' })).toBe('part-b');
    expect(resolveAllImagesPartId({ ...base, annotationId: 'b1', imageId: 'img-a' })).toBe('part-b');
    expect(resolveAllImagesPartId({ ...base, annotationId: 'unknown', imageId: 'img-b' })).toBe('part-b');
    expect(resolveAllImagesPartId({ ...base, imageId: 'img-b' })).toBe('part-b');
  });

  test('without hints it targets the selected tile\'s part (Other annotations)', () => {
    expect(resolveAllImagesPartId(base)).toBe('part-a');
    expect(resolveAllImagesPartId({ ...base, selectedImageRef: '' })).toBe('');
  });

  test('an unknown annotation with no image resolves to no part', () => {
    expect(resolveAllImagesPartId({ ...base, annotationId: 'unknown' })).toBe('');
  });
});
