import { useMemo } from 'react';

// Builds the stable set of defect type mutation callbacks that the
// configuration panel passes into its subtab markup. Depends only on setConfig,
// so the returned callbacks keep a stable identity across renders.
export function useConfigEntryMutations(setConfig) {
  return useMemo(() => {
    const addDefectType = () => {
      setConfig((previous) => ({
        ...previous,
        defect_types: [
          ...previous.defect_types,
          { name: '', color: '#ef4444', definition: '' },
        ],
      }));
    };

    const updateDefectType = (index, patch) => {
      setConfig((previous) => ({
        ...previous,
        defect_types: previous.defect_types.map((defectType, defectIndex) =>
          defectIndex === index ? { ...defectType, ...patch } : defectType,
        ),
      }));
    };

    const removeDefectType = (index) => {
      setConfig((previous) => ({
        ...previous,
        defect_types: previous.defect_types.filter((_, defectIndex) => defectIndex !== index),
      }));
    };

    return {
      addDefectType,
      updateDefectType,
      removeDefectType,
    };
  }, [setConfig]);
}
