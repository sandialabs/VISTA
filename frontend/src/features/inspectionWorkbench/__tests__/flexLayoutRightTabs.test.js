import { createInspectionFlexLayoutModel } from '../flexLayout';
import {
  INSPECTION_FLEX_TABSET_IDS,
  INSPECTION_IMAGE_CLASSES_TAB,
  INSPECTION_NCR_TAB,
  INSPECTION_REVIEW_HISTORY_TAB,
} from '../inspectionConstants';

const HIERARCHY = {
  leftColumn: 'part_summary',
  centerTabs: ['view_parts', 'image_metadata'],
  rightColumn: 'annotations',
  regions: { annotations: { label: 'Annotations' } },
};

function rightTabset(options) {
  const json = createInspectionFlexLayoutModel({
    inspectionHierarchy: HIERARCHY,
    leftComponent: 'part_summary',
    leftRegion: {},
    leftFallbackLabel: 'Part Summary',
    inspectorRegion: {},
    rightRegion: { label: 'Annotations' },
    inspectionLayoutCollapsed: false,
    ...options,
  }).toJson();
  return json.layout.children.find((child) => child.id === INSPECTION_FLEX_TABSET_IDS.right);
}

const tabNames = (tabset) => tabset.children.map((tab) => [tab.component, tab.name]);

describe('inspection right column tabs', () => {
  test('shows Annotations, History, NCR and Classes in that order when enabled', () => {
    const tabset = rightTabset({ showNcrTab: true, showImageClassesTab: true });
    expect(tabNames(tabset)).toEqual([
      ['annotations', 'Annotations'],
      [INSPECTION_REVIEW_HISTORY_TAB, 'History'],
      [INSPECTION_NCR_TAB, 'NCR'],
      [INSPECTION_IMAGE_CLASSES_TAB, 'Classes'],
    ]);
    expect(tabset.children[1].id).toBe('inspection-tab-review_history');
    expect(tabset.children[3].id).toBe('inspection-tab-image_classes');
  });

  test('omits disabled tabs; History is always shown', () => {
    expect(tabNames(rightTabset({}))).toEqual([
      ['annotations', 'Annotations'],
      [INSPECTION_REVIEW_HISTORY_TAB, 'History'],
    ]);
    expect(tabNames(rightTabset({ showImageClassesTab: true }))).toEqual([
      ['annotations', 'Annotations'],
      [INSPECTION_REVIEW_HISTORY_TAB, 'History'],
      [INSPECTION_IMAGE_CLASSES_TAB, 'Classes'],
    ]);
  });

  test.each([
    [{ showNcrTab: true, showImageClassesTab: true }, INSPECTION_IMAGE_CLASSES_TAB, 3],
    [{ showNcrTab: true, showImageClassesTab: true }, INSPECTION_NCR_TAB, 2],
    [{ showNcrTab: true, showImageClassesTab: true }, INSPECTION_REVIEW_HISTORY_TAB, 1],
    [{ showImageClassesTab: true }, INSPECTION_IMAGE_CLASSES_TAB, 2],
    [{ showNcrTab: true, showImageClassesTab: true }, 'annotations', 0],
    [{ showNcrTab: true, showImageClassesTab: true }, null, 0],
    // A remembered tab that is no longer shown falls back to Annotations.
    [{ showNcrTab: true }, INSPECTION_IMAGE_CLASSES_TAB, 0],
    [{ showImageClassesTab: true }, INSPECTION_NCR_TAB, 0],
  ])('keeps the remembered tab selected (%j, %s)', (flags, rightSelectedTab, expected) => {
    expect(rightTabset({ ...flags, rightSelectedTab }).selected).toBe(expected);
  });
});
