import {
  INSPECTION_TILE_MAX_COLUMNS_MAX,
  INSPECTION_TILE_MAX_COLUMNS_MIN,
  isValidOptionalProjectCalibration,
  normalizeLower,
} from './configurationSchema';
import { isValidOptionalNcrConfiguration } from './ncrConfiguration';

function hasValidTopLevelShape(clonedConfig) {
  return (
    typeof clonedConfig === 'object' &&
    Array.isArray(clonedConfig.image_modalities) &&
    Array.isArray(clonedConfig.part_views) &&
    Array.isArray(clonedConfig.defect_types) &&
    clonedConfig.display_settings &&
    typeof clonedConfig.display_settings === 'object'
  );
}

function hasValidCollectionEntries(clonedConfig) {
  return (
    clonedConfig.image_modalities.every(
      (modality) => modality && typeof modality === 'object',
    ) &&
    clonedConfig.part_views.every(
      (partView) =>
        partView &&
        typeof partView === 'object' &&
        Array.isArray(partView.required_modalities || []),
    ) &&
    clonedConfig.defect_types.every(
      (defectType) => defectType && typeof defectType === 'object',
    )
  );
}

function hasValidScalarFields(clonedConfig) {
  return (
    clonedConfig.image_modalities.every(
      (modality) => typeof modality.id === 'string' && typeof modality.label === 'string',
    ) &&
    clonedConfig.part_views.every(
      (partView) =>
        typeof partView.id === 'string' &&
        typeof partView.label === 'string' &&
        partView.required_modalities.every((requiredModality) => typeof requiredModality === 'string'),
    ) &&
    clonedConfig.defect_types.every(
      (defectType) => typeof defectType.name === 'string' && typeof defectType.color === 'string',
    )
  );
}

function hasValidSemanticScalarFields(clonedConfig) {
  return (
    clonedConfig.image_modalities.every(
      (modality) => normalizeLower(modality.id).length > 0 && (modality.label || '').trim().length > 0,
    ) &&
    clonedConfig.part_views.every(
      (partView) =>
        normalizeLower(partView.id).length > 0 &&
        (partView.label || '').trim().length > 0 &&
        partView.required_modalities.every(
          (requiredModality) => normalizeLower(requiredModality).length > 0,
        ),
    ) &&
    clonedConfig.defect_types.every(
      (defectType) =>
        (defectType.name || '').trim().length > 0 &&
        /^#[0-9a-fA-F]{6}$/.test((defectType.color || '').trim()),
    )
  );
}

function hasValidSettingsFields(clonedConfig) {
  return (
    (
      clonedConfig.display_settings.inspection_tile_max_columns === undefined ||
      Number.isInteger(clonedConfig.display_settings.inspection_tile_max_columns)
    ) &&
    isValidOptionalProjectCalibration(clonedConfig.calibration) &&
    isValidOptionalNcrConfiguration(clonedConfig.ncr_configuration)
  );
}

function hasValidDomainFields(clonedConfig) {
  return (
    clonedConfig.part_views.every(
      (partView) => !partView.source || partView.source === 'manual' || partView.source === 'auto',
    ) &&
    (
      clonedConfig.display_settings.inspection_tile_max_columns === undefined ||
      (
        clonedConfig.display_settings.inspection_tile_max_columns >= INSPECTION_TILE_MAX_COLUMNS_MIN &&
        clonedConfig.display_settings.inspection_tile_max_columns <= INSPECTION_TILE_MAX_COLUMNS_MAX
      )
    )
  );
}

function hasValidRelationalFields(clonedConfig) {
  const normalizedModalityIds = clonedConfig.image_modalities.map((modality) => normalizeLower(modality.id));
  const normalizedPartViewIds = clonedConfig.part_views.map((partView) => normalizeLower(partView.id));
  const normalizedDefectNames = clonedConfig.defect_types.map((defectType) => normalizeLower(defectType.name));
  const hasDuplicateModalityIds = new Set(normalizedModalityIds).size !== normalizedModalityIds.length;
  const hasDuplicatePartViewIds = new Set(normalizedPartViewIds).size !== normalizedPartViewIds.length;
  const hasDuplicateDefectNames = new Set(normalizedDefectNames).size !== normalizedDefectNames.length;
  const hasUnknownRequiredModalities = clonedConfig.part_views.some((partView) =>
    partView.required_modalities.some(
      (requiredModalityId) => !normalizedModalityIds.includes(normalizeLower(requiredModalityId)),
    ),
  );
  return !(hasDuplicateModalityIds || hasDuplicatePartViewIds || hasDuplicateDefectNames || hasUnknownRequiredModalities);
}

export function getCloneConfigOrThrow(cloneResponseData) {
  if (!cloneResponseData || typeof cloneResponseData !== 'object' || !cloneResponseData.config) {
    throw new Error('Failed to copy project configuration (missing config payload)');
  }
  const clonedConfig = cloneResponseData.config;

  if (!hasValidTopLevelShape(clonedConfig)) {
    throw new Error('Failed to copy project configuration (invalid config payload shape)');
  }
  if (!hasValidCollectionEntries(clonedConfig)) {
    throw new Error('Failed to copy project configuration (invalid config payload entries)');
  }
  if (!hasValidScalarFields(clonedConfig)) {
    throw new Error('Failed to copy project configuration (invalid config scalar fields)');
  }
  if (!hasValidSemanticScalarFields(clonedConfig)) {
    throw new Error('Failed to copy project configuration (invalid config semantic fields)');
  }
  if (!hasValidSettingsFields(clonedConfig)) {
    throw new Error('Failed to copy project configuration (invalid config settings fields)');
  }
  if (!hasValidDomainFields(clonedConfig)) {
    throw new Error('Failed to copy project configuration (invalid config domain fields)');
  }
  if (!hasValidRelationalFields(clonedConfig)) {
    throw new Error('Failed to copy project configuration (invalid config relational fields)');
  }

  return clonedConfig;
}
