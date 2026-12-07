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
const nameInput = () => screen.getByRole('textbox', { name: 'New image class name' });
const definitionInput = () => screen.getByRole('textbox', { name: 'New image class definition' });
const addButton = () => screen.getByRole('button', { name: /Add Image Class/ });

describe('ImageClassesConfigurationPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    fetchProjectClasses.mockResolvedValue(CLASSES);
  });

  test('renders as one section card with a count and the stored classes', async () => {
    renderPanel();
    const section = screen.getByRole('region', { name: 'Image classes' });
    expect(section).toHaveClass('part-detail-panel');
    expect(within(section).getByRole('heading', { name: 'Image Classes' })).toBeInTheDocument();
    expect(screen.getByText('Loading image classes…')).toBeInTheDocument();

    expect(await screen.findByDisplayValue('Porosity')).toBeInTheDocument();
    expect(screen.getByLabelText('2 image classes')).toHaveTextContent('2');
    expect(screen.getByRole('textbox', { name: 'Image class name 1' })).toHaveValue('Porosity');
    expect(screen.getByRole('textbox', { name: 'Image class definition 1' })).toHaveValue('Gas pockets');
    expect(screen.getByRole('textbox', { name: 'Image class name 2' })).toHaveValue('Crack');
    expect(screen.getByRole('textbox', { name: 'Image class definition 2' })).toHaveValue('');
    expect(fetchProjectClasses).toHaveBeenCalledWith('p1', expect.objectContaining({ signal: expect.any(Object) }));
  });

  test('shows an empty state when no classes exist', async () => {
    fetchProjectClasses.mockResolvedValue([]);
    renderPanel();
    expect(await screen.findByText('No image classes defined yet.')).toBeInTheDocument();
    expect(screen.getByLabelText('0 image classes')).toBeInTheDocument();
  });

  test('adds a class with a trimmed name and definition, then clears and refocuses the form', async () => {
    createImageClass.mockResolvedValue({ id: 'c3', name: 'Inclusion', description: 'Foreign material' });
    renderPanel();
    await screen.findByDisplayValue('Porosity');

    fireEvent.change(nameInput(), { target: { value: '  Inclusion ' } });
    fireEvent.change(definitionInput(), { target: { value: ' Foreign material  ' } });
    fireEvent.click(addButton());

    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Image class name 3' })).toHaveValue('Inclusion'));
    expect(createImageClass).toHaveBeenCalledWith('p1', { name: 'Inclusion', description: 'Foreign material' });
    expect(screen.getByRole('status')).toHaveTextContent('Added image class "Inclusion".');
    expect(screen.getByLabelText('3 image classes')).toBeInTheDocument();
    expect(nameInput()).toHaveValue('');
    expect(definitionInput()).toHaveValue('');
    expect(nameInput()).toHaveFocus();
  });

  test('sends a null definition when it is left blank', async () => {
    createImageClass.mockResolvedValue({ id: 'c3', name: 'Void', description: null });
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    fireEvent.change(nameInput(), { target: { value: 'Void' } });
    fireEvent.change(definitionInput(), { target: { value: '   ' } });
    fireEvent.submit(nameInput().closest('form'));
    await waitFor(() => expect(createImageClass).toHaveBeenCalledWith('p1', { name: 'Void', description: null }));
  });

  test('blocks blank and duplicate names on the client', async () => {
    renderPanel();
    await screen.findByDisplayValue('Porosity');

    fireEvent.click(addButton());
    expect(screen.getByText('Enter a class name.')).toBeInTheDocument();
    expect(nameInput()).toHaveAttribute('aria-invalid', 'true');

    fireEvent.change(nameInput(), { target: { value: ' POROSITY ' } });
    expect(screen.getByText('A class with this name already exists.')).toBeInTheDocument();
    fireEvent.click(addButton());
    expect(createImageClass).not.toHaveBeenCalled();
  });

  test('shows the server error when adding fails (e.g. a duplicate created elsewhere)', async () => {
    createImageClass.mockRejectedValue(httpError(409, "An image class named 'Void' already exists in this project"));
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    fireEvent.change(nameInput(), { target: { value: 'Void' } });
    fireEvent.click(addButton());
    expect(await screen.findByRole('alert')).toHaveTextContent("An image class named 'Void' already exists in this project");
    expect(nameInput()).toHaveValue('Void');
  });

  test('disables the add form while a request is in flight and ignores double submits', async () => {
    const create = deferred();
    createImageClass.mockReturnValue(create.promise);
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    fireEvent.change(nameInput(), { target: { value: 'Void' } });
    fireEvent.click(addButton());
    const busyButton = screen.getByRole('button', { name: /Adding…/ });
    expect(busyButton).toBeDisabled();
    expect(nameInput()).toBeDisabled();
    fireEvent.submit(nameInput().closest('form'));
    expect(createImageClass).toHaveBeenCalledTimes(1);
    await act(async () => { create.resolve({ id: 'c3', name: 'Void', description: null }); });
    expect(addButton()).toBeEnabled();
  });

  test('adds with Ctrl+Enter from the definition field', async () => {
    createImageClass.mockResolvedValue({ id: 'c3', name: 'Void', description: 'x' });
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    fireEvent.change(nameInput(), { target: { value: 'Void' } });
    fireEvent.change(definitionInput(), { target: { value: 'x' } });
    fireEvent.keyDown(definitionInput(), { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(createImageClass).toHaveBeenCalledTimes(1));
  });

  test('edits a class: Save appears only when dirty, Revert restores the stored values', async () => {
    updateImageClass.mockResolvedValue({ id: 'c2', name: 'Hairline crack', description: 'Thin' });
    renderPanel();
    const name = await screen.findByRole('textbox', { name: 'Image class name 2' });
    const row = screen.getByTestId('image-class-row-1');
    expect(within(row).queryByRole('button', { name: /Save/ })).not.toBeInTheDocument();

    fireEvent.change(name, { target: { value: 'Something' } });
    fireEvent.click(within(row).getByRole('button', { name: 'Revert' }));
    expect(name).toHaveValue('Crack');

    fireEvent.change(name, { target: { value: ' Hairline crack ' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Image class definition 2' }), { target: { value: 'Thin' } });
    fireEvent.click(within(row).getByRole('button', { name: 'Save image class Hairline crack' }));

    await waitFor(() => expect(updateImageClass).toHaveBeenCalledWith('c2', { name: 'Hairline crack', description: 'Thin' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Saved image class "Hairline crack".');
    expect(name).toHaveValue('Hairline crack');
    expect(within(row).queryByRole('button', { name: /Save/ })).not.toBeInTheDocument();
  });

  test('saves with Enter and reverts with Escape from the name field', async () => {
    updateImageClass.mockResolvedValue({ id: 'c1', name: 'Pores', description: 'Gas pockets' });
    renderPanel();
    const name = await screen.findByRole('textbox', { name: 'Image class name 1' });
    fireEvent.change(name, { target: { value: 'Nope' } });
    fireEvent.keyDown(name, { key: 'Escape' });
    expect(name).toHaveValue('Porosity');
    fireEvent.change(name, { target: { value: 'Pores' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    await waitFor(() => expect(updateImageClass).toHaveBeenCalledWith('c1', { name: 'Pores', description: 'Gas pockets' }));
  });

  test('blocks renaming to another class name or to blank', async () => {
    renderPanel();
    const name = await screen.findByRole('textbox', { name: 'Image class name 2' });
    const row = screen.getByTestId('image-class-row-1');
    fireEvent.change(name, { target: { value: 'porosity' } });
    expect(within(row).getByText('A class with this name already exists.')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: /Save image class/ })).toBeDisabled();
    fireEvent.change(name, { target: { value: '  ' } });
    expect(within(row).getByText('Enter a class name.')).toBeInTheDocument();
    fireEvent.keyDown(name, { key: 'Enter' });
    expect(updateImageClass).not.toHaveBeenCalled();
  });

  test('allows changing only the case of a class name', async () => {
    updateImageClass.mockResolvedValue({ id: 'c2', name: 'CRACK', description: null });
    renderPanel();
    const name = await screen.findByRole('textbox', { name: 'Image class name 2' });
    fireEvent.change(name, { target: { value: 'CRACK' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    await waitFor(() => expect(updateImageClass).toHaveBeenCalledWith('c2', { name: 'CRACK', description: null }));
  });

  test('reloads the list when saving a class that was deleted elsewhere', async () => {
    updateImageClass.mockRejectedValue(httpError(404, 'Image class not found'));
    renderPanel();
    const name = await screen.findByRole('textbox', { name: 'Image class name 2' });
    fetchProjectClasses.mockResolvedValue([CLASSES[0]]);
    fireEvent.change(name, { target: { value: 'Other' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    expect(await screen.findByRole('alert')).toHaveTextContent('Image class not found');
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Image class name 2' })).not.toBeInTheDocument());
  });

  test('removes a class only after confirmation and warns that labels are removed too', async () => {
    deleteImageClass.mockResolvedValue(null);
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    const row = screen.getByTestId('image-class-row-0');

    fireEvent.click(within(row).getByRole('button', { name: 'Remove image class Porosity' }));
    expect(within(row).getByRole('alert')).toHaveTextContent('also removes it from every image it is applied to');
    fireEvent.click(within(row).getByRole('button', { name: 'Cancel' }));
    expect(deleteImageClass).not.toHaveBeenCalled();
    expect(within(row).queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.click(within(row).getByRole('button', { name: 'Remove image class Porosity' }));
    fireEvent.click(within(row).getByRole('button', { name: 'Confirm remove image class Porosity' }));
    await waitFor(() => expect(screen.queryByDisplayValue('Porosity')).not.toBeInTheDocument());
    expect(deleteImageClass).toHaveBeenCalledWith('c1');
    expect(screen.getByRole('status')).toHaveTextContent('Removed image class "Porosity".');
    expect(screen.getByLabelText('1 image classes')).toBeInTheDocument();
  });

  test('treats a 404 on remove as already removed', async () => {
    deleteImageClass.mockRejectedValue(httpError(404));
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    const row = screen.getByTestId('image-class-row-0');
    fireEvent.click(within(row).getByRole('button', { name: /Remove image class/ }));
    fireEvent.click(within(row).getByRole('button', { name: /Confirm remove/ }));
    await waitFor(() => expect(screen.queryByDisplayValue('Porosity')).not.toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('keeps the class and shows an error when remove fails', async () => {
    deleteImageClass.mockRejectedValue(httpError(500));
    renderPanel();
    await screen.findByDisplayValue('Porosity');
    const row = screen.getByTestId('image-class-row-0');
    fireEvent.click(within(row).getByRole('button', { name: /Remove image class/ }));
    fireEvent.click(within(row).getByRole('button', { name: /Confirm remove/ }));
    expect(await screen.findByText('Failed to remove image class.')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Porosity')).toBeInTheDocument();
  });

  test('shows a load error with a working Retry', async () => {
    fetchProjectClasses.mockRejectedValueOnce(httpError(500)).mockResolvedValueOnce(CLASSES);
    renderPanel();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Failed to load image classes.');
    expect(screen.queryByRole('form', { name: 'Add image class' })).not.toBeInTheDocument();
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByDisplayValue('Porosity')).toBeInTheDocument();
  });

  test('is read-only: inputs disabled, no add form, no remove', async () => {
    renderPanel({ readOnly: true });
    await screen.findByDisplayValue('Porosity');
    expect(screen.getByRole('textbox', { name: 'Image class name 1' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: 'Image class definition 1' })).toBeDisabled();
    screen.getAllByRole('button', { name: /Remove image class/ }).forEach((button) => expect(button).toBeDisabled());
    expect(screen.queryByRole('textbox', { name: 'New image class name' })).not.toBeInTheDocument();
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
    fireEvent.change(nameInput(), { target: { value: 'Late' } });
    fireEvent.click(addButton());
    rerender(<ImageClassesConfigurationPanel projectId="p2" />);
    expect(await screen.findByText('No image classes defined yet.')).toBeInTheDocument();
    // The half-finished draft from the previous project is cleared.
    expect(nameInput()).toHaveValue('');
    await act(async () => { create.resolve({ id: 'late', name: 'Late', description: null }); });
    expect(screen.queryByDisplayValue('Late')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Image class name 1' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Added image class/)).not.toBeInTheDocument();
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
    calibrationSectionVisible: false,
    updateCalibrationInputValidity: jest.fn(),
    visibleGeneralSectionCount: 1,
    addDefectType: jest.fn(),
    updateDefectType: jest.fn(),
    removeDefectType: jest.fn(),
    currentProjectType: 'PT1',
    hasCompatibleCopySources: false,
    availableProjects: [],
    copySourceProjectId: '',
    setCopySourceProjectId: jest.fn(),
    setError: jest.fn(),
    setStatusMessage: jest.fn(),
    copyingConfiguration: false,
    copyConfiguration: jest.fn(),
  };
  const allOff = {
    'project_configuration.owner_section': false,
    'project_configuration.user_section': false,
    'project_configuration.process_settings': false,
    'project_configuration.serial_scheme': false,
    'project_configuration.project_phase_settings': false,
    'project_configuration.defect_types': false,
    'project_configuration.display_options': false,
    'project_configuration.copy_configuration': false,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    fetchProjectClasses.mockResolvedValue(CLASSES);
    global.fetch = jest.fn(() => Promise.resolve({ ok: false, status: 404, json: async () => ({}) }));
  });

  test('renders the Image Classes card inside the General grid, after Defect Types', async () => {
    render(
      <GeneralConfigurationPanel
        {...baseProps}
        projectTypeUiSections={{ ...allOff, 'project_configuration.defect_types': true }}
      />,
    );
    const grid = screen.getByTestId('configuration-sections-grid');
    const section = within(grid).getByRole('region', { name: 'Image classes' });
    const defectTypes = within(grid).getByRole('region', { name: 'Defect types' });
    // eslint-disable-next-line no-bitwise
    expect(defectTypes.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(await within(section).findByDisplayValue('Porosity')).toBeInTheDocument();
  });

  test('is hidden by project_configuration.image_classes = false', async () => {
    render(
      <GeneralConfigurationPanel
        {...baseProps}
        projectTypeUiSections={{ ...allOff, 'project_configuration.image_classes': false }}
      />,
    );
    await act(async () => {});
    expect(screen.queryByRole('region', { name: 'Image classes' })).not.toBeInTheDocument();
    expect(fetchProjectClasses).not.toHaveBeenCalled();
  });

  test('passes read-only through to the section', async () => {
    render(<GeneralConfigurationPanel {...baseProps} readOnly projectTypeUiSections={allOff} />);
    expect(await screen.findByDisplayValue('Porosity')).toBeDisabled();
    expect(screen.queryByRole('textbox', { name: 'New image class name' })).not.toBeInTheDocument();
  });
});
