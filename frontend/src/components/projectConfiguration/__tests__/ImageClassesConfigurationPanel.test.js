import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  createImageClass,
  deleteImageClass,
  fetchProjectClasses,
  updateImageClass,
} from '../../../api/classes';
import ImageClassesConfigurationPanel from '../ImageClassesConfigurationPanel';
import GeneralConfigurationPanel from '../GeneralConfigurationPanel';

jest.mock('../../../api/classes', () => ({
  createImageClass: jest.fn(),
  deleteImageClass: jest.fn(),
  fetchProjectClasses: jest.fn(),
  updateImageClass: jest.fn(),
}));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const httpError = (status, detail) => Object.assign(new Error(`HTTP ${status}`), {
  status,
  payload: detail === undefined ? undefined : { detail },
});

const CLASSES = [
  { id: 'c1', name: 'Porosity', description: 'Gas pockets' },
  { id: 'c2', name: 'Crack', description: null },
];

const renderPanel = (props = {}) => render(<ImageClassesConfigurationPanel projectId="p1" {...props} />);
const addButton = () => screen.getByRole('button', { name: 'Add Image Class' });
const nameAt = (number) => screen.getByRole('textbox', { name: `Image class name ${number}` });
const definitionAt = (number) => screen.getByLabelText(`Image class definition ${number}`);
const card = (number) => screen.getByTestId(`image-class-card-${number}`);

// Text fields save when they lose focus, like a user leaving the field.
function commitText(element, value) {
  fireEvent.focus(element);
  fireEvent.change(element, { target: { value } });
  fireEvent.blur(element);
}

async function openDraft() {
  await act(async () => {
    fireEvent.click(addButton());
  });
  return nameAt(screen.getAllByRole('listitem').length);
}

describe('ImageClassesConfigurationPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    fetchProjectClasses.mockResolvedValue(CLASSES);
  });

  test('renders as one section card with a count, an Add button and one compact card per class', async () => {
    renderPanel();
    const section = screen.getByRole('region', { name: 'Image classes' });
    expect(section).toHaveClass('part-detail-panel');
    expect(within(section).getByRole('heading', { name: 'Image Classes' })).toBeInTheDocument();
    expect(screen.getByText('Loading image classes…')).toBeInTheDocument();

    expect(await screen.findByDisplayValue('Porosity')).toBeInTheDocument();
    expect(screen.getByLabelText('2 image classes')).toHaveTextContent('2');
    expect(within(section).getByRole('button', { name: 'Add Image Class' })).toBeEnabled();
    const list = within(section).getByRole('list', { name: 'Configured image classes' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(nameAt(1)).toHaveValue('Porosity');
    expect(definitionAt(1)).toHaveValue('Gas pockets');
    expect(nameAt(2)).toHaveValue('Crack');
    expect(definitionAt(2)).toHaveValue('');
    expect(within(card(1)).getByLabelText('Remove image class 1')).toBeInTheDocument();
    // No color swatch and no add form or table.
    expect(section.querySelector('input[type="color"]')).toBeNull();
    expect(within(section).queryByRole('form')).not.toBeInTheDocument();
    expect(within(section).queryByRole('table')).not.toBeInTheDocument();
    expect(fetchProjectClasses).toHaveBeenCalledWith('p1', expect.objectContaining({ signal: expect.any(Object) }));
  });

  test('collapsed cards show a definition preview; clicking into a card reveals the definition field', async () => {
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    expect(definitionAt(1)).not.toBeVisible();
    expect(within(card(1)).getByText('Gas pockets', { selector: '.config-entry-definition-preview' })).toBeVisible();
    fireEvent.click(nameAt(2));
    expect(definitionAt(2)).toBeVisible();
    expect(definitionAt(1)).not.toBeVisible();
    fireEvent.click(screen.getByLabelText('Hide details for image class 2'));
    expect(definitionAt(2)).not.toBeVisible();
  });

  test('shows an empty state with only the Add button when no classes exist', async () => {
    fetchProjectClasses.mockResolvedValue([]);
    renderPanel();
    expect(await screen.findByText('No image classes defined yet.')).toBeInTheDocument();
    expect(screen.queryByLabelText('0 image classes')).not.toBeInTheDocument();
    expect(addButton()).toBeEnabled();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  test('never shows a success status line', async () => {
    createImageClass.mockResolvedValue({ id: 'c3', name: 'Void', description: null });
    updateImageClass.mockResolvedValue({ id: 'c1', name: 'Pores', description: 'Gas pockets' });
    deleteImageClass.mockResolvedValue(null);
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    commitText(await openDraft(), 'Void');
    await waitFor(() => expect(createImageClass).toHaveBeenCalled());
    commitText(nameAt(1), 'Pores');
    await waitFor(() => expect(updateImageClass).toHaveBeenCalled());
    fireEvent.click(screen.getByLabelText('Remove image class 2'));
    fireEvent.click(screen.getByLabelText('Confirm remove image class 2'));
    await waitFor(() => expect(deleteImageClass).toHaveBeenCalled());
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByText(/^(Added|Saved|Removed) image class/)).not.toBeInTheDocument();
  });

  test('Add opens a focused, expanded draft card; the class is created when the name loses focus', async () => {
    createImageClass.mockResolvedValue({ id: 'c3', name: 'Inclusion', description: null });
    renderPanel();
    await screen.findByDisplayValue('Porosity');

    const name = await openDraft();
    expect(name).toHaveFocus();
    expect(name).toHaveValue('');
    expect(definitionAt(3)).toBeVisible();
    expect(addButton()).toBeDisabled();

    // Typing alone sends nothing.
    fireEvent.change(name, { target: { value: '  Inclusion ' } });
    fireEvent.blur(name, { relatedTarget: definitionAt(3) });
    // Leaving the name for the definition creates the class.
    await waitFor(() => expect(createImageClass).toHaveBeenCalledTimes(1));

    expect(createImageClass).toHaveBeenCalledWith('p1', { name: 'Inclusion', description: null });
    await waitFor(() => expect(screen.getByLabelText('3 image classes')).toBeInTheDocument());
    expect(nameAt(3)).toHaveValue('Inclusion');
    expect(addButton()).toBeEnabled();

    // The card stays in place: the definition now edits the saved class.
    updateImageClass.mockResolvedValue({ id: 'c3', name: 'Inclusion', description: 'Foreign material' });
    commitText(definitionAt(3), ' Foreign material  ');
    await waitFor(() => expect(updateImageClass).toHaveBeenCalledWith('c3', { description: 'Foreign material' }));
  });

  test('a definition typed before the name is sent with the new class', async () => {
    createImageClass.mockResolvedValue({ id: 'c3', name: 'Inclusion', description: 'Foreign material' });
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    const name = await openDraft();
    const definition = definitionAt(3);
    fireEvent.focus(definition);
    fireEvent.change(definition, { target: { value: ' Foreign material ' } });
    fireEvent.blur(definition, { relatedTarget: name });
    commitText(name, 'Inclusion');
    await waitFor(() => expect(createImageClass).toHaveBeenCalledWith('p1', {
      name: 'Inclusion',
      description: 'Foreign material',
    }));
    expect(updateImageClass).not.toHaveBeenCalled();
  });

  test('Enter in the draft name creates the class', async () => {
    createImageClass.mockResolvedValue({ id: 'c3', name: 'Void', description: null });
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    const name = await openDraft();
    fireEvent.change(name, { target: { value: 'Void' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    await waitFor(() => expect(createImageClass).toHaveBeenCalledWith('p1', { name: 'Void', description: null }));
  });

  test('sends a null definition when it is left blank', async () => {
    createImageClass.mockResolvedValue({ id: 'c3', name: 'Void', description: null });
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    const name = await openDraft();
    const definition = definitionAt(3);
    fireEvent.focus(definition);
    fireEvent.change(definition, { target: { value: '   ' } });
    // Moving from the definition to the name stays inside the card.
    fireEvent.blur(definition, { relatedTarget: name });
    commitText(name, 'Void');
    await waitFor(() => expect(createImageClass).toHaveBeenCalledWith('p1', { name: 'Void', description: null }));
  });

  test('a draft with a definition but no name is discarded when focus leaves the card', async () => {
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    await openDraft();
    commitText(definitionAt(3), 'Orphan definition');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(createImageClass).not.toHaveBeenCalled();
  });

  test('a draft left without a name is discarded', async () => {
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    const name = await openDraft();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    fireEvent.blur(name);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(addButton()).toBeEnabled();
    expect(createImageClass).not.toHaveBeenCalled();
  });

  test('a draft is removed with × without a confirmation', async () => {
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    const name = await openDraft();
    fireEvent.change(name, { target: { value: 'Typed' } });
    fireEvent.click(screen.getByLabelText('Remove image class 3'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(createImageClass).not.toHaveBeenCalled();
  });

  test('blocks blank and duplicate names on the client', async () => {
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    const name = await openDraft();

    fireEvent.keyDown(name, { key: 'Enter' });
    expect(within(card(3)).getByText('Enter a class name.')).toBeInTheDocument();
    expect(name).toHaveAttribute('aria-invalid', 'true');

    fireEvent.change(name, { target: { value: ' POROSITY ' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    expect(within(card(3)).getByText('A class with this name already exists.')).toBeInTheDocument();
    fireEvent.blur(name);
    expect(createImageClass).not.toHaveBeenCalled();
    // The typed name stays so it can be fixed.
    expect(name).toHaveValue(' POROSITY ');
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
  });

  test('shows the server error when adding fails and keeps the typed name for a retry', async () => {
    createImageClass
      .mockRejectedValueOnce(httpError(409, "An image class named 'Void' already exists in this project"))
      .mockResolvedValueOnce({ id: 'c3', name: 'Void 2', description: null });
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    const name = await openDraft();
    commitText(name, 'Void');
    expect(await screen.findByRole('alert')).toHaveTextContent("An image class named 'Void' already exists in this project");
    expect(name).toHaveValue('Void');
    expect(screen.getAllByRole('listitem')).toHaveLength(3);

    commitText(name, 'Void 2');
    await waitFor(() => expect(createImageClass).toHaveBeenLastCalledWith('p1', { name: 'Void 2', description: null }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  test('shows Adding… while the request is in flight and ignores repeated commits', async () => {
    const create = deferred();
    createImageClass.mockReturnValue(create.promise);
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    const name = await openDraft();
    commitText(name, 'Void');
    expect(within(card(3)).getByText('Adding…')).toBeInTheDocument();
    expect(name).toHaveAttribute('readonly');
    expect(screen.getByLabelText('Remove image class 3')).toBeDisabled();
    expect(addButton()).toBeDisabled();
    fireEvent.focus(name);
    fireEvent.keyDown(name, { key: 'Enter' });
    fireEvent.blur(name);
    expect(createImageClass).toHaveBeenCalledTimes(1);
    await act(async () => { create.resolve({ id: 'c3', name: 'Void', description: null }); });
    expect(within(card(3)).queryByText('Adding…')).not.toBeInTheDocument();
    expect(addButton()).toBeEnabled();
  });

  test('a definition committed while the class is being created is saved afterwards', async () => {
    const create = deferred();
    createImageClass.mockReturnValue(create.promise);
    updateImageClass.mockResolvedValue({ id: 'c3', name: 'Void', description: 'Late text' });
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    const name = await openDraft();
    commitText(name, 'Void');
    commitText(definitionAt(3), 'Late text');
    await act(async () => { create.resolve({ id: 'c3', name: 'Void', description: null }); });
    await waitFor(() => expect(updateImageClass).toHaveBeenCalledWith('c3', { description: 'Late text' }));
  });

  test('edits save only when a field loses focus, sending just the changed field', async () => {
    updateImageClass
      .mockResolvedValueOnce({ id: 'c2', name: 'Hairline crack', description: null })
      .mockResolvedValueOnce({ id: 'c2', name: 'Hairline crack', description: 'Thin' });
    renderPanel();
    const name = await screen.findByRole('textbox', { name: 'Image class name 2' });
    expect(within(card(2)).queryByRole('button', { name: /Save|Revert/ })).not.toBeInTheDocument();

    fireEvent.focus(name);
    fireEvent.change(name, { target: { value: ' Hairline crack ' } });
    expect(updateImageClass).not.toHaveBeenCalled();
    fireEvent.blur(name);
    await waitFor(() => expect(updateImageClass).toHaveBeenCalledWith('c2', { name: 'Hairline crack' }));

    const definition = definitionAt(2);
    fireEvent.focus(definition);
    fireEvent.change(definition, { target: { value: 'Thin' } });
    fireEvent.keyDown(definition, { key: 'Enter' });
    expect(updateImageClass).toHaveBeenCalledTimes(1);
    fireEvent.blur(definition);
    await waitFor(() => expect(updateImageClass).toHaveBeenLastCalledWith('c2', { description: 'Thin' }));
    await waitFor(() => expect(name).toHaveValue('Hairline crack'));
  });

  test('saves the name with Enter, and leaving an unchanged field sends nothing', async () => {
    updateImageClass.mockResolvedValue({ id: 'c1', name: 'Pores', description: 'Gas pockets' });
    renderPanel();
    const name = await screen.findByRole('textbox', { name: 'Image class name 1' });
    fireEvent.focus(name);
    fireEvent.blur(name);
    fireEvent.focus(definitionAt(1));
    fireEvent.blur(definitionAt(1));
    expect(updateImageClass).not.toHaveBeenCalled();

    fireEvent.focus(name);
    fireEvent.change(name, { target: { value: 'Pores' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    await waitFor(() => expect(updateImageClass).toHaveBeenCalledWith('c1', { name: 'Pores' }));
  });

  test('clearing a definition sends null', async () => {
    updateImageClass.mockResolvedValue({ id: 'c1', name: 'Porosity', description: null });
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    commitText(definitionAt(1), '  ');
    await waitFor(() => expect(updateImageClass).toHaveBeenCalledWith('c1', { description: null }));
  });

  test('blocks renaming to another class name or to blank, keeping the typed text', async () => {
    renderPanel();
    const name = await screen.findByRole('textbox', { name: 'Image class name 2' });
    commitText(name, 'porosity');
    expect(within(card(2)).getByText('A class with this name already exists.')).toBeInTheDocument();
    expect(name).toHaveValue('porosity');
    commitText(name, '  ');
    expect(within(card(2)).getByText('Enter a class name.')).toBeInTheDocument();
    expect(updateImageClass).not.toHaveBeenCalled();
    // Typing clears the message.
    fireEvent.change(name, { target: { value: 'Crack' } });
    expect(within(card(2)).queryByText('Enter a class name.')).not.toBeInTheDocument();
  });

  test('blocks control characters in names and overly long definitions', async () => {
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    commitText(nameAt(1), 'Bad\u0007name');
    expect(within(card(1)).getByText('Class names cannot contain tabs or control characters.')).toBeInTheDocument();
    commitText(definitionAt(2), 'x'.repeat(2001));
    expect(within(card(2)).getByText('Definitions can be at most 2000 characters.')).toBeInTheDocument();
    expect(updateImageClass).not.toHaveBeenCalled();
  });

  test('allows changing only the case of a class name', async () => {
    updateImageClass.mockResolvedValue({ id: 'c2', name: 'CRACK', description: null });
    renderPanel();
    const name = await screen.findByRole('textbox', { name: 'Image class name 2' });
    commitText(name, 'CRACK');
    await waitFor(() => expect(updateImageClass).toHaveBeenCalledWith('c2', { name: 'CRACK' }));
  });

  test('a focused name is not overwritten by a reload; it follows the stored value after blur', async () => {
    const save = deferred();
    updateImageClass.mockReturnValue(save.promise);
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    // Saving class 2 fails with 404, which reloads the list.
    commitText(nameAt(2), 'Gone');
    fetchProjectClasses.mockResolvedValue([{ ...CLASSES[0], name: 'Server name' }]);

    const name = nameAt(1);
    fireEvent.focus(name);
    fireEvent.change(name, { target: { value: 'Typing' } });
    await act(async () => { save.reject(httpError(404, 'Image class not found')); });
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
    expect(name).toHaveValue('Typing');
  });

  test('reloads the list when saving a class that was deleted elsewhere', async () => {
    updateImageClass.mockRejectedValue(httpError(404, 'Image class not found'));
    renderPanel();
    const name = await screen.findByRole('textbox', { name: 'Image class name 2' });
    fetchProjectClasses.mockResolvedValue([CLASSES[0]]);
    commitText(name, 'Other');
    expect(await screen.findByRole('alert')).toHaveTextContent('Image class not found');
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Image class name 2' })).not.toBeInTheDocument());
  });

  test('removes a class only after a red confirmation that warns labels are removed too', async () => {
    deleteImageClass.mockResolvedValue(null);
    renderPanel();
    await screen.findByDisplayValue('Porosity');

    fireEvent.click(within(card(1)).getByRole('button', { name: 'Remove image class 1' }));
    expect(card(1)).toHaveClass('is-confirming');
    expect(within(card(1)).getByRole('alert')).toHaveTextContent(
      'Remove "Porosity"? It is also removed from every image it is applied to.',
    );
    const confirm = within(card(1)).getByRole('button', { name: 'Confirm remove image class 1' });
    expect(confirm).toHaveClass('btn-danger');
    fireEvent.click(within(card(1)).getByRole('button', { name: 'Cancel' }));
    expect(deleteImageClass).not.toHaveBeenCalled();
    expect(within(card(1)).queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.click(within(card(1)).getByRole('button', { name: 'Remove image class 1' }));
    fireEvent.keyDown(within(card(1)).getByRole('button', { name: 'Confirm remove image class 1' }), { key: 'Escape' });
    expect(within(card(1)).queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.click(within(card(1)).getByRole('button', { name: 'Remove image class 1' }));
    fireEvent.click(within(card(1)).getByRole('button', { name: 'Confirm remove image class 1' }));
    await waitFor(() => expect(screen.queryByDisplayValue('Porosity')).not.toBeInTheDocument());
    expect(deleteImageClass).toHaveBeenCalledWith('c1');
    expect(screen.getByLabelText('1 image classes')).toBeInTheDocument();
    expect(nameAt(1)).toHaveValue('Crack');
  });

  test('shows Removing… while a removal is in flight', async () => {
    const remove = deferred();
    deleteImageClass.mockReturnValue(remove.promise);
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    fireEvent.click(screen.getByLabelText('Remove image class 1'));
    fireEvent.click(screen.getByLabelText('Confirm remove image class 1'));
    expect(within(card(1)).getByRole('button', { name: 'Confirm remove image class 1' })).toHaveTextContent('Removing…');
    expect(within(card(1)).getByRole('button', { name: 'Confirm remove image class 1' })).toBeDisabled();
    fireEvent.click(within(card(1)).getByRole('button', { name: 'Confirm remove image class 1' }));
    expect(deleteImageClass).toHaveBeenCalledTimes(1);
    await act(async () => { remove.resolve(null); });
    expect(screen.queryByDisplayValue('Porosity')).not.toBeInTheDocument();
  });

  test('treats a 404 on remove as already removed', async () => {
    deleteImageClass.mockRejectedValue(httpError(404));
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    fireEvent.click(within(card(1)).getByRole('button', { name: /Remove image class/ }));
    fireEvent.click(within(card(1)).getByRole('button', { name: /Confirm remove/ }));
    await waitFor(() => expect(screen.queryByDisplayValue('Porosity')).not.toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('keeps the class and shows an error when remove fails', async () => {
    deleteImageClass.mockRejectedValue(httpError(500));
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    fireEvent.click(within(card(1)).getByRole('button', { name: /Remove image class/ }));
    fireEvent.click(within(card(1)).getByRole('button', { name: /Confirm remove/ }));
    expect(await screen.findByText('Failed to remove image class.')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Porosity')).toBeInTheDocument();
    expect(card(1)).not.toHaveClass('is-confirming');
  });

  test('shows a load error with a working Retry', async () => {
    fetchProjectClasses.mockRejectedValueOnce(httpError(500)).mockResolvedValueOnce(CLASSES);
    renderPanel();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Failed to load image classes.');
    expect(addButton()).toBeDisabled();
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByDisplayValue('Porosity')).toBeInTheDocument();
    expect(addButton()).toBeEnabled();
  });

  test('is read-only: inputs disabled, no Add button, no remove', async () => {
    renderPanel({ readOnly: true });
    await screen.findByDisplayValue('Porosity');
    expect(nameAt(1)).toBeDisabled();
    expect(definitionAt(1)).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Remove image class/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add Image Class' })).not.toBeInTheDocument();
    expect(screen.getByText(/read-only, so image classes cannot be changed/)).toBeInTheDocument();
  });

  test('drops a late load for a previous project after switching', async () => {
    const first = deferred();
    fetchProjectClasses.mockReturnValueOnce(first.promise).mockResolvedValueOnce([{ id: 'b1', name: 'Beta', description: null }]);
    const { rerender } = renderPanel();
    const firstSignal = fetchProjectClasses.mock.calls[0][1].signal;
    rerender(<ImageClassesConfigurationPanel projectId="p2" />);
    expect(firstSignal.aborted).toBe(true);
    expect(await screen.findByDisplayValue('Beta')).toBeInTheDocument();
    await act(async () => { first.resolve(CLASSES); });
    expect(screen.queryByDisplayValue('Porosity')).not.toBeInTheDocument();
  });

  test('ignores an add response that arrives after a project switch', async () => {
    const create = deferred();
    createImageClass.mockReturnValue(create.promise);
    fetchProjectClasses.mockResolvedValueOnce(CLASSES).mockResolvedValueOnce([]);
    const { rerender } = renderPanel();
    await screen.findByDisplayValue('Porosity');
    commitText(await openDraft(), 'Late');
    rerender(<ImageClassesConfigurationPanel projectId="p2" />);
    expect(await screen.findByText('No image classes defined yet.')).toBeInTheDocument();
    // The half-finished draft from the previous project is cleared.
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
    await act(async () => { create.resolve({ id: 'late', name: 'Late', description: null }); });
    expect(screen.queryByDisplayValue('Late')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Image class name 1' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('tolerates malformed stored classes', async () => {
    fetchProjectClasses.mockResolvedValue([null, { id: 'x', name: 5 }, { id: 'ok', name: 'Fine', description: 7 }]);
    renderPanel();
    expect(await screen.findByDisplayValue('Fine')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(definitionAt(1)).toHaveValue('');
  });
});

describe('GeneralConfigurationPanel > Image Classes section', () => {
  const baseProps = {
    project: null,
    projectId: 'p1',
    onProjectUpdated: jest.fn(),
    config: { defect_types: [], calibration: null, image_modalities: [] },
    setConfig: jest.fn(),
    readOnly: false,
    saving: false,
    addDefectType: jest.fn(),
    updateDefectType: jest.fn(),
    removeDefectType: jest.fn(),
    hasCompatibleCopySources: false,
    availableProjects: [],
    copySourceProjectId: '',
    setCopySourceProjectId: jest.fn(),
    setError: jest.fn(),
    setStatusMessage: jest.fn(),
    copyingConfiguration: false,
    copyConfiguration: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    fetchProjectClasses.mockResolvedValue(CLASSES);
    global.fetch = jest.fn(() => Promise.resolve({ ok: false, status: 404, json: async () => ({}) }));
  });

  test('renders the Image Classes card inside the General grid, after Defect Types', async () => {
    render(<GeneralConfigurationPanel {...baseProps} />);
    const grid = screen.getByTestId('configuration-sections-grid');
    const section = within(grid).getByRole('region', { name: 'Image classes' });
    const defectTypes = within(grid).getByRole('region', { name: 'Defect types' });
    // eslint-disable-next-line no-bitwise
    expect(defectTypes.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(await within(section).findByDisplayValue('Porosity')).toBeInTheDocument();
  });

  test('is always shown and no longer honours a legacy image_classes ui_sections toggle', async () => {
    render(
      <GeneralConfigurationPanel
        {...baseProps}
        config={{
          ...baseProps.config,
          ui_sections: { 'project_configuration.image_classes': false },
        }}
      />,
    );
    expect(await screen.findByRole('region', { name: 'Image classes' })).toBeInTheDocument();
    await waitFor(() => expect(fetchProjectClasses).toHaveBeenCalledWith('p1', expect.anything()));
  });

  test('passes read-only through to the section', async () => {
    render(<GeneralConfigurationPanel {...baseProps} readOnly />);
    expect(await screen.findByDisplayValue('Porosity')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Add Image Class' })).not.toBeInTheDocument();
  });
});
