import { act, renderHook } from '@testing-library/react';
import useAnnotationTargetParts from '../useAnnotationTargetParts';

const parts = [{ id: 'part-a', serial_number: 'SN-A' }, { id: 'part-b', serial_number: 'SN-B' }];
const imageRefs = [
  { imageRef: 'a.png', imageId: 'img-a', aggregatePartId: 'part-a' },
  { imageRef: 'b.png', imageId: 'img-b', aggregatePartId: 'part-b' },
];
const render = (props) => renderHook(() => useAnnotationTargetParts({
  parts, imageRefs, selectedImageRef: 'b.png', ...props,
})).result.current;

test('View Parts always targets the selected part', () => {
  const targets = render({ isAllImagesSelection: false, selectedPart: parts[0] });
  expect(targets.resolveAnnotationPart({ imageId: 'img-b' })).toBe(parts[0]);
  expect(targets.otherAnnotationTargetPart).toBe(parts[0]);
  expect(targets.annotationToolsAvailable).toBe(true);
  expect(render({ isAllImagesSelection: false, selectedPart: null }).annotationToolsAvailable).toBe(false);
});

test('View All Images targets the owning part and the selected tile for Other', () => {
  const targets = render({ isAllImagesSelection: true, selectedPart: null });
  expect(targets.resolveAnnotationPart({ imageId: 'img-a' })).toBe(parts[0]);
  expect(targets.otherAnnotationTargetPart).toBe(parts[1]);
  expect(targets.otherAnnotationTargetLabel).toBe('SN-B');
  expect(targets.annotationToolsAvailable).toBe(true);
  expect(render({ isAllImagesSelection: true, selectedPart: null, imageRefs: [] }).annotationToolsAvailable).toBe(false);
});

test('PT3 keeps its tools disabled in all-parts mode', () => {
  const targets = render({ isAllImagesSelection: true, selectedPart: null, projectType: 'PT3' });
  expect(targets.annotationToolsAvailable).toBe(false);
  expect(targets.otherAnnotationTargetPart).toBeNull();
});

test('replaceAnnotationParts sets the map that labels and resolves annotations', () => {
  const { result } = renderHook(() => useAnnotationTargetParts({
    parts, imageRefs, selectedImageRef: 'b.png', isAllImagesSelection: true, selectedPart: null,
  }));
  act(() => result.current.replaceAnnotationParts({ 'ann-1': 'part-a' }));
  expect(result.current.getAnnotationPartLabel('ann-1')).toBe('SN-A');
  expect(result.current.resolveAnnotationPart({ annotationId: 'ann-1' })).toBe(parts[0]);
  act(() => result.current.replaceAnnotationParts({}));
  expect(result.current.getAnnotationPartLabel('ann-1')).toBe('');
});

test('focusedPart is the selected part on View Parts and the selected image\'s part on View All Images', () => {
  expect(render({ isAllImagesSelection: false, selectedPart: parts[0] }).focusedPart).toBe(parts[0]);
  expect(render({ isAllImagesSelection: true, selectedPart: null }).focusedPart).toBe(parts[1]);
  expect(render({ isAllImagesSelection: true, selectedPart: null, selectedImageRef: 'a.png' }).focusedPart).toBe(parts[0]);
  expect(render({ isAllImagesSelection: true, selectedPart: null, projectType: 'PT3' }).focusedPart).toBe(parts[1]);
  expect(render({ isAllImagesSelection: true, selectedPart: null, imageRefs: [] }).focusedPart).toBeNull();
});
