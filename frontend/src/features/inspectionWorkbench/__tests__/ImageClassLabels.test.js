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

  describe('compact variant (part view tile)', () => {
    test('shows applied classes as chips and keeps the checklist closed', () => {
      renderLabels();
      const chips = screen.getByRole('list', { name: 'Image classes applied to part-1_top.png' });
      expect(within(chips).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Porosity']);
      expect(within(chips).getByText('Porosity')).toHaveAttribute('title', 'Gas pockets in the weld');
      const button = screen.getByRole('button', { name: 'Edit image classes for part-1_top.png' });
      expect(button).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    });

    test('shows "No classes" once loaded with nothing applied, and nothing while loading', () => {
      const { unmount } = renderLabels({ imageClasses: makeImageClasses({ classifications: { 'img-1': [] } }) });
      expect(screen.getByText('No classes')).toBeInTheDocument();
      unmount();
      renderLabels({ imageClasses: makeImageClasses({ classifications: {} }) });
      expect(screen.queryByText('No classes')).not.toBeInTheDocument();
    });

    test('opens a checklist of every class with the applied ones checked', () => {
      renderLabels();
      fireEvent.click(screen.getByRole('button', { name: /Edit image classes/ }));
      expect(screen.getByRole('button', { name: /Edit image classes/ })).toHaveAttribute('aria-expanded', 'true');
      const popover = screen.getByRole('group', { name: 'Image classes for part-1_top.png' });
      const boxes = within(popover).getAllByRole('checkbox');
      expect(boxes.map((box) => box.getAttribute('aria-label'))).toEqual([
        'Porosity image class for part-1_top.png',
        'Crack image class for part-1_top.png',
        'Inclusion image class for part-1_top.png',
      ]);
      expect(boxes.map((box) => box.checked)).toEqual([true, false, false]);
      expect(within(popover).getByText('Porosity').closest('label')).toHaveAttribute('title', 'Porosity: Gas pockets in the weld');
      expect(within(popover).getByText('Crack').closest('label')).toHaveAttribute('title', 'Crack');
    });

    test('toggles a class via its checkbox or its name', () => {
      const imageClasses = makeImageClasses();
      renderLabels({ imageClasses });
      fireEvent.click(screen.getByRole('button', { name: /Edit image classes/ }));
      fireEvent.click(screen.getByRole('checkbox', { name: /Crack/ }));
      expect(imageClasses.toggleImageClass).toHaveBeenLastCalledWith('img-1', 'c2');
      fireEvent.click(screen.getByText('Inclusion'));
      expect(imageClasses.toggleImageClass).toHaveBeenLastCalledWith('img-1', 'c3');
      fireEvent.click(screen.getByRole('checkbox', { name: /Porosity/ }));
      expect(imageClasses.toggleImageClass).toHaveBeenLastCalledWith('img-1', 'c1');
      expect(imageClasses.toggleImageClass).toHaveBeenCalledTimes(3);
    });

    test('does not let clicks, pointer or key events reach the tile', () => {
      const onTileClick = jest.fn();
      const onTilePointerDown = jest.fn();
      const onTileKeyDown = jest.fn();
      render(
        <div onClick={onTileClick} onPointerDown={onTilePointerDown} onKeyDown={onTileKeyDown}>
          <ImageClassLabels imageId="img-1" imageLabel="tile" imageClasses={makeImageClasses()} />
        </div>,
      );
      const button = screen.getByRole('button', { name: /Edit image classes/ });
      fireEvent.pointerDown(button);
      fireEvent.click(button);
      const checkbox = screen.getByRole('checkbox', { name: /Crack/ });
      fireEvent.click(checkbox);
      fireEvent.keyDown(checkbox, { key: 'z' });
      expect(onTileClick).not.toHaveBeenCalled();
      expect(onTilePointerDown).not.toHaveBeenCalled();
      expect(onTileKeyDown).not.toHaveBeenCalled();
    });

    test('closes on Escape without letting the key reach document handlers', () => {
      const documentKeyDown = jest.fn();
      document.addEventListener('keydown', documentKeyDown);
      try {
        renderLabels();
        fireEvent.click(screen.getByRole('button', { name: /Edit image classes/ }));
        fireEvent.keyDown(document.body, { key: 'Escape' });
        expect(screen.queryByRole('group')).not.toBeInTheDocument();
        expect(documentKeyDown).not.toHaveBeenCalled();
      } finally {
        document.removeEventListener('keydown', documentKeyDown);
      }
    });

    test('closes on an outside pointer press but not on one inside', () => {
      render(
        <div>
          <button type="button">outside</button>
          <ImageClassLabels imageId="img-1" imageLabel="tile" imageClasses={makeImageClasses()} />
        </div>,
      );
      fireEvent.click(screen.getByRole('button', { name: /Edit image classes/ }));
      fireEvent.pointerDown(screen.getByRole('checkbox', { name: /Crack/ }));
      expect(screen.getByRole('group')).toBeInTheDocument();
      fireEvent.pointerDown(screen.getByRole('button', { name: 'outside' }));
      expect(screen.queryByRole('group')).not.toBeInTheDocument();
    });

    test('toggles closed when the button is clicked again', () => {
      renderLabels();
      const button = screen.getByRole('button', { name: /Edit image classes/ });
      fireEvent.click(button);
      fireEvent.click(button);
      expect(screen.queryByRole('group')).not.toBeInTheDocument();
      expect(button).toHaveAttribute('aria-expanded', 'false');
    });

    test('explains where to add classes when none are defined', () => {
      renderLabels({ imageClasses: makeImageClasses({ classes: [], classifications: { 'img-1': [] } }) });
      fireEvent.click(screen.getByRole('button', { name: /Edit image classes/ }));
      expect(screen.getByText(/Add them in Project Configuration > General > Image Classes/)).toBeInTheDocument();
    });

    test('shows a loading message before the class list arrives', () => {
      renderLabels({ imageClasses: makeImageClasses({ classes: [], classesLoaded: false }) });
      fireEvent.click(screen.getByRole('button', { name: /Edit image classes/ }));
      expect(screen.getByText('Loading image classes…')).toBeInTheDocument();
    });

    test('disables checkboxes when read-only, pending, or not yet loaded', () => {
      const { unmount } = renderLabels({ imageClasses: makeImageClasses({ readOnly: true }) });
      fireEvent.click(screen.getByRole('button', { name: /Edit image classes/ }));
      screen.getAllByRole('checkbox').forEach((box) => expect(box).toBeDisabled());
      expect(screen.getByText('Read-only project.')).toBeInTheDocument();
      unmount();

      const pending = makeImageClasses({ isPending: jest.fn((_, classId) => classId === 'c2') });
      const second = renderLabels({ imageClasses: pending });
      fireEvent.click(screen.getByRole('button', { name: /Edit image classes/ }));
      expect(screen.getByRole('checkbox', { name: /Crack/ })).toBeDisabled();
      expect(screen.getByRole('checkbox', { name: /Porosity/ })).toBeEnabled();
      second.unmount();

      renderLabels({ imageClasses: makeImageClasses({ classifications: {} }) });
      fireEvent.click(screen.getByRole('button', { name: /Edit image classes/ }));
      screen.getAllByRole('checkbox').forEach((box) => expect(box).toBeDisabled());
    });

    test('shows hook errors inside the open checklist', () => {
      renderLabels({ imageClasses: makeImageClasses({ error: 'Failed to apply the image class label.' }) });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /Edit image classes/ }));
      expect(screen.getByRole('alert')).toHaveTextContent('Failed to apply the image class label.');
    });

    test('skips applied ids whose class is unknown and falls back to "image" as the label', () => {
      renderLabels({
        imageLabel: '',
        imageClasses: makeImageClasses({
          classifications: { 'img-1': [{ id: 'r9', image_id: 'img-1', class_id: 'gone' }] },
        }),
      });
      const chips = screen.getByRole('list', { name: 'Image classes applied to image' });
      expect(within(chips).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['No classes']);
    });
  });

  describe('panel variant (single image view)', () => {
    const renderPanel = (imageClasses = makeImageClasses()) => renderLabels({ variant: 'panel', imageClasses });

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
          <ImageClassLabels imageId="img-1" imageLabel="x" imageClasses={imageClasses} variant="panel" />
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
