import React, { useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import ImageSelectionQueryEditor from '../ImageSelectionQueryEditor';
import ImageSelectionPreview from '../ImageSelectionPreview';
import InputSelectionModal from '../InputSelectionModal';
import { evaluateSelectionQuery, selectionFieldCatalog } from '../../../features/analyzeWorkbench/imageSelectionQuery';

const img = (id, partId, fields) => ({
  image_id: id, filename: `${id}.png`, part_id: partId, part_serial_number: partId === 'p1' ? '10' : '11', metadata: {}, image_metadata: {}, ...fields,
});
const IMAGES = [
  img('i1', 'p1', { modality: 'optical', side: 'C' }),
  img('i2', 'p1', { modality: 'xray', side: 'C' }),
  img('i3', 'p2', { modality: 'optical', side: 'C' }),
  img('i4', 'p2', { modality: 'optical', side: 'A', image_metadata: { camera: 'alpha' } }),
];
const INPUT_SOURCE = {
  source: { image_count: 4, part_count: 2 },
  parts: [
    { part_id: 'p1', serial_number: '10', display_name: 'Part 10' },
    { part_id: 'p2', serial_number: '11', display_name: 'Part 11' },
  ],
  images: IMAGES,
};

describe('ImageSelectionQueryEditor', () => {
  function Harness({ initial = '', applied = '', onApply = jest.fn(), onClear = jest.fn() }) {
    const [draft, setDraft] = useState(initial);
    return (
      <ImageSelectionQueryEditor
        draft={draft}
        onDraftChange={setDraft}
        appliedQuery={applied}
        evaluation={evaluateSelectionQuery(draft, IMAGES)}
        catalog={selectionFieldCatalog(IMAGES)}
        totalCount={IMAGES.length}
        onApply={onApply}
        onClear={onClear}
      />
    );
  }
  const query = () => screen.getByRole('textbox', { name: 'Query' });

  test('shows "all images" for an empty query and disables Apply until the draft changes', () => {
    render(<Harness />);
    expect(screen.getByRole('status')).toHaveTextContent('No query: all 4 images are selected.');
    expect(screen.getByText('All images')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Apply Query' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Clear Query' })).toBeDisabled();
  });

  test('shows the live match count and warns about unknown keys', () => {
    render(<Harness />);
    fireEvent.change(query(), { target: { value: '(modality:optical AND side:C) NOT serial:10' } });
    expect(screen.getByRole('status')).toHaveTextContent('1 of 4 images match.');
    expect(screen.getByText(/Not applied yet/)).toBeInTheDocument();
    fireEvent.change(query(), { target: { value: 'color:red' } });
    expect(screen.getByRole('status')).toHaveTextContent('0 of 4 images match.');
    expect(screen.getByText('No image has the key "color".')).toBeInTheDocument();
  });

  test('shows syntax errors with position, marks the field invalid and blocks Apply', () => {
    const onApply = jest.fn();
    render(<Harness onApply={onApply} />);
    fireEvent.change(query(), { target: { value: '(modality:optical' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Syntax error at character 18: Expected ")" to close');
    expect(query()).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: 'Apply Query' })).toBeDisabled();
    fireEvent.keyDown(query(), { key: 'Enter', ctrlKey: true });
    expect(onApply).not.toHaveBeenCalled();
  });

  test('applies with the button or Ctrl+Enter, and clears', () => {
    const onApply = jest.fn();
    const onClear = jest.fn();
    render(<Harness onApply={onApply} onClear={onClear} applied="side:C" initial="side:C" />);
    expect(screen.getByText('Query applied')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Apply Query' })).toBeDisabled();
    fireEvent.change(query(), { target: { value: 'side:A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply Query' }));
    fireEvent.keyDown(query(), { key: 'Enter', metaKey: true });
    expect(onApply).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'Clear Query' }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  test('builds terms from the key/value pickers with the chosen join', () => {
    render(<Harness />);
    const key = screen.getByLabelText('Key');
    const value = screen.getByLabelText('Value');
    const join = screen.getByLabelText('Join with');
    expect(value).toBeDisabled();
    expect(join).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add term' })).toBeDisabled();
    expect(within(key).getByRole('option', { name: 'modality (4)' })).toBeInTheDocument();
    expect(within(key).getByRole('option', { name: 'camera (1)' })).toBeInTheDocument();

    fireEvent.change(key, { target: { value: 'modality' } });
    const options = [...document.querySelectorAll('#analyze-query-value-options option')].map((option) => option.value);
    expect(options).toEqual(['optical', 'xray']);
    fireEvent.change(value, { target: { value: 'optical' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add term' }));
    expect(query()).toHaveValue('"modality":"optical"');
    expect(value).toHaveValue('');

    fireEvent.change(key, { target: { value: 'part_serial_number' } });
    fireEvent.change(join, { target: { value: 'NOT' } });
    fireEvent.change(value, { target: { value: '10' } });
    fireEvent.keyDown(value, { key: 'Enter' });
    expect(query()).toHaveValue('"modality":"optical" NOT "part_serial_number":"10"');
    expect(screen.getByRole('status')).toHaveTextContent('2 of 4 images match.');

    fireEvent.change(key, { target: { value: 'side' } });
    fireEvent.change(join, { target: { value: 'OR' } });
    fireEvent.change(value, { target: { value: 'A "quoted"' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add term' }));
    expect(query()).toHaveValue('"modality":"optical" NOT "part_serial_number":"10" OR "side":"A \\"quoted\\""');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('inserts operators and parentheses at the cursor', async () => {
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { callback(); return 0; });
    render(<Harness initial="side:C modality:xray" />);
    const field = query();
    field.setSelectionRange(6, 6);
    fireEvent.click(screen.getByRole('button', { name: 'OR' }));
    expect(field).toHaveValue('side:C OR modality:xray');
    field.setSelectionRange(0, 0);
    fireEvent.click(screen.getByRole('button', { name: 'Insert opening parenthesis' }));
    field.setSelectionRange(field.value.length, field.value.length);
    fireEvent.click(screen.getByRole('button', { name: 'Insert closing parenthesis' }));
    expect(field).toHaveValue('(side:C OR modality:xray)');
    window.requestAnimationFrame.mockRestore();
  });
});

describe('ImageSelectionPreview', () => {
  function Harness(props) {
    const [index, setIndex] = useState(props.start || 0);
    return <ImageSelectionPreview index={index} onIndexChange={setIndex} emptyMessage="Nothing here." {...props} />;
  }

  test('steps through images with Previous/Next and wraps around', () => {
    render(<Harness images={IMAGES.slice(0, 3)} />);
    const preview = () => screen.getByRole('img', { name: /Preview of/ });
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
    expect(preview()).toHaveAttribute('src', '/api/images/i1/thumbnail?width=640&height=640');
    fireEvent.click(screen.getByRole('button', { name: 'Next image' }));
    expect(screen.getByText('2 of 3')).toBeInTheDocument();
    expect(preview()).toHaveAttribute('alt', 'Preview of i2.png');
    fireEvent.click(screen.getByRole('button', { name: 'Next image' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next image' }));
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Previous image' }));
    expect(screen.getByText('3 of 3')).toBeInTheDocument();
  });

  test('supports arrow keys, but not while typing in a field', () => {
    render(
      <Harness images={IMAGES} />,
    );
    const section = screen.getByRole('region', { name: 'Preview' });
    fireEvent.keyDown(section, { key: 'ArrowRight' });
    expect(screen.getByText('2 of 4')).toBeInTheDocument();
    fireEvent.keyDown(section, { key: 'ArrowLeft' });
    fireEvent.keyDown(section, { key: 'ArrowLeft' });
    expect(screen.getByText('4 of 4')).toBeInTheDocument();
  });

  test('shows metadata for the current image and an empty state', () => {
    const { unmount } = render(<Harness images={[IMAGES[3]]} />);
    expect(screen.getByRole('button', { name: 'Next image' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Previous image' })).toBeDisabled();
    const terms = [...document.querySelectorAll('.analyze-preview-fields dt')].map((node) => node.textContent);
    expect(terms).toEqual(expect.arrayContaining(['modality', 'side', 'camera', 'part_serial_number']));
    unmount();
    render(<Harness images={[]} />);
    expect(screen.getByText('0 of 0')).toBeInTheDocument();
    expect(screen.getByText('Nothing here.')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  test('clamps an out-of-range index when the list shrinks', () => {
    const { rerender } = render(<Harness images={IMAGES} start={3} />);
    expect(screen.getByText('4 of 4')).toBeInTheDocument();
    rerender(<Harness images={IMAGES.slice(0, 2)} start={3} />);
    expect(screen.getByText('2 of 2')).toBeInTheDocument();
  });

  test('falls back to a placeholder when the thumbnail fails', () => {
    render(<Harness images={IMAGES} />);
    fireEvent.error(screen.getByRole('img', { name: 'Preview of i1.png' }));
    expect(screen.getByRole('img', { name: 'No preview for i1.png' })).toHaveTextContent('No preview available');
    fireEvent.click(screen.getByRole('button', { name: 'Next image' }));
    expect(screen.getByRole('img', { name: 'Preview of i2.png' })).toBeInTheDocument();
  });

  test('offers "Use as example" for the current image', () => {
    const onUseAsExample = jest.fn();
    render(<Harness images={IMAGES} onUseAsExample={onUseAsExample} exampleImageId="i2" />);
    fireEvent.click(screen.getByRole('button', { name: 'Use as example' }));
    expect(onUseAsExample).toHaveBeenCalledWith('i1');
    fireEvent.click(screen.getByRole('button', { name: 'Next image' }));
    expect(screen.getByRole('button', { name: 'Example image' })).toBeDisabled();
  });
});

describe('InputSelectionModal', () => {
  // Minimal stand-in for useAnalyzeWorkflowEditor's selection state.
  function Harness({ initialQuery = '', initialIds = IMAGES.map((image) => image.image_id), onClose = jest.fn(), spies = {} }) {
    const [query, setQuery] = useState(initialQuery);
    const [ids, setIds] = useState(initialIds);
    const [example, setExample] = useState(initialIds[0] || '');
    const set = new Set(ids);
    return (
      <InputSelectionModal
        inputSource={INPUT_SOURCE}
        processImageSet={set}
        stagedImages={IMAGES.filter((image) => set.has(image.image_id))}
        availableImages={IMAGES.filter((image) => !set.has(image.image_id))}
        exampleImageId={example}
        selectionQuery={query}
        onApplyQuery={(next) => {
          spies.onApplyQuery?.(next);
          const result = evaluateSelectionQuery(next, IMAGES);
          if (result.ok) {
            setQuery(next.trim());
            setIds(result.matchIds);
          }
          return result;
        }}
        onChooseExample={(value) => { spies.onChooseExample?.(value); setExample(value); }}
        onClose={onClose}
        onDragStart={jest.fn()}
        onDrop={jest.fn()}
        onMoveImage={(id) => setIds((previous) => [...previous, id])}
        onRemoveImage={(id) => setIds((previous) => previous.filter((entry) => entry !== id))}
        onMovePart={jest.fn()}
        onRemovePart={jest.fn()}
      />
    );
  }
  const dialog = () => screen.getByRole('dialog', { name: 'Input Images' });
  const summary = () => screen.getByTestId('analyze-selection-summary');

  test('renders as a modal dialog in document.body with the query focused', () => {
    render(<Harness />);
    expect(dialog()).toHaveAttribute('aria-modal', 'true');
    expect(dialog().closest('.modal-backdrop').parentElement).toBe(document.body);
    expect(screen.getByRole('textbox', { name: 'Query' })).toHaveFocus();
    expect(summary()).toHaveTextContent('4 of 4 images selected');
    expect(summary()).toHaveTextContent('no query (all images)');
  });

  test('applies a query, updates the selection and preview', () => {
    const onApplyQuery = jest.fn();
    render(<Harness spies={{ onApplyQuery }} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Query' }), { target: { value: ' modality:optical NOT serial:10 ' } });
    // Before applying, the preview follows the draft.
    expect(screen.getByRole('heading', { name: 'Preview: query matches (not applied)' })).toBeInTheDocument();
    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Apply Query' }));
    expect(onApplyQuery).toHaveBeenCalledWith(' modality:optical NOT serial:10 ');
    expect(summary()).toHaveTextContent('2 of 4 images selected');
    expect(summary()).toHaveTextContent('by metadata query');
    expect(summary()).toHaveTextContent('Query applied: 2 images selected.');
    expect(screen.getByRole('heading', { name: 'Preview: selected images' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Query' })).toHaveValue('modality:optical NOT serial:10');
  });

  test('tracks manual changes on top of the query and can reset to it', () => {
    render(<Harness initialQuery="side:C" initialIds={['i1', 'i2', 'i3']} />);
    expect(summary()).not.toHaveTextContent('manual changes');
    const notSelected = screen.getByTestId('analyze-loaded-dropzone');
    fireEvent.click(within(notSelected).getByRole('button', { name: 'Process' }));
    const processColumn = screen.getByTestId('analyze-process-dropzone');
    fireEvent.click(within(processColumn).getAllByRole('button', { name: 'Remove' })[0]);
    expect(summary()).toHaveTextContent('manual changes: 1 added, 1 removed');
    fireEvent.click(screen.getByRole('button', { name: 'Reset to query' }));
    expect(summary()).not.toHaveTextContent('manual changes');
    expect(summary()).toHaveTextContent('3 of 4 images selected');
  });

  test('clearing the query selects every image again', () => {
    render(<Harness initialQuery="side:A" initialIds={['i4']} />);
    expect(screen.getByRole('textbox', { name: 'Query' })).toHaveValue('side:A');
    fireEvent.click(screen.getByRole('button', { name: 'Clear Query' }));
    expect(summary()).toHaveTextContent('4 of 4 images selected');
    expect(summary()).toHaveTextContent('Query cleared: all 4 images selected.');
    expect(screen.getByRole('textbox', { name: 'Query' })).toHaveValue('');
  });

  test('a query matching nothing leaves an empty selection with guidance', () => {
    render(<Harness />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Query' }), { target: { value: 'modality:ct' } });
    expect(screen.getByText('No images match this query.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Apply Query' }));
    expect(summary()).toHaveTextContent('0 of 4 images selected');
    expect(screen.getByText(/No images are selected/)).toBeInTheDocument();
  });

  test('uses the previewed image as the example', () => {
    const onChooseExample = jest.fn();
    render(<Harness spies={{ onChooseExample }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Next image' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use as example' }));
    expect(onChooseExample).toHaveBeenCalledWith('i2');
    expect(screen.getByLabelText('Choose Example')).toHaveValue('i2');
  });

  test('closes with Escape, the close button, Done, or a backdrop click but not a click inside', () => {
    const onClose = jest.fn();
    render(<Harness onClose={onClose} />);
    fireEvent.mouseDown(dialog());
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Close Input Images settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.mouseDown(dialog().closest('.modal-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(4);
  });

  test('restores focus to the opener on close', () => {
    function Opener() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Open settings</button>
          {open && <Harness onClose={() => setOpen(false)} />}
        </>
      );
    }
    render(<Opener />);
    const opener = screen.getByRole('button', { name: 'Open settings' });
    opener.focus();
    fireEvent.click(opener);
    expect(screen.getByRole('textbox', { name: 'Query' })).toHaveFocus();
    act(() => { fireEvent.keyDown(document, { key: 'Escape' }); });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });
});
