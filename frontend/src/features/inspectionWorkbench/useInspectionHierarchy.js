import { useMemo } from 'react';
import { normalizeInspectionHierarchy } from './flexLayout';

// Normalizes the configured inspection hierarchy.
export const getEffectiveInspectionHierarchy = (hierarchy) => normalizeInspectionHierarchy(hierarchy || {});

export default function useInspectionHierarchy({ hierarchy }) {
  return useMemo(() => getEffectiveInspectionHierarchy(hierarchy), [hierarchy]);
}
