import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { InspectionImageTile } from '../InspectionImageTile';

// Annotation lines and boxes belong to the View Parts tab. The Image Metadata
// tab shows metadata over the dimmed image and must not draw shapes on top of
// it, nor let a draw tool create shapes there.

const line = { id: 'line-1', x1: 10, y1: 10, x2: 90, y2: 10, imageWidth: 100, imageHeight: 100, color: '#06b6d4' };
const box = { id: 'box-1', x: 20, y: 20, width: 40, height: 40, imageWidth: 100, imageHeight: 100, color: '#f97316' };
const entry = { id: 'p-source-0', imageRef: 'img-1', imageId: 'img-1', filename: 'img.png', viewName: 'front', overlay: false };

function renderTile(tabKey) {
  const handlers = {
    setSelectedImageRef: jest.fn(),
    setFullscreenImageModal: jest.fn(),
    handleTileBoxPointerDown: jest.fn(),
    handleTileAnnotationPointerMove: jest.fn(),
    handleTileBoxPointerUp: jest.fn(),
    handleTileBoxPointerCancel: jest.fn(),
    handleTileAnnotationPointerDown: jest.fn(() => false),
  };
  const utils = render(
    <InspectionImageTile
      entry={entry}
      tabKey={tabKey}
      readOnly={false}
      selection={{
        isAllImagesSelection: false,
        selectedImageRef: '',
        projectImageLookup: { 'img-1': { id: 'img-1', filename: 'img.png', metadata: { grade: 'A' } } },
      }}
      tileView={{
        imageEnabled: true,
        annotationOpacityMultiplier: 1,
        measurementLinesByImageId: { 'img-1': [line] },
        boxAnnotationsByImageId: { 'img-1': [box] },
        tileGeometryDragPreview: null,
        tileAnnotationPreview: null,
        selectedAnnotationId: '',
        deletingOverlayId: '',
        suppressNextTileClickRef: { current: false },
        getBoxWithDerivedDimensions: (value) => value,
        getUnitForImage: () => 'mm',
      }}
      handlers={handlers}
    />,
  );
  return { ...utils, handlers };
}

const surface = (container) => container.querySelector('.inspection-image-annotation-surface');

describe('Image Metadata tab tiles', () => {
  test('View Parts draws the shapes and passes pointer input to the draw tools', () => {
    const { container, handlers } = renderTile('view_parts');
    expect(screen.getByLabelText('tile measurement overlay')).toBeInTheDocument();
    expect(container.querySelectorAll('.inspection-annotation-drag-target')).toHaveLength(2);
    fireEvent.pointerDown(surface(container));
    expect(handlers.handleTileBoxPointerDown).toHaveBeenCalled();
  });

  test('Image Metadata draws no shapes or edit handles and ignores draw input', () => {
    const { container, handlers } = renderTile('image_metadata');
    expect(screen.queryByLabelText('tile measurement overlay')).not.toBeInTheDocument();
    expect(container.querySelectorAll('.inspection-annotation-drag-target')).toHaveLength(0);
    const target = surface(container);
    fireEvent.pointerDown(target);
    fireEvent.pointerMove(target);
    fireEvent.pointerUp(target);
    fireEvent.click(target);
    expect(handlers.handleTileBoxPointerDown).not.toHaveBeenCalled();
    expect(handlers.handleTileAnnotationPointerMove).not.toHaveBeenCalled();
    expect(handlers.handleTileBoxPointerUp).not.toHaveBeenCalled();
    expect(handlers.handleTileAnnotationPointerDown).not.toHaveBeenCalled();
    // Clicking still opens the image fullscreen, where shapes are shown.
    expect(handlers.setFullscreenImageModal).toHaveBeenCalledWith(expect.objectContaining({ imageId: 'img-1' }));
  });
});
