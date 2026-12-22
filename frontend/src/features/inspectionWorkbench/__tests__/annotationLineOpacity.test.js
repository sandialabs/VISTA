import { getAnnotationLineOpacity } from '../annotationOverlayRendering';

describe('getAnnotationLineOpacity', () => {
  it('multiplies the global opacity by the line opacity', () => {
    expect(getAnnotationLineOpacity({ opacity: 0.35 }, 1)).toBeCloseTo(0.35);
    expect(getAnnotationLineOpacity({ opacity: 0.5 }, 0.5)).toBeCloseTo(0.25);
  });

  it('treats a missing or invalid line opacity as fully opaque', () => {
    expect(getAnnotationLineOpacity({}, 0.8)).toBeCloseTo(0.8);
    expect(getAnnotationLineOpacity({ opacity: 'x' }, 1)).toBe(1);
    expect(getAnnotationLineOpacity(null, 1)).toBe(1);
  });

  it('clamps both values to the 0 to 1 range', () => {
    expect(getAnnotationLineOpacity({ opacity: 2 }, 3)).toBe(1);
    expect(getAnnotationLineOpacity({ opacity: -1 }, 1)).toBe(0);
    expect(getAnnotationLineOpacity({ opacity: 0.5 }, null)).toBe(0);
    expect(getAnnotationLineOpacity({ opacity: 0.5 })).toBeCloseTo(0.5);
  });
});
