import React, { useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

import DefectTypesSection from '../DefectTypesSection';
import { useConfigEntryMutations } from '../../../features/projectConfiguration/useConfigEntryMutations';

let latestConfig;

function Harness({ initial = [], saving = false }) {
  const [config, setConfig] = useState({ defect_types: initial });
  latestConfig = config;
  const mutations = useConfigEntryMutations(setConfig);
  return <DefectTypesSection config={config} saving={saving} {...mutations} />;
}

const crack = { name: 'Crack', color: '#ef4444', definition: 'Linear fracture' };
const dent = { name: 'Dent', color: '#3b82f6', definition: '' };

describe('DefectTypesSection', () => {
  beforeEach(() => {
    latestConfig = undefined;
  });

  test('empty project shows only the Add Defect Type button', () => {
    render(<Harness />);
    const section = screen.getByRole('region', { name: 'Defect types' });
    expect(within(section).getByRole('button', { name: 'Add Defect Type' })).toBeEnabled();
    expect(within(section).getByText('No defect types configured yet.')).toBeInTheDocument();
    expect(within(section).queryByRole('list')).not.toBeInTheDocument();
    expect(within(section).queryByRole('textbox')).not.toBeInTheDocument();
  });

  test('renders one compact card per type with a color accent, swatch, name and remove', () => {
    render(<Harness initial={[crack, dent]} />);
    const list = screen.getByRole('list', { name: 'Configured defect types' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByLabelText('2 defect types')).toHaveTextContent('2');

    const card = screen.getByTestId('defect-type-card-1');
    expect(card.style.getPropertyValue('--config-entry-accent')).toBe('#ef4444');
    expect(within(card).getByLabelText('Defect type color picker 1')).toHaveValue('#ef4444');
    expect(within(card).getByLabelText('Defect type name 1')).toHaveValue('Crack');
    expect(within(card).getByLabelText('Remove defect type 1')).toBeInTheDocument();
  });

  test('collapsed cards hide the definition and hex fields; a definition preview is shown', () => {
    render(<Harness initial={[crack]} />);
    expect(screen.getByLabelText('Defect type definition 1')).not.toBeVisible();
    expect(screen.getByLabelText('Defect type color 1')).not.toBeVisible();
    expect(screen.getByText('Linear fracture', { selector: '.config-entry-definition-preview' })).toBeVisible();
    expect(screen.getByLabelText('Show details for defect type 1')).toHaveAttribute('aria-expanded', 'false');
  });

  test('clicking or focusing into a card reveals the definition and hex color', () => {
    render(<Harness initial={[crack, dent]} />);
    fireEvent.click(screen.getByLabelText('Defect type name 2'));
    expect(screen.getByLabelText('Defect type definition 2')).toBeVisible();
    expect(screen.getByLabelText('Defect type color 2')).toBeVisible();
    expect(screen.getByLabelText('Defect type definition 1')).not.toBeVisible();

    fireEvent.focus(screen.getByLabelText('Defect type name 1'));
    expect(screen.getByLabelText('Defect type definition 1')).toBeVisible();
    expect(screen.getByLabelText('Defect type definition 2')).not.toBeVisible();
  });

  test('the toggle button expands and collapses a card', () => {
    render(<Harness initial={[crack]} />);
    fireEvent.click(screen.getByLabelText('Show details for defect type 1'));
    expect(screen.getByLabelText('Hide details for defect type 1')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText('Defect type definition 1')).toBeVisible();
    fireEvent.click(screen.getByLabelText('Hide details for defect type 1'));
    expect(screen.getByLabelText('Defect type definition 1')).not.toBeVisible();
  });

  test('a card collapses when focus leaves it', () => {
    render(
      <>
        <Harness initial={[crack]} />
        <button type="button">outside</button>
      </>,
    );
    const name = screen.getByLabelText('Defect type name 1');
    fireEvent.focus(name);
    expect(screen.getByLabelText('Defect type definition 1')).toBeVisible();
    fireEvent.blur(name, { relatedTarget: screen.getByText('outside') });
    expect(screen.getByLabelText('Defect type definition 1')).not.toBeVisible();
  });

  test('adding a defect type expands it, focuses its name and uses the next unused color', () => {
    render(<Harness initial={[crack]} />);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Add Defect Type' }));
    });
    const name = screen.getByLabelText('Defect type name 2');
    expect(name).toHaveFocus();
    expect(screen.getByLabelText('Defect type definition 2')).toBeVisible();
    expect(latestConfig.defect_types[1]).toEqual({ name: '', color: '#f59e0b', definition: '' });
  });

  test('the color picker and hex box edit the same color', () => {
    render(<Harness initial={[crack]} />);
    fireEvent.change(screen.getByLabelText('Defect type color picker 1'), { target: { value: '#00ff88' } });
    expect(latestConfig.defect_types[0].color).toBe('#00ff88');
    expect(screen.getByLabelText('Defect type color 1')).toHaveValue('#00ff88');
    expect(screen.getByTestId('defect-type-card-1').style.getPropertyValue('--config-entry-accent')).toBe('#00ff88');

    const hex = screen.getByLabelText('Defect type color 1');
    fireEvent.focus(hex);
    fireEvent.change(hex, { target: { value: '#123ABC' } });
    fireEvent.blur(hex);
    expect(latestConfig.defect_types[0].color).toBe('#123ABC');
    expect(screen.getByLabelText('Defect type color picker 1')).toHaveValue('#123abc');
  });

  test('an invalid hex draft is not saved and reverts on blur', () => {
    render(<Harness initial={[crack]} />);
    fireEvent.click(screen.getByLabelText('Show details for defect type 1'));
    const hex = screen.getByLabelText('Defect type color 1');
    fireEvent.change(hex, { target: { value: '#12' } });
    expect(screen.getByText('Enter a hex color like #RRGGBB.')).toBeInTheDocument();
    expect(latestConfig.defect_types[0].color).toBe('#ef4444');
    fireEvent.blur(hex);
    expect(hex).toHaveValue('#ef4444');
  });

  test('edits the name and definition, saving each when the field loses focus', () => {
    render(<Harness initial={[crack]} />);
    const name = screen.getByLabelText('Defect type name 1');
    fireEvent.focus(name);
    fireEvent.change(name, { target: { value: 'Pit' } });
    fireEvent.blur(name);
    const definition = screen.getByLabelText('Defect type definition 1');
    fireEvent.focus(definition);
    fireEvent.change(definition, { target: { value: 'Small cavity' } });
    fireEvent.blur(definition);
    expect(latestConfig.defect_types[0]).toEqual({ name: 'Pit', color: '#ef4444', definition: 'Small cavity' });
  });

  test('typing does not write to config until the field loses focus', () => {
    render(<Harness initial={[crack]} />);
    const before = latestConfig;

    const name = screen.getByLabelText('Defect type name 1');
    fireEvent.focus(name);
    fireEvent.change(name, { target: { value: 'Pi' } });
    fireEvent.change(name, { target: { value: 'Pit' } });
    expect(name).toHaveValue('Pit');
    expect(latestConfig).toBe(before);

    const hex = screen.getByLabelText('Defect type color 1');
    fireEvent.focus(hex);
    fireEvent.change(hex, { target: { value: '#00aa00' } });
    expect(latestConfig.defect_types[0].color).toBe('#ef4444');

    const definition = screen.getByLabelText('Defect type definition 1');
    fireEvent.focus(definition);
    fireEvent.change(definition, { target: { value: 'Cavity' } });
    expect(latestConfig).toBe(before);
    expect(latestConfig.defect_types[0]).toEqual(crack);
  });

  test('Enter saves the name and hex color; Enter in the definition does not', () => {
    render(<Harness initial={[crack]} />);
    const name = screen.getByLabelText('Defect type name 1');
    fireEvent.focus(name);
    fireEvent.change(name, { target: { value: 'Pit' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    expect(latestConfig.defect_types[0].name).toBe('Pit');

    const hex = screen.getByLabelText('Defect type color 1');
    fireEvent.focus(hex);
    fireEvent.change(hex, { target: { value: '#00aa00' } });
    fireEvent.keyDown(hex, { key: 'Enter' });
    expect(latestConfig.defect_types[0].color).toBe('#00aa00');

    const definition = screen.getByLabelText('Defect type definition 1');
    fireEvent.focus(definition);
    fireEvent.change(definition, { target: { value: 'Line one' } });
    fireEvent.keyDown(definition, { key: 'Enter' });
    expect(latestConfig.defect_types[0].definition).toBe('Linear fracture');
  });

  test('blurring an unchanged field does not write to config', () => {
    render(<Harness initial={[crack]} />);
    const before = latestConfig;
    ['Defect type name 1', 'Defect type color 1', 'Defect type definition 1'].forEach((label) => {
      const field = screen.getByLabelText(label);
      fireEvent.focus(field);
      fireEvent.blur(field);
    });
    expect(latestConfig).toBe(before);
  });

  test('duplicate and blank name errors appear once the name is committed', () => {
    render(<Harness initial={[crack, dent]} />);
    const name = screen.getByLabelText('Defect type name 2');
    fireEvent.focus(name);
    fireEvent.change(name, { target: { value: 'CRACK' } });
    expect(screen.queryByText('Name is already used by another defect type.')).not.toBeInTheDocument();
    fireEvent.blur(name);
    expect(screen.getAllByText('Name is already used by another defect type.')).toHaveLength(2);

    fireEvent.focus(name);
    fireEvent.change(name, { target: { value: '' } });
    fireEvent.blur(name);
    expect(screen.getByText('Enter a name.')).toBeInTheDocument();
  });

  test('a focused draft is not overwritten by outside config changes', () => {
    const { rerender } = render(
      <DefectTypesSection
        config={{ defect_types: [crack] }}
        addDefectType={() => {}}
        updateDefectType={() => {}}
        removeDefectType={() => {}}
      />,
    );
    const name = screen.getByLabelText('Defect type name 1');
    fireEvent.focus(name);
    fireEvent.change(name, { target: { value: 'Typing' } });
    rerender(
      <DefectTypesSection
        config={{ defect_types: [{ ...crack, name: 'Server' }] }}
        addDefectType={() => {}}
        updateDefectType={() => {}}
        removeDefectType={() => {}}
      />,
    );
    expect(name).toHaveValue('Typing');
    fireEvent.blur(name);
    rerender(
      <DefectTypesSection
        config={{ defect_types: [{ ...crack, name: 'Reloaded' }] }}
        addDefectType={() => {}}
        updateDefectType={() => {}}
        removeDefectType={() => {}}
      />,
    );
    expect(name).toHaveValue('Reloaded');
  });

  test('flags blank and duplicate names on the card', () => {
    render(<Harness initial={[crack, { ...dent, name: ' crack ' }, { ...dent, name: '' }]} />);
    expect(screen.getByLabelText('Defect type name 1')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Defect type name 2')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getAllByText('Name is already used by another defect type.')).toHaveLength(2);
    expect(screen.getByText('Enter a name.')).toBeInTheDocument();
  });

  test('two types may share a color without any warning', () => {
    render(<Harness initial={[crack, { ...dent, color: '#EF4444' }]} />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Defect type name 2')).toHaveAttribute('aria-invalid', 'false');
  });

  test('removing a card keeps the remaining cards and their colors in order', () => {
    render(<Harness initial={[crack, dent, { name: 'Pit', color: '#10b981', definition: '' }]} />);
    fireEvent.click(screen.getByLabelText('Remove defect type 2'));
    fireEvent.click(screen.getByLabelText('Confirm remove defect type 2'));
    expect(latestConfig.defect_types.map((entry) => entry.name)).toEqual(['Crack', 'Pit']);
    expect(screen.getByLabelText('Defect type color 2')).toHaveValue('#10b981');
    expect(screen.getByLabelText('Defect type color picker 2')).toHaveValue('#10b981');
  });

  test('a stale hex draft does not leak to the next card after removal', () => {
    render(<Harness initial={[crack, dent]} />);
    fireEvent.click(screen.getByLabelText('Show details for defect type 1'));
    fireEvent.change(screen.getByLabelText('Defect type color 1'), { target: { value: '#ab' } });
    fireEvent.click(screen.getByLabelText('Remove defect type 1'));
    fireEvent.click(screen.getByLabelText('Confirm remove defect type 1'));
    expect(screen.getByLabelText('Defect type color 1')).toHaveValue('#3b82f6');
  });

  test('tolerates malformed stored entries', () => {
    render(<Harness initial={[null, { name: 42, color: 'red' }, 'Crack']} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByLabelText('Defect type color picker 2')).toHaveValue('#000000');
    expect(screen.getByTestId('defect-type-card-2').style.getPropertyValue('--config-entry-accent')).toBe('#cbd5e1');
  });

  test('disables add and remove while saving but keeps fields editable', () => {
    render(<Harness initial={[crack]} saving />);
    expect(screen.getByRole('button', { name: 'Add Defect Type' })).toBeDisabled();
    expect(screen.getByLabelText('Remove defect type 1')).toBeDisabled();
    expect(screen.getByLabelText('Defect type name 1')).toBeEnabled();
  });

  test('remove asks for a red inline confirmation; Cancel and Escape keep the type', () => {
    render(<Harness initial={[crack, dent]} />);
    fireEvent.click(screen.getByLabelText('Remove defect type 1'));
    const card = screen.getByTestId('defect-type-card-1');
    expect(card).toHaveClass('is-confirming');
    expect(within(card).getByRole('alert')).toHaveTextContent('Remove "Crack"?');
    const confirm = within(card).getByRole('button', { name: 'Confirm remove defect type 1' });
    expect(confirm).toHaveClass('btn-danger');
    expect(screen.getByLabelText('Remove defect type 1')).toBeDisabled();

    fireEvent.click(within(card).getByRole('button', { name: 'Cancel' }));
    expect(within(card).queryByRole('alert')).not.toBeInTheDocument();
    expect(latestConfig.defect_types).toHaveLength(2);

    fireEvent.click(screen.getByLabelText('Remove defect type 1'));
    fireEvent.keyDown(within(card).getByRole('button', { name: 'Confirm remove defect type 1' }), { key: 'Escape' });
    expect(within(card).queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Remove defect type 1'));
    fireEvent.click(within(card).getByRole('button', { name: 'Confirm remove defect type 1' }));
    expect(latestConfig.defect_types.map((entry) => entry.name)).toEqual(['Dent']);
  });

  test('an empty, just-added defect type is removed without asking', () => {
    render(<Harness initial={[crack]} />);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Add Defect Type' }));
    });
    fireEvent.click(screen.getByLabelText('Remove defect type 2'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(latestConfig.defect_types).toEqual([crack]);
  });

  test('confirming a removal shifts a later open card correctly', () => {
    render(<Harness initial={[crack, dent, { name: 'Pit', color: '#10b981', definition: 'Hole' }]} />);
    fireEvent.click(screen.getByLabelText('Remove defect type 1'));
    fireEvent.click(screen.getByLabelText('Confirm remove defect type 1'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Defect type name 1')).toHaveValue('Dent');
    expect(screen.getByLabelText('Remove defect type 1')).toBeEnabled();
  });
});
