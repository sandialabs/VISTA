import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ImageClassesPane } from '../ImageClassesPane';
import { buildImageClassPaneEntries, resolveSelectedImageClassEntry } from '../imageClassesPaneModel';

const LOOKUP = {
  'id-a': { id: 'id-a', filename: 'a.png' },
  'a.png': { id: 'id-a', filename: 'a.png' },
  'id-b': { id: 'id-b', filename: 'b%20top.png' },
  'id-c': { id: 'id-c', filename: 'c.png', displayName: 'C display' },
  'by-name.png': { id: 'id-n', filename: 'by-name.png' },
};

describe('buildImageClassPaneEntries', () => {
  test('lists each stored image once, in display order, with decoded labels', () => {
    const refs = [
      { imageRef: 'ref-b', imageId: 'id-b', filename: 'b%20top.png' },
      { imageRef: 'ref-a', imageId: 'id-a' },
      { imageRef: 'ref-a-again', imageId: 'id-a' }, // same image in another tile
      { imageRef: 'ref-missing', imageId: 'nope' }, // not a stored image
      { imageRef: 'ref-n', filename: 'by-name.png' }, // resolved by filename
      { imageRef: 'ref-c', imageId: 'id-c', aggregatePartLabel: 'SN-2', overlay: true, overlaySourceLabel: 'Heatmap' },
      null,
    ];
    expect(buildImageClassPaneEntries(refs, LOOKUP)).toEqual([
      { key: 'id-b', imageId: 'id-b', imageRef: 'ref-b', label: 'b top.png', partLabel: '', overlayLabel: '' },
      { key: 'id-a', imageId: 'id-a', imageRef: 'ref-a', label: 'a.png', partLabel: '', overlayLabel: '' },
      { key: 'id-n', imageId: 'id-n', imageRef: 'ref-n', label: 'by-name.png', partLabel: '', overlayLabel: '' },
      { key: 'id-c', imageId: 'id-c', imageRef: 'ref-c', label: 'C display', partLabel: 'SN-2', overlayLabel: 'Heatmap' },
    ]);
  });

  test('tolerates missing input', () => {
    expect(buildImageClassPaneEntries(undefined, LOOKUP)).toEqual([]);
    expect(buildImageClassPaneEntries([{ imageRef: 'x', imageId: 'id-a' }])).toEqual([]);
  });
});

describe('resolveSelectedImageClassEntry', () => {
  const allRefs = [
    { imageRef: 'ref-a', imageId: 'id-a' },
    { imageRef: 'ref-b', imageId: 'id-b' },
    { imageRef: 'ref-a2', imageId: 'id-a' },
  ];
  const visible = buildImageClassPaneEntries(allRefs.slice(0, 1), LOOKUP);

  test('finds the visible entry and its index, matching duplicate tiles by image', () => {
    expect(resolveSelectedImageClassEntry({ entries: visible, imageRefs: allRefs, selectedImageRef: 'ref-a', projectImageLookup: LOOKUP }))
      .toEqual({ entry: visible[0], index: 0 });
    expect(resolveSelectedImageClassEntry({ entries: visible, imageRefs: allRefs, selectedImageRef: 'ref-a2', projectImageLookup: LOOKUP }))
      .toEqual({ entry: visible[0], index: 0 });
  });

  test('still returns a filtered-out selected image so it can be labelled', () => {
    const result = resolveSelectedImageClassEntry({ entries: visible, imageRefs: allRefs, selectedImageRef: 'ref-b', projectImageLookup: LOOKUP });
    expect(result.index).toBe(-1);
    expect(result.entry).toMatchObject({ imageId: 'id-b', imageRef: 'ref-b' });
  });

  test('returns nothing without a selection or a stored image', () => {
    expect(resolveSelectedImageClassEntry({ entries: visible, imageRefs: allRefs, selectedImageRef: '' }))
      .toEqual({ entry: null, index: -1 });
    expect(resolveSelectedImageClassEntry({ entries: visible, imageRefs: [{ imageRef: 'x', imageId: 'nope' }], selectedImageRef: 'x', projectImageLookup: LOOKUP }))
      .toEqual({ entry: null, index: -1 });
  });
});

const CLASSES = [
  { id: 'c1', name: 'Porosity', description: 'Gas pockets' },
  { id: 'c2', name: 'Crack', description: null },
];
const ENTRIES = [
  { key: 'i1', imageId: 'i1', imageRef: 'r1', label: 'one.png', partLabel: '', overlayLabel: '' },
  { key: 'i2', imageId: 'i2', imageRef: 'r2', label: 'two.png', partLabel: 'SN-7', overlayLabel: '' },
  { key: 'i3', imageId: 'i3', imageRef: 'r3', label: 'three.png', partLabel: '', overlayLabel: 'Heatmap' },
];

function makeImageClasses(overrides = {}) {
  const classifications = overrides.classifications ?? {
    i1: [{ id: 'r-1', image_id: 'i1', class_id: 'c1' }],
    i2: [],
    i3: [{ id: 'r-2', image_id: 'i3', class_id: 'c1' }, { id: 'r-3', image_id: 'i3', class_id: 'c2' }],
  };
  const classes = overrides.classes ?? CLASSES;
  return {
    enabled: true,
    readOnly: false,
    classes,
    classesLoaded: true,
    classesById: new Map(classes.map((entry) => [entry.id, entry])),
    getImageClassifications: (imageId) => classifications[imageId] ?? null,
    toggleImageClass: jest.fn(),
    isPending: jest.fn(() => false),
    error: '',
    clearError: jest.fn(),
    ...overrides,
  };
}

function renderPane(props = {}) {
  const onSelectImage = jest.fn();
  const imageClasses = props.imageClasses || makeImageClasses();
  const index = props.selectedIndex ?? 0;
  render(
    <ImageClassesPane
      entries={ENTRIES}
      selectedEntry={index >= 0 ? ENTRIES[index] : null}
      selectedIndex={index}
      onSelectImage={onSelectImage}
      imageClasses={imageClasses}
      selectedPart={{ serial_number: 'SN-7' }}
      {...props}
    />,
  );
  return { onSelectImage, imageClasses };
}

describe('ImageClassesPane', () => {
  const card = () => screen.getByTestId('image-classes-selected');
  const list = () => screen.getByTestId('image-classes-image-list');

  test('edits the selected image with every class and its definition', () => {
    const { imageClasses } = renderPane();
    expect(screen.getByText('For selected part: SN-7')).toBeInTheDocument();
    expect(card()).toHaveAccessibleName('Image classes for one.png');
    expect(within(card()).getByText('1 / 3')).toBeInTheDocument();
    expect(within(card()).getByText('1 of 2 classes applied')).toBeInTheDocument();
    expect(within(card()).getByText('Gas pockets')).toBeInTheDocument();
    const boxes = within(card()).getAllByRole('checkbox');
    expect(boxes.map((box) => [box.getAttribute('aria-label'), box.checked])).toEqual([
      ['Porosity image class for one.png', true],
      ['Crack image class for one.png', false],
    ]);
    fireEvent.click(boxes[1]);
    expect(imageClasses.toggleImageClass).toHaveBeenCalledWith('i1', 'c2');
  });

  test('steps through images with wrap-around', () => {
    const { onSelectImage } = renderPane({ selectedIndex: 2 });
    fireEvent.click(screen.getByRole('button', { name: 'Next image' }));
    expect(onSelectImage).toHaveBeenLastCalledWith(ENTRIES[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Previous image' }));
    expect(onSelectImage).toHaveBeenLastCalledWith(ENTRIES[1]);
  });

  test('a filtered-out selection is still editable and stepping starts from the list ends', () => {
    const hidden = { key: 'h', imageId: 'h', imageRef: 'rh', label: 'hidden.png', partLabel: '', overlayLabel: '' };
    const { onSelectImage } = renderPane({ selectedEntry: hidden, selectedIndex: -1 });
    expect(card()).toHaveAccessibleName('Image classes for hidden.png');
    expect(within(card()).getByText('– / 3')).toBeInTheDocument();
    expect(screen.getByText('This image is hidden by the current filters.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next image' }));
    expect(onSelectImage).toHaveBeenLastCalledWith(ENTRIES[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Previous image' }));
    expect(onSelectImage).toHaveBeenLastCalledWith(ENTRIES[2]);
  });

  test('lists every image with its classes and selects on click', () => {
    const { onSelectImage } = renderPane();
    expect(screen.getByText('2 of 3 labelled')).toBeInTheDocument();
    const rows = within(list()).getAllByRole('button');
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual([
      'Select one.png, classes: Porosity',
      'Select two.png, no classes',
      'Select three.png, classes: Porosity, Crack',
    ]);
    expect(rows[0]).toHaveAttribute('aria-current', 'true');
    expect(rows[1]).not.toHaveAttribute('aria-current');
    expect(within(rows[1]).getByText('SN-7')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Images per class' })).not.toBeInTheDocument();
    fireEvent.click(rows[2]);
    expect(onSelectImage).toHaveBeenCalledWith(ENTRIES[2]);
  });

  test('filters the list to labelled or unlabelled images', () => {
    renderPane();
    fireEvent.click(screen.getByRole('tab', { name: 'Unlabelled' }));
    expect(within(list()).getAllByRole('button').map((row) => row.textContent)).toEqual([expect.stringContaining('two.png')]);
    fireEvent.click(screen.getByRole('tab', { name: 'Labelled' }));
    expect(within(list()).getAllByRole('button')).toHaveLength(2);
    fireEvent.click(screen.getByRole('tab', { name: 'All' }));
    expect(within(list()).getAllByRole('button')).toHaveLength(3);
  });

  test('explains empty filter results', () => {
    const labelled = { i1: [{ id: 'x', image_id: 'i1', class_id: 'c1' }], i2: [{ id: 'y', image_id: 'i2', class_id: 'c1' }], i3: [{ id: 'z', image_id: 'i3', class_id: 'c2' }] };
    renderPane({ imageClasses: makeImageClasses({ classifications: labelled }) });
    fireEvent.click(screen.getByRole('tab', { name: 'Unlabelled' }));
    expect(screen.getByText('Every image has a class.')).toBeInTheDocument();
  });

  test('shows loading states without counting unloaded images as unlabelled', () => {
    renderPane({ imageClasses: makeImageClasses({ classifications: {} }) });
    expect(within(card()).getByText('Loading labels…')).toBeInTheDocument();
    within(card()).getAllByRole('checkbox').forEach((box) => expect(box).toBeDisabled());
    fireEvent.click(screen.getByRole('tab', { name: 'Unlabelled' }));
    expect(screen.queryByTestId('image-classes-image-list')).not.toBeInTheDocument();
  });

  test('guides the user when no classes exist or nothing is selected', () => {
    const { unmount } = render(
      <ImageClassesPane entries={ENTRIES} selectedEntry={ENTRIES[0]} selectedIndex={0} onSelectImage={jest.fn()}
        imageClasses={makeImageClasses({ classes: [] })} />,
    );
    expect(screen.getByText(/Add them in Project Configuration > General > Image Classes/)).toBeInTheDocument();
    unmount();
    renderPane({ selectedIndex: -1, selectedEntry: null });
    expect(screen.getByText('Select an image tile to assign classes.')).toBeInTheDocument();
  });

  test('handles an empty view, read-only projects and errors', () => {
    const { unmount } = render(
      <ImageClassesPane entries={[]} selectedEntry={null} selectedIndex={-1} onSelectImage={jest.fn()}
        imageClasses={makeImageClasses()} isAllImagesSelection />,
    );
    expect(screen.getByText('All images in view')).toBeInTheDocument();
    expect(screen.getByText('No images in view.')).toBeInTheDocument();
    unmount();
    const imageClasses = makeImageClasses({ readOnly: true, error: 'Failed to apply the image class label.' });
    renderPane({ imageClasses });
    expect(screen.getByText(/Read-only project/)).toBeInTheDocument();
    within(card()).getAllByRole('checkbox').forEach((box) => expect(box).toBeDisabled());
    expect(screen.getByRole('alert')).toHaveTextContent('Failed to apply the image class label.');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss error' }));
    expect(imageClasses.clearError).toHaveBeenCalled();
  });

  test('disables only the class being saved', () => {
    renderPane({ imageClasses: makeImageClasses({ isPending: (imageId, classId) => imageId === 'i1' && classId === 'c2' }) });
    expect(within(card()).getByRole('checkbox', { name: /^Crack/ })).toBeDisabled();
    expect(within(card()).getByRole('checkbox', { name: /^Porosity/ })).toBeEnabled();
  });
});
