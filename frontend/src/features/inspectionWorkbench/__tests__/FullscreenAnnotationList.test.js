import { fireEvent, render, screen } from '@testing-library/react';

import { FullscreenAnnotationList } from '../FullscreenAnnotationList';

const annotationItem = {
  key: 'annotation:a1',
  id: 'a1',
  kind: 'vista_box',
  source: { resource: 'annotation', resourceId: 'a1' },
  visible: true,
};
const overlayItem = {
  key: 'source_image:o1',
  id: 'o1',
  kind: 'external_overlay',
  label: 'Porosity',
  source: { resource: 'source_image', resourceId: 'o1' },
  visible: true,
};

const buildRows = () => [
  { id: 'a1', annotationType: 'box', title: 'Scratch', summary: '2 mm', color: '#ff0000', inspectionItem: annotationItem },
  { id: 'm1', annotationType: 'measurement', title: 'Loose line', summary: '3 mm', color: '#00ff00' },
  { id: 'o1', annotationType: 'external_overlay', title: 'External: Porosity', summary: 'Assigned', color: '#0000ff', inspectionItem: overlayItem },
];

function renderList({ readOnly = false, openInspectionItemConfigModal = jest.fn() } = {}) {
  const fullscreenHandlers = {
    setSelectedAnnotationId: jest.fn(),
    setFullscreenBoundsEditAnnotationId: jest.fn(),
    cropBoxAnnotation: jest.fn(),
    deleteMeasurementAnnotation: jest.fn(),
    openInspectionItemConfigModal,
  };
  render(
    <FullscreenAnnotationList
      readOnly={readOnly}
      projectType="PT1"
      model={{ isMprFullscreen: false, fullscreenAnnotationItems: buildRows() }}
      tools={{ croppingAnnotationId: null }}
      annotations={{ selectedAnnotationId: null }}
      fullscreenHandlers={fullscreenHandlers}
      handlers={{ setInspectionItemVisibility: jest.fn() }}
    />,
  );
  return fullscreenHandlers;
}

describe('FullscreenAnnotationList edit button', () => {
  it('opens the shared annotation edit modal for an annotation row', () => {
    const handlers = renderList();
    fireEvent.click(screen.getByRole('button', { name: 'Edit fullscreen annotation Scratch' }));
    expect(handlers.openInspectionItemConfigModal).toHaveBeenCalledWith(annotationItem);
    expect(handlers.setSelectedAnnotationId).not.toHaveBeenCalled();
    expect(handlers.setFullscreenBoundsEditAnnotationId).not.toHaveBeenCalled();
  });

  it('opens the modal for an external overlay row', () => {
    const handlers = renderList();
    fireEvent.click(screen.getByRole('button', { name: 'Edit fullscreen overlay External: Porosity' }));
    expect(handlers.openInspectionItemConfigModal).toHaveBeenCalledWith(overlayItem);
  });

  it('shows no edit button for rows without an inspection item', () => {
    renderList();
    expect(screen.getAllByRole('button', { name: /^Edit fullscreen/ })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /Edit fullscreen annotation Loose line/ })).not.toBeInTheDocument();
  });

  it('disables the edit button for read-only users', () => {
    const handlers = renderList({ readOnly: true });
    const button = screen.getByRole('button', { name: 'Edit fullscreen annotation Scratch' });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(handlers.openInspectionItemConfigModal).not.toHaveBeenCalled();
  });
});
