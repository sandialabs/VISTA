import { getNormalizedDisplayDomain } from './displayDomain';
import { clampRange } from './inspectionUtils';
import { getMprDimensions } from './volumeDescriptors';

// Default and per-part splat reconstruction parameters (3D-only).
function getNumericHistogramThreshold(metadata, domain) {
  const histogram = metadata?.histogram || metadata?.pixel_histogram || metadata?.intensity_histogram;
  const bins = Array.isArray(histogram?.bins) ? histogram.bins : Array.isArray(histogram?.bucket_edges) ? histogram.bucket_edges : null;
  const counts = Array.isArray(histogram?.counts) ? histogram.counts : Array.isArray(histogram?.buckets) ? histogram.buckets : null;
  if (!bins || !counts || counts.length === 0) return null;
  const numericCounts = counts.map(Number).filter((value) => Number.isFinite(value) && value >= 0);
  const total = numericCounts.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return null;
  const target = total * 0.75;
  let cumulative = 0;
  for (let index = 0; index < numericCounts.length; index += 1) {
    cumulative += numericCounts[index];
    if (cumulative >= target) {
      const candidate = Number(bins[Math.min(index, bins.length - 1)]);
      if (Number.isFinite(candidate)) return clampRange(candidate, domain.min, domain.max, candidate);
    }
  }
  return null;
}

function getSplatDefaultThreshold(part, displayDomain) {
  const domain = getNormalizedDisplayDomain(displayDomain);
  const metadataCandidates = [part?.metadata];
  const sourceImages = Array.isArray(part?.metadata?.source_images) ? part.metadata.source_images : [];
  sourceImages.forEach((source) => metadataCandidates.push(source?.metadata, source));
  for (const metadata of metadataCandidates) {
    const threshold = getNumericHistogramThreshold(metadata, domain);
    if (threshold !== null) return threshold;
  }
  return domain.min + ((domain.max - domain.min) * 0.65);
}

export function getDefaultSplatParameters(part, displayDomain) {
  const domain = getNormalizedDisplayDomain(displayDomain);
  const dimensions = getMprDimensions(part);
  const voxelCount = Math.max(1, Number(dimensions.axial || 1) * Number(dimensions.coronal || 1) * Number(dimensions.sagittal || 1));
  const targetMaxSplats = Math.min(100000, Math.max(50000, Math.round(voxelCount * 0.08)));
  return {
    threshold: Math.round(getSplatDefaultThreshold(part, domain) / domain.step) * domain.step,
    intensityMin: domain.min,
    intensityMax: domain.max,
    opacityMin: 0.08,
    opacityMax: 0.95,
    downsample: Math.max(1, Math.ceil(Math.cbrt(voxelCount / targetMaxSplats))),
    maxSplats: targetMaxSplats,
    outputFormat: 'ply',
  };
}

export function getSplatParametersForPart(part, displayDomain, overridesByPart) {
  const defaults = getDefaultSplatParameters(part, displayDomain);
  const overrides = part?.id ? overridesByPart?.[part.id] : null;
  return { ...defaults, ...(overrides || {}) };
}

// Builds the Pt3GaussianSplatViewer props shared by the MPR 3D pane and the
// segmentation helper 3D view. Call sites add their mode, slice position,
// control visibility, and annotation props.
export const buildPt3SplatViewerProps = ({
  part,
  projectId,
  volume,
  navigation,
  settings,
  pt3GuideSettings,
}) => ({
  part,
  projectId,
  volumeDescriptor: volume.descriptor,
  volumeImageStack: volume.imageStack,
  volumeOverlayImageStacks: volume.overlayImageStacks,
  splatParameters: volume.splatParameters,
  rotation: navigation.rotation,
  zoom: navigation.zoom,
  mirrorScale: navigation.mirrorScale,
  activeSliceAxis: navigation.activeSliceAxis,
  rayMarchSettings: settings.rayMarchSettings,
  splatViewSettings: settings.splatViewSettings,
  onRayMarchSettingsChange: settings.onRayMarchSettingsChange,
  onSplatViewSettingsChange: settings.onSplatViewSettingsChange,
  onRotationChange: (nextRotation) => navigation.apply({
    rotation: nextRotation,
  }),
  onZoomChange: (nextZoom) => navigation.apply((previous) => ({
    viewportTransform: {
      ...previous.viewportTransform,
      zoom: nextZoom,
    },
  })),
  onResetView: navigation.onReset,
  annotationOpacityMultiplier: 1,
  pt3GuideSettings,
});
