import { FilterImagesPane } from './FilterImagesPane';
import { PartSummaryPane } from './PartSummaryPane';
import { AnnotationsPane } from './AnnotationsPane';
import { WorkbenchCenterPane } from './WorkbenchCenterPane';
import { NcrPane } from './NcrPane';
import { ImageClassesPane } from './ImageClassesPane';
import {
  INSPECTION_FILTER_IMAGES_COLUMN,
  INSPECTION_IMAGE_CLASSES_TAB,
  INSPECTION_NCR_TAB,
} from './inspectionConstants';

// Creates the flexlayout-react factory that maps each inspection tab node to
// its pane: filter images, part summary (left), annotations, NCRs or image
// classes (right), or a center tab.
export const createInspectionFlexLayoutFactory = ({
  annotationsPaneProps,
  centerPaneProps,
  imageClassesPaneProps,
  inspectionHierarchy,
  ncrPaneProps,
  partPaneProps,
}) => (node) => {
  const component = node.getComponent();
  if (component === INSPECTION_FILTER_IMAGES_COLUMN) return <FilterImagesPane {...partPaneProps} />;
  if (component === inspectionHierarchy.leftColumn) return <PartSummaryPane {...partPaneProps} />;
  if (component === inspectionHierarchy.rightColumn) return <AnnotationsPane {...annotationsPaneProps} />;
  if (component === INSPECTION_NCR_TAB && ncrPaneProps) return <NcrPane {...ncrPaneProps} />;
  if (component === INSPECTION_IMAGE_CLASSES_TAB && imageClassesPaneProps) {
    return <ImageClassesPane {...imageClassesPaneProps} />;
  }
  if (inspectionHierarchy.centerTabs.includes(component)) return <WorkbenchCenterPane tabKey={component} {...centerPaneProps} />;
  return null;
};
