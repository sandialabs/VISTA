import { renderHook } from '@testing-library/react';
import { useInspectionFlexLayoutActions } from '../useInspectionFlexLayoutActions';

const HIERARCHY = { centerTabs: ['view_parts', 'image_metadata'], rightColumn: 'annotations' };
const select = (tabId) => ({ type: 'FlexLayout_SelectTab', data: { tabNode: tabId } });

function setup() {
  const props = {
    inspectionHierarchy: HIERARCHY,
    setActiveInspectionViewTab: jest.fn(),
    selectedPartId: 'p1',
    setSelectedPartId: jest.fn(),
    filteredParts: [{ id: 'p1' }],
    availableLayoutWidth: 1200,
    inspectionResizeSaveTimerRef: { current: null },
    saveInspectionColumnWidths: jest.fn(),
    setActiveRightTab: jest.fn(),
  };
  const { result } = renderHook(() => useInspectionFlexLayoutActions(props));
  return { props, actions: result.current };
}

describe('useInspectionFlexLayoutActions right-column tabs', () => {
  test.each([
    ['inspection-tab-image_classes', 'image_classes'],
    ['inspection-tab-ncrs', 'ncrs'],
    ['inspection-tab-annotations', 'annotations'],
  ])('remembers %s as the right tab without touching the center view', (tabId, expected) => {
    const { props, actions } = setup();
    expect(actions.handleInspectionFlexLayoutAction(select(tabId))).toEqual(select(tabId));
    expect(props.setActiveRightTab).toHaveBeenCalledWith(expected);
    expect(props.setActiveInspectionViewTab).not.toHaveBeenCalled();
  });

  test('center tabs still switch the inspection view', () => {
    const { props, actions } = setup();
    actions.handleInspectionFlexLayoutAction(select('inspection-tab-image_metadata'));
    expect(props.setActiveInspectionViewTab).toHaveBeenCalledWith('image_metadata');
    expect(props.setActiveRightTab).not.toHaveBeenCalled();
  });
});
