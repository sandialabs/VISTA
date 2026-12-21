import { useCallback, useMemo, useState } from 'react';

export const DEFAULT_INSPECTION_RENDER_CATEGORIES = ['source', 'overlay', 'annotation', 'crop'];

export function getAnnotationLayerVisible({ annotationsVisible, renderCategories }) {
  return Boolean(
    annotationsVisible
    && Array.isArray(renderCategories) && renderCategories.includes('annotation'),
  );
}

export default function useInspectionDisplayLayers() {
  const [renderCategories, setRenderCategories] = useState(DEFAULT_INSPECTION_RENDER_CATEGORIES);
  const [imageEnabled, setImageEnabled] = useState(true);
  const [annotationsVisible, setAnnotationsVisible] = useState(true);

  const annotationLayerVisible = useMemo(
    () => getAnnotationLayerVisible({ annotationsVisible, renderCategories }),
    [annotationsVisible, renderCategories],
  );

  const ensureRenderCategoryVisible = useCallback((category) => {
    const normalizedCategory = String(category || '').trim();
    if (!normalizedCategory) return;
    setRenderCategories((previous) => (
      previous.includes(normalizedCategory) ? previous : [...previous, normalizedCategory]
    ));
  }, []);

  return {
    annotationLayerVisible,
    annotationsVisible,
    ensureRenderCategoryVisible,
    imageEnabled,
    renderCategories,
    setAnnotationsVisible,
    setImageEnabled,
    setRenderCategories,
  };
}
