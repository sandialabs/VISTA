import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ImageClassLabels } from '../ImageClassLabels';

const CLASSES = [
  { id: 'c1', name: 'Porosity', description: 'Gas pockets in the weld' },
  { id: 'c2', name: 'Crack', description: null },
  { id: 'c3', name: 'Inclusion', description: 'Foreign material' },
];

function makeImageClasses(overrides = {}) {
  const classifications = overrides.classifications ?? { 'img-1': [{ id: 'r1', image_id: 'img-1', class_id: 'c1' }] };
  const classes = overrides.classes ?? CLASSES;
  return {
    enabled: true,
    readOnly: false,
    classes,
    classesLoaded: true,
    classesById: new Map(classes.map((entry) => [String(entry.id), entry])),
    getImageClassifications: jest.fn((imageId) => classifications[imageId] ?? null),
    toggleImageClass: jest.fn(),
    isPending: jest.fn(() => false),
    error: '',
    ...overrides,
  };
}

const renderLabels = (props = {}) => render(
  <ImageClassLabels imageId="img-1" imageLabel="part-1_top.png" imageClasses={makeImageClasses()} {...props} />,
);

describe('ImageClassLabels', () => {
  test.each([
    ['disabled', { imageClasses: makeImageClasses({ enabled: false }) }],
    ['missing image id', { imageId: '' }],
    ['missing hook value', { imageClasses: null }],
  ])('renders nothing when %s', (_, props) => {
    const { container } = renderLabels(props);
    expect(container).toBeEmptyDOMElement();
  });

  describe('panel variant (single image view)', () => {
    const renderPanel = (imageClasses = makeImageClasses()) => renderLabels({ imageClasses });

    test('lists every class as a checkbox with the applied count', () => {
      renderPanel();
      const panel = screen.getByRole('region', { name: 'Image classes for part-1_top.png' });
      expect(within(panel).getByRole('heading', { name: 'Image Classes' })).toBeInTheDocument();
      expect(within(panel).getByLabelText('1 applied')).toHaveTextContent('1');
      expect(within(panel).getAllByRole('checkbox').map((box) => box.checked)).toEqual([true, false, false]);
      expect(screen.queryByRole('button', { name: /Edit image classes/ })).not.toBeInTheDocument();
    });

    test('toggles a class and keeps clicks from reaching the modal', () => {
      const imageClasses = makeImageClasses();
      const onModalClick = jest.fn();
      render(
        <div onClick={onModalClick}>
          <ImageClassLabels imageId="img-1" imageLabel="x" imageClasses={imageClasses} />
        </div>,
      );
      fireEvent.click(screen.getByRole('checkbox', { name: /Inclusion/ }));
      expect(imageClasses.toggleImageClass).toHaveBeenCalledWith('img-1', 'c3');
      expect(onModalClick).not.toHaveBeenCalled();
    });

    test('shows read-only, loading, empty and error states', () => {
      const first = renderPanel(makeImageClasses({ readOnly: true }));
      expect(screen.getByText('Read-only')).toBeInTheDocument();
      screen.getAllByRole('checkbox').forEach((box) => expect(box).toBeDisabled());
      first.unmount();

      const second = renderPanel(makeImageClasses({ classifications: {} }));
      expect(screen.getByText('Loading…')).toBeInTheDocument();
      second.unmount();

      const third = renderPanel(makeImageClasses({ classes: [], classifications: { 'img-1': [] } }));
      expect(screen.getByText(/No image classes are defined/)).toBeInTheDocument();
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
      third.unmount();

      renderPanel(makeImageClasses({ error: 'Failed to load image class labels.' }));
      expect(screen.getByRole('alert')).toHaveTextContent('Failed to load image class labels.');
    });
  });
});
