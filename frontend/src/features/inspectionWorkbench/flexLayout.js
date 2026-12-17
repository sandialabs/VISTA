import { Model } from 'flexlayout-react';
import { DEFAULT_INTERFACE_HIERARCHY } from '../../utils/interfaceHierarchy';
import {
  INSPECTION_VIEW_ALL_IMAGES_TAB,
  INSPECTION_VIEW_PARTS_TAB,
  INSPECTION_FILTER_IMAGES_COLUMN,
  INSPECTION_NCR_TAB,
  INSPECTION_IMAGE_CLASSES_TAB,
  RESIZABLE_COLUMN_MIN_PX,
  RESIZE_HANDLE_WIDTH_PX,
  FLEX_LAYOUT_CENTER_WEIGHT_PX,
  INSPECTION_FLEX_TABSET_IDS,
  DEFAULT_PANEL_LAYOUT,
  PANEL_LAYOUT_KEYS,
} from './inspectionConstants';

function normalizePanelDimension(value, min, max, fallback) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, Math.round(numeric)));
}

export function normalizePanelLayout(candidate) {
  const safeCandidate = candidate && typeof candidate === 'object' ? candidate : {};
  return PANEL_LAYOUT_KEYS.reduce((acc, key) => {
    const defaults = DEFAULT_PANEL_LAYOUT[key];
    const current = safeCandidate[key] && typeof safeCandidate[key] === 'object' ? safeCandidate[key] : {};
    const orientation = String(current.orientation || defaults.orientation).toLowerCase();
    acc[key] = {
      is_open: current.is_open !== false,
      width_px: normalizePanelDimension(current.width_px, 220, 1200, defaults.width_px),
      height_px: normalizePanelDimension(current.height_px, 220, 1400, defaults.height_px),
      orientation: orientation === 'horizontal' ? 'horizontal' : 'vertical',
    };
    return acc;
  }, {});
}

export function normalizeLayoutNumber(value, fallback) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 0 ? Math.round(numeric) : fallback;
}

export function normalizeInspectionRegion(regionKey, candidate = {}) {
  const defaults = DEFAULT_INTERFACE_HIERARCHY.inspection.regions[regionKey] || {};
  return {
    ...defaults,
    ...candidate,
    label: String(candidate.label || defaults.label || regionKey),
    order: normalizeLayoutNumber(candidate.order, defaults.order || 1),
    isOpen: candidate.isOpen !== false,
    widthPx: candidate.widthPx == null ? defaults.widthPx : normalizeLayoutNumber(candidate.widthPx, defaults.widthPx),
    minWidthPx: candidate.minWidthPx == null ? defaults.minWidthPx : normalizeLayoutNumber(candidate.minWidthPx, defaults.minWidthPx),
    maxWidthPx: candidate.maxWidthPx == null ? defaults.maxWidthPx : normalizeLayoutNumber(candidate.maxWidthPx, defaults.maxWidthPx),
    heightPx: candidate.heightPx == null ? defaults.heightPx : normalizeLayoutNumber(candidate.heightPx, defaults.heightPx),
    minHeightPx: candidate.minHeightPx == null ? defaults.minHeightPx : normalizeLayoutNumber(candidate.minHeightPx, defaults.minHeightPx),
    maxHeightPx: candidate.maxHeightPx == null ? defaults.maxHeightPx : normalizeLayoutNumber(candidate.maxHeightPx, defaults.maxHeightPx),
  };
}

// Center tabs of retired features (the 3D MPR viewer). A custom
// interface-hierarchy.toml may still list them; they are dropped.
const RETIRED_CENTER_TABS = ['mpr'];

export function normalizeInspectionHierarchy(hierarchy) {
  const safeHierarchy = hierarchy && typeof hierarchy === 'object' ? hierarchy : {};
  const defaultInspection = DEFAULT_INTERFACE_HIERARCHY.inspection;
  const mergedRegions = {
    ...defaultInspection.regions,
    ...(safeHierarchy.regions || {}),
  };
  const regions = Object.entries(mergedRegions).reduce((acc, [regionKey, region]) => {
    acc[regionKey] = normalizeInspectionRegion(regionKey, region);
    return acc;
  }, {});
  const configuredCenterTabs = Array.isArray(safeHierarchy.centerTabs)
    ? safeHierarchy.centerTabs.filter((tabKey) => !RETIRED_CENTER_TABS.includes(tabKey))
    : [];
  const centerTabs = configuredCenterTabs.length > 0
    ? configuredCenterTabs
    : defaultInspection.centerTabs;
  const normalizedCenterTabs = centerTabs
    .map((tabKey) => (tabKey === 'inspector' ? INSPECTION_VIEW_PARTS_TAB : tabKey))
    .filter((tabKey, index, values) => values.indexOf(tabKey) === index);
  const regionsWithViewTabs = {
    ...regions,
    [INSPECTION_VIEW_ALL_IMAGES_TAB]: {
      ...normalizeInspectionRegion(
        INSPECTION_VIEW_ALL_IMAGES_TAB,
        defaultInspection.regions[INSPECTION_VIEW_ALL_IMAGES_TAB],
      ),
      ...(regions[INSPECTION_VIEW_ALL_IMAGES_TAB] || {}),
    },
    [INSPECTION_VIEW_PARTS_TAB]: {
      ...normalizeInspectionRegion(
        INSPECTION_VIEW_PARTS_TAB,
        defaultInspection.regions[INSPECTION_VIEW_PARTS_TAB],
      ),
      ...(regions[INSPECTION_VIEW_PARTS_TAB] || {}),
    },
    [INSPECTION_FILTER_IMAGES_COLUMN]: {
      ...normalizeInspectionRegion(
        INSPECTION_FILTER_IMAGES_COLUMN,
        defaultInspection.regions[INSPECTION_FILTER_IMAGES_COLUMN],
      ),
      ...(regions[INSPECTION_FILTER_IMAGES_COLUMN] || {}),
    },
  };
  const effectiveCenterTabs = [
    INSPECTION_VIEW_ALL_IMAGES_TAB,
    ...normalizedCenterTabs,
  ].filter((tabKey, index, values) => values.indexOf(tabKey) === index);
  const layout = {
    ...defaultInspection.layout,
    ...(safeHierarchy.layout || {}),
  };

  return {
    leftColumn: safeHierarchy.leftColumn || defaultInspection.leftColumn,
    centerTabs: effectiveCenterTabs
      .filter((tabKey) => regionsWithViewTabs[tabKey]?.isOpen !== false)
      .sort((left, right) => (regionsWithViewTabs[left]?.order || 1) - (regionsWithViewTabs[right]?.order || 1)),
    rightColumn: safeHierarchy.rightColumn || defaultInspection.rightColumn,
    layout: {
      ...layout,
      gapPx: normalizeLayoutNumber(layout.gapPx, defaultInspection.layout.gapPx),
      minHeightPx: normalizeLayoutNumber(layout.minHeightPx, defaultInspection.layout.minHeightPx),
      collapseBreakpointPx: normalizeLayoutNumber(
        layout.collapseBreakpointPx,
        defaultInspection.layout.collapseBreakpointPx,
      ),
    },
    regions: regionsWithViewTabs,
  };
}

function getInspectionPaneWeight(region, fallback) {
  return normalizeLayoutNumber(region?.widthPx ?? region?.minWidthPx, fallback);
}

function createInspectionTab(tabKey, region, fallbackLabel) {
  return {
    type: 'tab',
    id: `inspection-tab-${tabKey}`,
    name: region?.label || fallbackLabel || tabKey,
    component: tabKey,
    enableClose: false,
    enableRename: false,
  };
}

export function createInspectionFlexLayoutModel({
  inspectionHierarchy,
  leftComponent,
  leftRegion,
  leftFallbackLabel,
  inspectorRegion,
  rightRegion,
  inspectionLayoutCollapsed,
  centerSelectedIndex = 0,
  showNcrTab = false,
  showImageClassesTab = false,
  rightSelectedTab = null,
}) {
  const leftWeight = getInspectionPaneWeight(leftRegion, 320);
  const centerWeight = getInspectionPaneWeight(inspectorRegion, FLEX_LAYOUT_CENTER_WEIGHT_PX);
  const rightWeight = getInspectionPaneWeight(rightRegion, 360);
  // Right column: Annotations, then the optional NCR and image Classes tabs.
  const rightTabs = [
    createInspectionTab(inspectionHierarchy.rightColumn, rightRegion, 'Annotations'),
    ...(showNcrTab ? [createInspectionTab(INSPECTION_NCR_TAB, { label: 'NCR' }, 'NCR')] : []),
    ...(showImageClassesTab
      ? [createInspectionTab(INSPECTION_IMAGE_CLASSES_TAB, { label: 'Classes' }, 'Classes')]
      : []),
  ];

  return Model.fromJson({
    global: {
      rootOrientationVertical: inspectionLayoutCollapsed,
      splitterSize: RESIZE_HANDLE_WIDTH_PX,
      splitterExtra: 4,
      tabEnableClose: false,
      tabEnableRename: false,
      tabEnablePopout: false,
      tabSetEnableClose: false,
      tabSetEnableDeleteWhenEmpty: false,
      tabSetEnableMaximize: false,
      tabSetEnableTabStrip: true,
      tabSetTabLocation: 'top',
    },
    borders: [],
    layout: {
      type: 'row',
      id: 'inspection-root-layout',
      weight: 100,
      children: [
        {
          type: 'tabset',
          id: INSPECTION_FLEX_TABSET_IDS.left,
          weight: leftWeight,
          minWidth: normalizeLayoutNumber(leftRegion?.minWidthPx, RESIZABLE_COLUMN_MIN_PX),
          maxWidth: normalizeLayoutNumber(leftRegion?.maxWidthPx, 1200),
          minHeight: normalizeLayoutNumber(leftRegion?.minHeightPx, 220),
          children: [
            createInspectionTab(leftComponent, leftRegion, leftFallbackLabel),
          ],
        },
        {
          type: 'tabset',
          id: INSPECTION_FLEX_TABSET_IDS.center,
          selected: centerSelectedIndex,
          weight: centerWeight,
          minWidth: inspectionLayoutCollapsed
            ? 0
            : normalizeLayoutNumber(inspectorRegion?.minWidthPx, 560),
          minHeight: normalizeLayoutNumber(inspectorRegion?.minHeightPx, 320),
          children: inspectionHierarchy.centerTabs.map((tabKey) => (
            createInspectionTab(tabKey, inspectionHierarchy.regions[tabKey], tabKey)
          )),
        },
        {
          type: 'tabset',
          id: INSPECTION_FLEX_TABSET_IDS.right,
          weight: rightWeight,
          minWidth: normalizeLayoutNumber(rightRegion?.minWidthPx, RESIZABLE_COLUMN_MIN_PX),
          maxWidth: normalizeLayoutNumber(rightRegion?.maxWidthPx, 1200),
          minHeight: normalizeLayoutNumber(rightRegion?.minHeightPx, 220),
          selected: Math.max(0, rightTabs.findIndex((tab) => tab.component === rightSelectedTab)),
          children: rightTabs,
        },
      ],
    },
  });
}

export function normalizeInspectionColumnWidths(candidate = {}) {
  const leftRaw = Number(candidate.left_px ?? candidate.leftPx);
  const rightRaw = Number(candidate.right_px ?? candidate.rightPx);
  return {
    leftPx: Number.isFinite(leftRaw) && leftRaw > 0 ? Math.round(leftRaw) : null,
    rightPx: Number.isFinite(rightRaw) && rightRaw > 0 ? Math.round(rightRaw) : null,
  };
}
