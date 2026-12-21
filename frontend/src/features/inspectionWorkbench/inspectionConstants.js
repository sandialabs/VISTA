export const MIDDLE_MOUSE_BUTTON = 1;
export const MIDDLE_MOUSE_BUTTONS_MASK = 4;

export const DEFAULT_OVERLAY_LAYERS = [
  { id: 'segmentation', label: 'Segmentation', color: '#ef4444' },
  { id: 'heatmap', label: 'Heatmap', color: '#8b5cf6' },
  { id: 'voids', label: 'Voids', color: '#f59e0b' },
];
// The two user-metadata filter rows have no hardcoded default key. Until the
// user picks one, they default to the project's configured image descriptors
// (see getConfiguredImageDescriptorFilterKeys), then to discovered keys.
export const DEFAULT_PRIMARY_IMAGE_FILTER_KEY = '';
export const DEFAULT_MODALITY_IMAGE_FILTER_KEY = '';
// "layer" is a VISTA system field (source / overlay / crop), not user metadata.
export const DEFAULT_SECONDARY_IMAGE_FILTER_KEY = 'layer';
// The user metadata key whose values drive the per-part modality visibility
// toggles, when the project uses one. It is not assumed to exist.
export const MODALITY_METADATA_KEY = 'modality';
export const INSPECTION_VIEW_ALL_IMAGES_TAB = 'view_all_images';
export const INSPECTION_VIEW_PARTS_TAB = 'view_parts';
// Image Metadata hides annotation shapes, so its draw tools are off.
export const INSPECTION_IMAGE_METADATA_TAB = 'image_metadata';
export const INSPECTION_FILTER_IMAGES_COLUMN = 'filter_images';
export const INSPECTION_REVIEW_HISTORY_TAB = 'review_history';
export const INSPECTION_NCR_TAB = 'ncrs';
export const INSPECTION_IMAGE_CLASSES_TAB = 'image_classes';
export const DEFAULT_INSPECTION_COLUMN_WIDTHS = { leftPx: null, rightPx: null };

export const FULLSCREEN_IMAGE_ZOOM_MIN = 1;
export const FULLSCREEN_IMAGE_ZOOM_MAX = 8;
export const RESIZABLE_COLUMN_MIN_PX = 220;
export const RESIZE_HANDLE_WIDTH_PX = 10;
export const FLEX_LAYOUT_CENTER_WEIGHT_PX = 760;
export const INSPECTION_FLEX_TABSET_IDS = {
  left: 'inspection-left-tabset',
  center: 'inspection-center-tabset',
  right: 'inspection-right-tabset',
};
export const DEFAULT_PANEL_LAYOUT = {
  part_list: { is_open: true, width_px: 320, height_px: 420, orientation: 'vertical' },
  inspector: { is_open: true, width_px: 360, height_px: 420, orientation: 'vertical' },
  mpr_controls: { is_open: true, width_px: 360, height_px: 360, orientation: 'vertical' },
};
export const PANEL_LAYOUT_KEYS = ['part_list', 'inspector', 'mpr_controls'];
export const REVIEW_LABELS = {
  unreviewed: 'Unreviewed',
  pass: 'Pass',
  reject_pending: 'Reject',
  reject_confirmed: 'Reject',
};
