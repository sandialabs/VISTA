import { act, renderHook } from '@testing-library/react';

import useInspectionDisplayLayers, {
  DEFAULT_INSPECTION_RENDER_CATEGORIES,
  getAnnotationLayerVisible,
} from '../useInspectionDisplayLayers';

describe('inspection display layer helpers', () => {
  test('derives annotation layer visibility from render categories', () => {
    expect(getAnnotationLayerVisible({
      annotationsVisible: true,
      renderCategories: ['source', 'annotation'],
    })).toBe(true);
    expect(getAnnotationLayerVisible({
      annotationsVisible: true,
      renderCategories: ['source'],
    })).toBe(false);
    expect(getAnnotationLayerVisible({
      annotationsVisible: false,
      renderCategories: ['annotation'],
    })).toBe(false);
  });

  test('a legacy PT3 project type no longer forces the annotation layer on', () => {
    expect(getAnnotationLayerVisible({
      annotationsVisible: true,
      projectType: 'PT3',
      renderCategories: ['source'],
    })).toBe(false);
  });
});

describe('useInspectionDisplayLayers', () => {
  test('initializes display layer defaults', () => {
    const { result } = renderHook(() => useInspectionDisplayLayers());

    expect(result.current.renderCategories).toEqual(DEFAULT_INSPECTION_RENDER_CATEGORIES);
    expect(result.current.imageEnabled).toBe(true);
    expect(result.current.annotationsVisible).toBe(true);
    expect(result.current.annotationLayerVisible).toBe(true);
    expect(result.current).not.toHaveProperty('volumeOverlayLayersVisible');
  });

  test('updates image and annotation visibility controls', () => {
    const { result } = renderHook(() => useInspectionDisplayLayers());

    act(() => {
      result.current.setImageEnabled(false);
      result.current.setAnnotationsVisible(false);
    });

    expect(result.current.imageEnabled).toBe(false);
    expect(result.current.annotationsVisible).toBe(false);
    expect(result.current.annotationLayerVisible).toBe(false);
  });

  test('ensures a render category is visible without duplicating it', () => {
    const { result } = renderHook(() => useInspectionDisplayLayers());

    act(() => {
      result.current.setRenderCategories(['source']);
    });
    act(() => {
      result.current.ensureRenderCategoryVisible('overlay');
      result.current.ensureRenderCategoryVisible('overlay');
    });

    expect(result.current.renderCategories).toEqual(['source', 'overlay']);
  });
});
