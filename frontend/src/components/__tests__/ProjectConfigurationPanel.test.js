import React, { createRef } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ProjectConfigurationPanel from '../ProjectConfigurationPanel';

// Defect type text fields save when they lose focus, like a user leaving the field.
function commitText(element, value) {
  fireEvent.focus(element);
  fireEvent.change(element, { target: { value } });
  fireEvent.blur(element);
}

jest.setTimeout(10000);

const syntheticUsers = ['basic', 'intermediate', 'advanced'];
const configurationScenarioMatrix = ['intermediate', 'advanced'];
const cloneWorkflowScenarioMatrix = ['basic'];

function makeConfig(syntheticUser) {
  const complexity = syntheticUsers.indexOf(syntheticUser) + 1;
  return {
    image_modalities: Array.from({ length: complexity }, (_, index) => ({
      id: `${syntheticUser}-modality-${index + 1}`,
      label: `Modality ${index + 1}`,
      calibration_required: index > 0,
      example_image_uploaded: true,
    })),
    part_views: Array.from({ length: complexity + 1 }, (_, index) => ({
      id: `${syntheticUser}-view-${index + 1}`,
      label: `View ${index + 1}`,
      required_modalities: [`${syntheticUser}-modality-1`],
      source: index % 2 === 0 ? 'manual' : 'auto',
    })),
    defect_types: Array.from({ length: complexity }, (_, index) => ({
      name: `Defect ${index + 1}`,
      color: '#ef4444',
      definition: `Definition ${index + 1}`,
    })),
    display_settings: {
      inspection_tile_max_columns: 8,
    },
  };
}

// Sections written by older VISTA versions. They are no longer part of the
// configuration and must neither be shown nor saved back.
const RETIRED_KEYS = [
  'process_settings',
  'phase_settings',
  'project_owner',
  'current_user',
  'ui_sections',
  'serial_number_scheme',
];
const RETIRED_DISPLAY_SETTINGS_KEYS = ['default_colormap', 'anomaly_colormap', 'grayscale_base_image'];

function makeLegacyConfig(syntheticUser = 'basic') {
  const base = makeConfig(syntheticUser);
  return {
    ...base,
    process_settings: {
      require_disposition_on_submit: true,
      require_measurement_for_critical: true,
      require_second_reviewer_for_reject: false,
      configurable_hotkeys: { accept_classification: 'a', reject_classification: 'r', toggle_shortcut_help: 'h' },
    },
    phase_settings: { manual_phase_selection_enabled: true, manual_phase: 'reporting' },
    project_owner: { name: 'Legacy Owner', email: 'owner@example.com' },
    current_user: { username: 'legacy-user', sso_authenticated: false },
    ui_sections: {
      'project_configuration.general': false,
      'project_configuration.calibration': false,
      'project_configuration.filename_convention': false,
      'project_configuration.ncr_configuration': false,
      'project_configuration.hotkeys': true,
      'project_configuration.ui_configuration': true,
      'project_configuration.defect_types': false,
      'project_configuration.image_classes': false,
      'project_configuration.display_options': false,
      'project_configuration.copy_configuration': false,
    },
    serial_number_scheme: {
      batch_sn_enabled: true,
      sub_batching_enabled: true,
      sub_batch_sn_enabled: false,
      part_sn_enabled: true,
    },
    display_settings: {
      ...base.display_settings,
      default_colormap: 'magma',
      anomaly_colormap: 'viridis',
      grayscale_base_image: true,
    },
  };
}

function expectNoRetiredKeys(savedConfig) {
  RETIRED_KEYS.forEach((key) => {
    expect(savedConfig).not.toHaveProperty(key);
  });
  RETIRED_DISPLAY_SETTINGS_KEYS.forEach((key) => {
    expect(savedConfig.display_settings || {}).not.toHaveProperty(key);
  });
}

function configurationPutCalls() {
  return global.fetch.mock.calls.filter(
    ([url, options = {}]) => url === '/api/projects/proj-1/configuration' && options.method === 'PUT',
  );
}

function mockFetch(config, mockOptions = {}) {
  global.fetch = jest.fn((url, requestOptions = {}) => {
    if (url === '/api/projects/') {
      return Promise.resolve({
        ok: true,
        json: async () => [
          { id: 'proj-1', name: 'Current Project' },
          { id: 'proj-copy', name: 'Template Project' },
          { id: 'proj-copy-2', name: 'Template Project 2' },
          { id: 'proj-other', name: 'Other Project' },
        ],
      });
    }

    if (url === '/api/projects/proj-1' && requestOptions.method === 'PUT') {
      if (mockOptions.accessGroupResponsePromise) {
        return mockOptions.accessGroupResponsePromise;
      }
      if (mockOptions.accessGroupFailureDetail) {
        return Promise.resolve({
          ok: false,
          status: 403,
          json: async () => ({ detail: mockOptions.accessGroupFailureDetail }),
        });
      }
      const requestPayload = JSON.parse(requestOptions.body);
      const updatedProject = Object.prototype.hasOwnProperty.call(mockOptions, 'accessGroupResponse')
        ? mockOptions.accessGroupResponse
        : {
            id: 'proj-1',
            name: 'Current Project',
            meta_group_id: requestPayload.meta_group_id,
            is_archived: false,
          };
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => {
          if (mockOptions.accessGroupInvalidJson) {
            throw new SyntaxError('invalid json');
          }
          return updatedProject;
        },
      });
    }

    if (url.includes('/configuration/clone') && requestOptions.method === 'POST') {
      if (mockOptions.cloneFailureDetail) {
        return Promise.resolve({
          ok: false,
          status: 400,
          json: async () => ({ detail: mockOptions.cloneFailureDetail }),
        });
      }
      if (mockOptions.cloneInvalidJson) {
        return Promise.resolve({
          ok: false,
          status: 502,
          json: async () => {
            throw new Error('invalid json');
          },
        });
      }
      if (mockOptions.delayedClone) {
        return new Promise((resolve) => {
          setTimeout(() => resolve({ ok: true, json: async () => ({ config: { ...config, defect_types: [] } }) }), 25);
        });
      }
      if (mockOptions.cloneMissingConfig) {
        return Promise.resolve({ ok: true, json: async () => ({ copied: true }) });
      }
      if (mockOptions.cloneInvalidConfigShape) {
        return Promise.resolve({ ok: true, json: async () => ({ config: {} }) });
      }
      if (mockOptions.cloneInvalidConfigEntries) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            config: {
              ...config,
              image_modalities: [null],
              part_views: [{ id: 'pv-1', label: 'View 1', required_modalities: 'not-an-array' }],
              defect_types: ['not-an-object'],
            },
          }),
        });
      }
      if (mockOptions.cloneInvalidConfigScalarFields) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            config: {
              ...config,
              image_modalities: [{ id: 123, label: 'Modality 1' }],
              part_views: [{ id: 'pv-1', label: 42, required_modalities: [9] }],
              defect_types: [{ name: null, color: '#ef4444' }],
            },
          }),
        });
      }
      if (mockOptions.cloneInvalidConfigSettingsFields) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            config: {
              ...config,
              display_settings: {
                inspection_tile_max_columns: 'eight',
              },
            },
          }),
        });
      }
      if (mockOptions.cloneLegacyConfig) {
        return Promise.resolve({ ok: true, json: async () => ({ config: mockOptions.cloneLegacyConfig }) });
      }
      if (mockOptions.cloneInvalidConfigDomainFields) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            config: {
              ...config,
              part_views: [{ id: 'pv-1', label: 'View 1', required_modalities: [config.image_modalities[0]?.id || 'm1'], source: 'api' }],
              display_settings: {
                ...config.display_settings,
                inspection_tile_max_columns: 65,
              },
            },
          }),
        });
      }
      if (mockOptions.cloneInvalidConfigRelationalFields) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            config: {
              ...config,
              image_modalities: [
                { id: 'duplicate-id', label: 'Modality 1' },
                { id: 'duplicate-id', label: 'Modality 2' },
              ],
              part_views: [
                { id: 'view-1', label: 'View 1', required_modalities: ['duplicate-id'] },
                { id: 'view-1', label: 'View 2', required_modalities: ['missing-modality'] },
              ],
            },
          }),
        });
      }
      if (mockOptions.cloneInvalidConfigSemanticFields) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            config: {
              ...config,
              image_modalities: [{ id: '   ', label: '   ' }],
              part_views: [{ id: 'view-1', label: ' ', required_modalities: ['   '] }],
              defect_types: [{ name: '   ', color: 'red' }],
            },
          }),
        });
      }
      if (mockOptions.cloneInvalidConfigDefectRelationalFields) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            config: {
              ...config,
              defect_types: [
                { name: 'Duplicate Defect', color: '#ef4444' },
                { name: 'duplicate defect', color: '#22c55e' },
              ],
            },
          }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({ config: { ...config, defect_types: [] } }) });
    }

    if (url.includes('/configuration/interface-layout/default') && requestOptions.method === 'POST') {
      return Promise.resolve({ ok: true, json: async () => ({ config }) });
    }

    if (url.includes('/configuration/interface-layout/all-projects-default') && requestOptions.method === 'POST') {
      return Promise.resolve({ ok: true, json: async () => ({ config }) });
    }

    if (url.includes('/configuration') && requestOptions.method === 'PUT') {
      if (mockOptions.putResponsePromise) {
        return mockOptions.putResponsePromise;
      }
      if (mockOptions.configurationPutFailure) {
        return Promise.resolve({
          ok: false,
          status: mockOptions.configurationPutFailure.status,
          statusText: 'Unprocessable Entity',
          headers: { get: () => 'application/json' },
          clone() { return this; },
          json: async () => mockOptions.configurationPutFailure.body,
          text: async () => JSON.stringify(mockOptions.configurationPutFailure.body),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({ config }) });
    }

    if (url.includes('/images-page')) {
      const items = mockOptions.images || [];
      return Promise.resolve({
        ok: true,
        json: async () => ({ items, total: items.length, has_more: false, next_cursor: null }),
      });
    }

    if (url.includes('/configuration')) {
      return Promise.resolve({ ok: true, json: async () => ({ config }) });
    }

    if (url.includes('/metadata-dict')) {
      return Promise.resolve({ ok: true, json: async () => ({}) });
    }

    // General > Image Classes section: none defined unless a test provides some.
    if (/\/api\/projects\/[^/]+\/classes$/.test(url) && !requestOptions.method) {
      return Promise.resolve({ ok: true, json: async () => mockOptions.imageClasses || [] });
    }

    return Promise.resolve({ ok: false, status: 404, json: async () => ({}) });
  });
}

// Project Calibration lives on its own Calibration subtab.
async function openCalibrationSubtab() {
  fireEvent.click(await screen.findByRole('tab', { name: 'Calibration' }));
}

describe('ProjectConfigurationPanel', () => {

  test('shows the Access Group read-only because projects never change access group', async () => {
    const config = makeConfig('basic');
    const project = {
      id: 'proj-1',
      name: 'Current Project',
      meta_group_id: 'source-group',
      is_archived: false,
    };
    mockFetch(config);
    render(<ProjectConfigurationPanel projectId="proj-1" project={project} />);

    const accessGroupInput = await screen.findByRole('textbox', { name: 'Access Group' });
    expect(accessGroupInput).toHaveValue('source-group');
    expect(accessGroupInput).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: 'Update Access Group' })).not.toBeInTheDocument();
    expect(screen.getByText(/fixed when the project is created/i)).toBeInTheDocument();

    fireEvent.change(accessGroupInput, { target: { value: 'other-group' } });
    const projectUpdateCalls = global.fetch.mock.calls.filter(
      ([url, options = {}]) => url === '/api/projects/proj-1' && options.method === 'PUT',
    );
    expect(projectUpdateCalls).toHaveLength(0);
  });

  test('keeps project calibration and configuration saving read-only when archived', async () => {
    jest.useFakeTimers();
    const config = {
      ...makeConfig('basic'),
      calibration: {
        pixels_per_mm: 10,
        pixels_per_inch: 254,
        unit: 'mm',
        updated_at: null,
      },
    };
    mockFetch(config);
    render(
      <ProjectConfigurationPanel
        projectId="proj-1"
        project={{
          id: 'proj-1',
          meta_group_id: 'archived-group',
          is_archived: true,
        }}
      />,
    );

    await openCalibrationSubtab();
    expect(await screen.findByLabelText('Project calibration unit')).toBeDisabled();
    expect(screen.getByLabelText('Pixels per millimeter')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Clear Calibration' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save Configuration' })).toBeDisabled();

    act(() => {
      jest.advanceTimersByTime(600);
    });
    const configurationPutCalls = global.fetch.mock.calls.filter(
      ([url, options = {}]) => (
        url === '/api/projects/proj-1/configuration' && options.method === 'PUT'
      ),
    );
    expect(configurationPutCalls).toHaveLength(0);
  });

  test('archived projects disable Defect Types and Display Settings too', async () => {
    mockFetch(makeConfig('intermediate'));
    render(
      <ProjectConfigurationPanel
        projectId="proj-1"
        project={{ id: 'proj-1', meta_group_id: 'archived-group', is_archived: true }}
      />,
    );
    const defectTypes = await screen.findByRole('region', { name: 'Defect types' });
    expect(within(defectTypes).getByLabelText('Defect type name 1')).toBeDisabled();
    expect(within(defectTypes).getByLabelText('Defect type color 1')).toBeDisabled();
    expect(within(defectTypes).getByLabelText('Defect type color picker 1')).toBeDisabled();
    expect(within(defectTypes).getByLabelText('Defect type definition 1')).toBeDisabled();
    expect(within(defectTypes).queryByRole('button', { name: 'Add Defect Type' })).not.toBeInTheDocument();
    expect(within(defectTypes).queryByRole('button', { name: /Remove defect type/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Maximum inspection images per row')).toBeDisabled();
  });

  test('the access group is shown in the grey read-only style', async () => {
    mockFetch(makeConfig('basic'));
    render(<ProjectConfigurationPanel projectId="proj-1" project={{ id: 'proj-1', meta_group_id: 'qa-team' }} />);
    const accessGroup = await screen.findByRole('textbox', { name: 'Access Group' });
    expect(accessGroup).toHaveValue('qa-team');
    expect(accessGroup).toHaveAttribute('readonly');
    expect(accessGroup).toHaveClass('config-input');
  });

  describe('maximum inspection images per row', () => {
    const putCalls = () => global.fetch.mock.calls.filter(
      ([url, options = {}]) => url === '/api/projects/proj-1/configuration' && options.method === 'PUT',
    );
    const savedColumns = () => JSON.parse(putCalls().at(-1)[1].body).config.display_settings.inspection_tile_max_columns;

    test('typing is not clamped or saved until the field loses focus', async () => {
      jest.useFakeTimers();
      mockFetch(makeConfig('basic'));
      render(<ProjectConfigurationPanel projectId="proj-1" />);
      const input = await screen.findByLabelText('Maximum inspection images per row');
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: '1' } });
      fireEvent.change(input, { target: { value: '10' } });
      fireEvent.change(input, { target: { value: '100' } });
      expect(input).toHaveValue(100);
      act(() => { jest.advanceTimersByTime(2000); });
      expect(putCalls()).toHaveLength(0);

      fireEvent.blur(input);
      // Out-of-range values are clamped when committed.
      expect(input).toHaveValue(64);
      act(() => { jest.advanceTimersByTime(500); });
      await waitFor(() => expect(putCalls()).toHaveLength(1));
      expect(savedColumns()).toBe(64);
      expect(await screen.findByText('Configuration autosaved.')).toBeInTheDocument();
    });

    test('zero becomes 1 and an empty field restores the saved value', async () => {
      mockFetch(makeConfig('basic'));
      render(<ProjectConfigurationPanel projectId="proj-1" />);
      const input = await screen.findByLabelText('Maximum inspection images per row');
      commitText(input, '');
      expect(input).toHaveValue(8);
      commitText(input, '0');
      expect(input).toHaveValue(1);
      fireEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));
      await waitFor(() => expect(putCalls().length).toBeGreaterThan(0));
      expect(savedColumns()).toBe(1);
    });

    test('Enter saves a decimal rounded to a whole number', async () => {
      mockFetch(makeConfig('basic'));
      render(<ProjectConfigurationPanel projectId="proj-1" />);
      const input = await screen.findByLabelText('Maximum inspection images per row');
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: '5.6' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(input).toHaveValue(6);
      fireEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));
      await waitFor(() => expect(putCalls().length).toBeGreaterThan(0));
      expect(savedColumns()).toBe(6);
    });
  });

  test('disables and guards Copy Configuration when the target becomes archived', async () => {
    const config = makeConfig('basic');
    mockFetch(config);
    const activeProject = {
      id: 'proj-1',
      meta_group_id: 'source-group',
      is_archived: false,
    };
    const { rerender } = render(
      <ProjectConfigurationPanel
        projectId="proj-1"
        project={activeProject}
      />,
    );

    const sourceSelect = await screen.findByLabelText('Source project');
    fireEvent.change(sourceSelect, { target: { value: 'proj-copy' } });
    expect(screen.getByRole('button', { name: 'Copy from Project' })).toBeEnabled();

    rerender(
      <ProjectConfigurationPanel
        projectId="proj-1"
        project={{ ...activeProject, is_archived: true }}
      />,
    );
    expect(sourceSelect).toBeDisabled();
    const copyButton = screen.getByRole('button', { name: 'Copy from Project' });
    expect(copyButton).toBeDisabled();
    fireEvent.click(copyButton);

    const cloneCalls = global.fetch.mock.calls.filter(
      ([url, options = {}]) => (
        url === '/api/projects/proj-1/configuration/clone' && options.method === 'POST'
      ),
    );
    expect(cloneCalls).toHaveLength(0);
  });

  test('uses instance-unique Access Group ids and heading references', async () => {
    const config = makeConfig('basic');
    mockFetch(config);
    const project = {
      id: 'proj-1',
      name: 'Current Project',
      meta_group_id: 'source-group',
      is_archived: false,
    };

    render(
      <>
        <ProjectConfigurationPanel projectId="proj-1" project={project} />
        <ProjectConfigurationPanel projectId="proj-2" project={{ ...project, id: 'proj-2' }} />
      </>,
    );

    const accessGroupHeadings = await screen.findAllByRole('heading', { name: 'Access Group' });
    const accessGroupInputs = screen.getAllByRole('textbox', { name: 'Access Group' });
    expect(accessGroupHeadings).toHaveLength(2);
    expect(accessGroupInputs).toHaveLength(2);
    expect(accessGroupHeadings[0].id).not.toBe(accessGroupHeadings[1].id);
    expect(accessGroupInputs[0].id).not.toBe(accessGroupInputs[1].id);
    accessGroupHeadings.forEach((heading) => {
      expect(heading.closest('section')).toHaveAttribute('aria-labelledby', heading.id);
    });
  });

  test('saves project calibration, converts display units, and clears the project default', async () => {
    const config = {
      ...makeConfig('basic'),
      calibration: {
        pixels_per_mm: 10,
        pixels_per_inch: 254,
        unit: 'mm',
        updated_at: '2026-07-26T18:30:00Z',
      },
    };
    mockFetch(config);
    render(<ProjectConfigurationPanel projectId="proj-1" />);

    await openCalibrationSubtab();
    expect(await screen.findByRole('heading', { name: 'Project Calibration' })).toBeInTheDocument();
    expect(screen.getByLabelText('Pixels per millimeter')).toHaveValue(10);
    expect(screen.getByText('CALIBRATED')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Project calibration unit'), {
      target: { value: 'inches' },
    });
    expect(screen.getByLabelText('Pixels per inch')).toHaveValue(254);
    fireEvent.change(screen.getByLabelText('Pixels per inch'), {
      target: { value: '508' },
    });
    fireEvent.blur(screen.getByLabelText('Pixels per inch'));
    fireEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));

    await waitFor(() => {
      const putCalls = global.fetch.mock.calls.filter(
        ([url, options = {}]) => url === '/api/projects/proj-1/configuration' && options.method === 'PUT',
      );
      expect(putCalls.length).toBeGreaterThan(0);
      const savedConfig = JSON.parse(putCalls.at(-1)[1].body).config;
      expect(savedConfig.calibration).toEqual(expect.objectContaining({
        pixels_per_mm: 20,
        pixels_per_inch: 508,
        unit: 'inches',
        updated_at: expect.any(String),
      }));
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Clear Calibration' })).toBeEnabled();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Clear Calibration' }));
    // The chosen unit is kept for the next scale typed in.
    expect(screen.getByLabelText('Project calibration unit')).toHaveValue('inches');
    expect(screen.getByLabelText('Pixels per inch')).toHaveValue(null);
    expect(screen.getByText('NOT SET')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));

    await waitFor(() => {
      const putCalls = global.fetch.mock.calls.filter(
        ([url, options = {}]) => url === '/api/projects/proj-1/configuration' && options.method === 'PUT',
      );
      expect(putCalls.length).toBeGreaterThan(1);
      const savedConfig = JSON.parse(putCalls.at(-1)[1].body).config;
      expect(savedConfig.calibration).toBeNull();
    });
  });

  test('shows Project Calibration on its own Calibration subtab, not on General', async () => {
    mockFetch(makeConfig('basic'));
    render(<ProjectConfigurationPanel projectId="proj-1" />);

    const tabs = (await screen.findAllByRole('tab')).map((tab) => tab.textContent);
    expect(tabs.slice(0, 2)).toEqual(['General', 'Calibration']);
    expect(screen.queryByRole('heading', { name: 'Project Calibration' })).not.toBeInTheDocument();

    await openCalibrationSubtab();
    const panel = screen.getByRole('tabpanel', { name: 'Calibration configuration' });
    expect(within(panel).getByRole('heading', { name: 'Project Calibration' })).toBeInTheDocument();
    expect(within(panel).getByRole('heading', { name: 'Advanced Calibration' })).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Add Calibration' })).toBeInTheDocument();
    expect(within(panel).getByLabelText('Calibration summary')).toHaveTextContent('Global calibration settingNot set');
  });

  test('keeps projects uncalibrated until a positive calibration setting is entered', async () => {
    const config = makeConfig('basic');
    mockFetch(config);
    render(<ProjectConfigurationPanel projectId="proj-1" />);

    await openCalibrationSubtab();
    expect(await screen.findByLabelText('Pixels per millimeter')).toHaveValue(null);
    expect(screen.getByRole('button', { name: 'Clear Calibration' })).toBeDisabled();
    expect(screen.getByText(/without a calibration show measurements in pixels/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Pixels per millimeter'), {
      target: { value: '-2' },
    });
    expect(screen.getByRole('alert')).toHaveTextContent('positive finite number');
    expect(screen.getByRole('button', { name: 'Save Configuration' })).toBeDisabled();
  });

  test('saves an empty simple calibration so only advanced calibrations are used', async () => {
    const advancedRule = {
      id: 'acoustic-rule',
      metadata_key: 'modality',
      metadata_value: 'acoustic',
      pixels_per_mm: 500,
      pixels_per_inch: 12700,
      unit: 'mm',
    };
    mockFetch({
      ...makeConfig('basic'),
      calibration: { pixels_per_mm: 10, pixels_per_inch: 254, unit: 'mm', rules: [advancedRule] },
    }, { images: [{ id: 'img-1', filename: 'a.png', metadata: { modality: 'acoustic' } }] });
    render(<ProjectConfigurationPanel projectId="proj-1" />);
    await openCalibrationSubtab();
    fireEvent.change(await screen.findByLabelText('Pixels per millimeter'), { target: { value: '' } });
    fireEvent.blur(screen.getByLabelText('Pixels per millimeter'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('ADVANCED ONLY')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save Configuration' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));
    await waitFor(() => {
      const putCalls = global.fetch.mock.calls.filter(
        ([url, options = {}]) => url === '/api/projects/proj-1/configuration' && options.method === 'PUT',
      );
      expect(putCalls.length).toBeGreaterThan(0);
      expect(JSON.parse(putCalls.at(-1)[1].body).config.calibration).toEqual({ rules: [advancedRule] });
    });
  });

  test('accepts a null calibration timestamp and rejects contradictory persisted scales', async () => {
    const config = {
      ...makeConfig('basic'),
      calibration: {
        pixels_per_mm: 10,
        pixels_per_inch: 254,
        unit: 'mm',
        updated_at: null,
      },
    };
    mockFetch(config);
    const { unmount } = render(<ProjectConfigurationPanel projectId="proj-1" />);

    await openCalibrationSubtab();
    expect(await screen.findByLabelText('Pixels per millimeter')).toHaveValue(10);
    expect(screen.getByText('CALIBRATED')).toBeInTheDocument();

    const contradictoryConfig = {
      ...config,
      calibration: {
        ...config.calibration,
        pixels_per_inch: 255,
      },
    };
    unmount();
    mockFetch(contradictoryConfig);
    render(<ProjectConfigurationPanel projectId="proj-1" />);
    await openCalibrationSubtab();
    expect(await screen.findByText('NOT SET')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));
    expect(await screen.findByText(/positive finite pixel scales and a valid unit/i))
      .toBeInTheDocument();
    const configurationPutCalls = global.fetch.mock.calls.filter(
      ([url, options = {}]) => (
        url === '/api/projects/proj-1/configuration' && options.method === 'PUT'
      ),
    );
    expect(configurationPutCalls).toHaveLength(0);
  });

  test.each([
    ['millimeter overflow', 'Pixels per millimeter', '1e308'],
    ['inch underflow', 'Pixels per inch', '1e-323'],
  ])('keeps %s drafts invalid without publishing derived scales', async (_label, inputLabel, value) => {
    const config = makeConfig('basic');
    mockFetch(config);
    render(<ProjectConfigurationPanel projectId="proj-1" />);

    await openCalibrationSubtab();
    if (inputLabel === 'Pixels per inch') {
      fireEvent.change(await screen.findByLabelText('Project calibration unit'), {
        target: { value: 'inches' },
      });
    }
    const input = await screen.findByLabelText(inputLabel);
    fireEvent.change(input, { target: { value } });

    expect(input).toHaveValue(Number(value));
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('positive finite number');
    expect(screen.getByRole('button', { name: 'Save Configuration' })).toBeDisabled();

    const configurationPutCalls = global.fetch.mock.calls.filter(
      ([url, options = {}]) => (
        url === '/api/projects/proj-1/configuration' && options.method === 'PUT'
      ),
    );
    expect(configurationPutCalls).toHaveLength(0);
  });

  test('treats an emptied scale as no simple calibration and never blocks leaving', async () => {
    const config = {
      ...makeConfig('basic'),
      calibration: {
        pixels_per_mm: 10,
        pixels_per_inch: 254,
        unit: 'mm',
        updated_at: null,
      },
    };
    const panelRef = createRef();
    mockFetch(config);
    render(<ProjectConfigurationPanel ref={panelRef} projectId="proj-1" />);

    await openCalibrationSubtab();
    const input = await screen.findByLabelText('Pixels per millimeter');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);

    expect(input).toHaveAttribute('aria-invalid', 'false');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('NOT SET')).toBeInTheDocument();

    let flushResult;
    await act(async () => {
      flushResult = await panelRef.current.flushPendingAutosave();
    });
    expect(flushResult).toBe(true);
    const putCalls = global.fetch.mock.calls.filter(
      ([url, options = {}]) => url === '/api/projects/proj-1/configuration' && options.method === 'PUT',
    );
    expect(JSON.parse(putCalls.at(-1)[1].body).config.calibration).toBeNull();
    expect(screen.queryByText(/before saving or leaving Configuration/i)).not.toBeInTheDocument();
  });

  test('does not autosave the scale while the user is still typing in it', async () => {
    mockFetch(makeConfig('basic'));
    render(<ProjectConfigurationPanel projectId="proj-1" />);
    await openCalibrationSubtab();
    const input = await screen.findByLabelText('Pixels per millimeter');
    const putCalls = () => global.fetch.mock.calls.filter(
      ([url, options = {}]) => url === '/api/projects/proj-1/configuration' && options.method === 'PUT',
    );
    act(() => input.focus());
    fireEvent.change(input, { target: { value: '1' } });
    fireEvent.change(input, { target: { value: '12' } });
    // Wait past the autosave delay while the field keeps focus.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 800)); });
    expect(putCalls()).toHaveLength(0);
    expect(input).toHaveFocus();
    expect(input).toBeEnabled();
    expect(input).toHaveValue(12);

    fireEvent.blur(input);
    await waitFor(() => expect(putCalls()).toHaveLength(1));
    expect(JSON.parse(putCalls()[0][1].body).config.calibration).toEqual(expect.objectContaining({
      pixels_per_mm: 12,
      unit: 'mm',
    }));
  });

  test('does not autosave the data sensitivity text while the user is still typing in it', async () => {
    mockFetch(makeConfig('basic'));
    render(<ProjectConfigurationPanel projectId="proj-1" />);
    const input = await screen.findByLabelText('Sensitivity marking text');
    act(() => input.focus());
    fireEvent.change(input, { target: { value: 'CUI' } });
    fireEvent.change(input, { target: { value: 'CUI // SENSITIVE' } });
    // Wait past the autosave delay while the field keeps focus.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 800)); });
    expect(configurationPutCalls()).toHaveLength(0);
    expect(input).toHaveFocus();
    expect(input).toBeEnabled();
    expect(input).toHaveValue('CUI // SENSITIVE');

    fireEvent.blur(input);
    await waitFor(() => expect(configurationPutCalls()).toHaveLength(1));
    expect(input).toBeEnabled();
    expect(JSON.parse(configurationPutCalls()[0][1].body).config.data_sensitivity).toEqual(
      expect.objectContaining({ text: 'CUI // SENSITIVE' }),
    );
  });

  test('still blocks leaving while the scale holds an invalid number', async () => {
    const panelRef = createRef();
    mockFetch(makeConfig('basic'));
    render(<ProjectConfigurationPanel ref={panelRef} projectId="proj-1" />);
    await openCalibrationSubtab();
    const input = await screen.findByLabelText('Pixels per millimeter');
    fireEvent.change(input, { target: { value: '0' } });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(panelRef.current.hasPendingAutosave()).toBe(true);
    let flushResult;
    await act(async () => {
      flushResult = await panelRef.current.flushPendingAutosave();
    });
    expect(flushResult).toBe(false);
    expect(await screen.findByText(/before saving or leaving Configuration/i)).toBeInTheDocument();
  });

  test('uses a non-sticky desktop action bar on the calibration subtab', async () => {
    const config = makeConfig('basic');
    mockFetch(config);
    const { container } = render(<ProjectConfigurationPanel projectId="proj-1" />);

    await openCalibrationSubtab();
    await screen.findByRole('heading', { name: 'Project Calibration' });
    expect(container.querySelector('.configuration-action-bar'))
      .toHaveClass('configuration-action-bar--calibration-safe');
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  test('loads copy source projects from the canonical trailing-slash endpoint', async () => {
    const config = makeConfig('basic');
    mockFetch(config);

    render(<ProjectConfigurationPanel projectId="proj-1" />);

    await waitFor(() => expect(screen.getByRole('tablist', { name: 'Configuration sections' })).toBeInTheDocument());
    expect(global.fetch.mock.calls.map(([url]) => url)).toContain('/api/projects/');
    expect(global.fetch.mock.calls.map(([url]) => url)).not.toContain('/api/projects');
  });



  test('hides Filename Convention configuration', async () => {
    const config = makeConfig('basic');
    mockFetch(config);
    render(<ProjectConfigurationPanel projectId="proj-1" />);

    await waitFor(() => expect(screen.getByRole('tab', { name: 'General' })).toBeInTheDocument());
    expect(screen.queryByRole('tab', { name: 'Filename Convention' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tabpanel', { name: 'Filename Convention configuration' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Filename Convention' })).not.toBeInTheDocument();
    expect(screen.queryByText(/filename hierarchy/i)).not.toBeInTheDocument();
  });

  test('ignores a legacy ui_sections toggle for the removed Filename Convention subtab', async () => {
    const config = {
      ...makeConfig('basic'),
      ui_sections: {
        'project_configuration.filename_convention': true,
        'project_configuration.view_options': true,
      },
    };
    mockFetch(config);
    render(<ProjectConfigurationPanel projectId="proj-1" />);

    const tablist = await screen.findByRole('tablist', { name: 'Configuration sections' });
    expect(within(tablist).queryByRole('tab', { name: 'Filename Convention' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add Side' })).not.toBeInTheDocument();
  });

  test('autosaves configuration changes after users edit fields', async () => {
    jest.useFakeTimers();
    const config = makeConfig('basic');
    mockFetch(config);
    render(<ProjectConfigurationPanel projectId="proj-1" />);

    await waitFor(() => expect(screen.getByLabelText('Defect type definition 1')).toBeInTheDocument());

    commitText(screen.getByLabelText('Defect type definition 1'), 'Autosaved thermal');
    expect(screen.getByText('Unsaved changes will autosave shortly.')).toBeInTheDocument();

    act(() => {
      jest.advanceTimersByTime(500);
    });

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/projects/proj-1/configuration',
        expect.objectContaining({
          method: 'PUT',
          body: expect.stringContaining('Autosaved thermal'),
        }),
      );
    });
    expect(await screen.findByText('Configuration autosaved.')).toBeInTheDocument();
  });

  test('does not autosave defect type edits until the field loses focus', async () => {
    jest.useFakeTimers();
    const config = makeConfig('basic');
    mockFetch(config);
    render(<ProjectConfigurationPanel projectId="proj-1" />);

    await waitFor(() => expect(screen.getByLabelText('Defect type name 1')).toBeInTheDocument());
    const name = screen.getByLabelText('Defect type name 1');
    fireEvent.focus(name);
    fireEvent.change(name, { target: { value: 'Still typing' } });
    act(() => {
      jest.advanceTimersByTime(2000);
    });
    expect(screen.queryByText('Unsaved changes will autosave shortly.')).not.toBeInTheDocument();
    expect(configurationPutCalls()).toHaveLength(0);

    fireEvent.blur(name);
    expect(screen.getByText('Unsaved changes will autosave shortly.')).toBeInTheDocument();
    act(() => {
      jest.advanceTimersByTime(500);
    });
    await waitFor(() => expect(configurationPutCalls()).toHaveLength(1));
    expect(JSON.parse(configurationPutCalls()[0][1].body).config.defect_types[0].name).toBe('Still typing');
    expect(await screen.findByText('Configuration autosaved.')).toBeInTheDocument();
  });

  test('flushes pending autosave immediately for callers that must wait before leaving the tab', async () => {
    jest.useFakeTimers();
    const config = makeConfig('basic');
    mockFetch(config);
    const autosaveRef = React.createRef();
    render(<ProjectConfigurationPanel projectId="proj-1" ref={autosaveRef} />);

    await waitFor(() => expect(screen.getByLabelText('Defect type definition 1')).toBeInTheDocument());

    commitText(screen.getByLabelText('Defect type definition 1'), 'Flush before tab navigation');
    expect(autosaveRef.current.hasPendingAutosave()).toBe(true);

    let saved = false;
    await act(async () => {
      saved = await autosaveRef.current.flushPendingAutosave('Configuration autosaved.');
    });

    expect(saved).toBe(true);
    expect(autosaveRef.current.hasPendingAutosave()).toBe(false);
    expect(global.fetch).toHaveBeenCalledWith(
      '/api/projects/proj-1/configuration',
      expect.objectContaining({
        method: 'PUT',
        body: expect.stringContaining('Flush before tab navigation'),
      }),
    );
  });

  test('persists edits for every configuration field exposed by the configuration tab', async () => {
    const config = makeConfig('basic');
    mockFetch(config);
    render(<ProjectConfigurationPanel projectId="proj-1" />);

    await waitFor(() => expect(screen.getByTestId('configuration-sections-grid')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByLabelText('Defect type name 1')).toBeInTheDocument());

    commitText(screen.getByLabelText('Defect type name 1'), 'Crack');
    commitText(screen.getByLabelText('Defect type color 1'), '#123abc');
    commitText(screen.getByLabelText('Defect type definition 1'), 'Linear fracture');

    commitText(screen.getByLabelText('Maximum inspection images per row'), '12');

    fireEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/projects/proj-1/configuration',
        expect.objectContaining({ method: 'PUT' }),
      );
    });

    const putCall = global.fetch.mock.calls.find(
      ([url, options = {}]) => url === '/api/projects/proj-1/configuration' && options.method === 'PUT',
    );
    const savedConfig = JSON.parse(putCall[1].body).config;

    expect(savedConfig.display_settings).toEqual({ inspection_tile_max_columns: 12 });
    expectNoRetiredKeys(savedConfig);
    // Modalities and sides have no editor for Image projects; they are saved unchanged.
    expect(savedConfig.image_modalities).toEqual(config.image_modalities);
    expect(savedConfig.part_views).toEqual(config.part_views);
    expect(savedConfig.defect_types[0]).toEqual({
      name: 'Crack',
      color: '#123abc',
      definition: 'Linear fracture',
    });
  });

  test('adds backend service diagnostics when project configuration fetch fails', async () => {
    let configRequestCount = 0;
    global.fetch = jest.fn((url) => {
      if (url === '/api/projects/proj-1/configuration') {
        configRequestCount += 1;
        if (configRequestCount === 1) {
          return Promise.reject(new TypeError('Failed to fetch'));
        }
        return Promise.resolve({
          ok: false,
          status: 503,
          statusText: 'Service Unavailable',
          json: async () => ({ detail: 'database unavailable' }),
        });
      }
      if (url === '/api/projects/') {
        return Promise.resolve({
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => [],
        });
      }
      if (url === '/api/health') {
        return Promise.resolve({
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => ({ status: 'healthy' }),
        });
      }
      return Promise.resolve({ ok: false, status: 404, statusText: 'Not Found', json: async () => ({}) });
    });

    render(<ProjectConfigurationPanel projectId="proj-1" />);

    expect(await screen.findByText(/Failed to fetch/)).toBeInTheDocument();
    expect(screen.getByText(/Backend service diagnostics/)).toBeInTheDocument();
    expect(screen.getByText(/API health: responded at \/api\/health \(200 OK/)).toBeInTheDocument();
    expect(screen.getByText(/Projects list \(Postgres\): responded at \/api\/projects\/ \(200 OK/)).toBeInTheDocument();
    expect(screen.getByText(/Project configuration \(Postgres\): error at \/api\/projects\/proj-1\/configuration \(503 Service Unavailable/)).toBeInTheDocument();
  });

  describe('default defect types', () => {
    test('shows no defect types and only the Add button when configuration has no defect type list', async () => {
      const config = makeConfig('basic');
      delete config.defect_types;
      mockFetch(config);

      render(<ProjectConfigurationPanel projectId="proj-1" />);

      const section = await screen.findByRole('region', { name: 'Defect types' });
      expect(within(section).getByText('No defect types configured yet.')).toBeInTheDocument();
      expect(within(section).getByRole('button', { name: 'Add Defect Type' })).toBeEnabled();
      expect(within(section).queryByLabelText('Defect type name 1')).not.toBeInTheDocument();
      expect(screen.queryByDisplayValue('DefectType1')).not.toBeInTheDocument();
    });

    test('preserves an explicitly empty defect type list', async () => {
      const config = { ...makeConfig('basic'), defect_types: [] };
      mockFetch(config);

      render(<ProjectConfigurationPanel projectId="proj-1" />);

      await waitFor(() => {
        expect(screen.getByText('No defect types configured yet.')).toBeInTheDocument();
      });
      expect(screen.queryByDisplayValue('DefectType1')).not.toBeInTheDocument();
    });

    test('gives each added defect type the next unused palette color and allows shared colors', async () => {
      const config = { ...makeConfig('basic'), defect_types: [] };
      mockFetch(config);

      render(<ProjectConfigurationPanel projectId="proj-1" />);

      const addButton = await screen.findByRole('button', { name: 'Add Defect Type' });
      fireEvent.click(addButton);
      commitText(screen.getByLabelText('Defect type name 1'), 'Crack');
      fireEvent.click(addButton);
      commitText(screen.getByLabelText('Defect type name 2'), 'Dent');

      expect(screen.getByLabelText('Defect type color 1')).toHaveValue('#ef4444');
      expect(screen.getByLabelText('Defect type color 2')).toHaveValue('#f59e0b');
      expect(screen.getByLabelText('Defect type color picker 2')).toHaveValue('#f59e0b');

      // Two defect types may share a color.
      fireEvent.change(screen.getByLabelText('Defect type color picker 2'), { target: { value: '#ef4444' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));

      await waitFor(() => expect(configurationPutCalls().length).toBeGreaterThan(0));
      const savedConfig = JSON.parse(configurationPutCalls().at(-1)[1].body).config;
      expect(savedConfig.defect_types).toEqual([
        { name: 'Crack', color: '#ef4444', definition: '' },
        { name: 'Dent', color: '#ef4444', definition: '' },
      ]);
    });
  });

  configurationScenarioMatrix.forEach((syntheticUser) => {
    test(`loads and saves configuration for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        mockFetch(config);

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByRole('tablist', { name: 'Configuration sections' })).toBeInTheDocument());

        // The summary cards (including a "Modalities" heading) were removed.
        expect(screen.queryByRole('heading', { name: 'Modalities' })).not.toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Defect Types' })).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Serial Number Scheme' })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));

        await waitFor(() => {
          expect(global.fetch).toHaveBeenCalledWith(
            '/api/projects/proj-1/configuration',
            expect.objectContaining({ method: 'PUT' }),
          );
        });
        const savedConfig = JSON.parse(configurationPutCalls().at(-1)[1].body).config;
        expect(savedConfig.defect_types).toEqual(config.defect_types);
        expect(savedConfig.image_modalities).toEqual(config.image_modalities);
        expect(savedConfig.part_views).toEqual(config.part_views);
        expectNoRetiredKeys(savedConfig);
      });

      test(`supports defect type add/edit/remove for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        mockFetch(config);

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByLabelText('Defect type name 1')).toBeInTheDocument());

        fireEvent.click(screen.getByRole('button', { name: 'Add Defect Type' }));
        commitText(screen.getByLabelText(`Defect type name ${config.defect_types.length + 1}`), `Escalated ${syntheticUser}`);
        commitText(screen.getByLabelText(`Defect type color ${config.defect_types.length + 1}`), '#22c55e');
        commitText(screen.getByLabelText(`Defect type definition ${config.defect_types.length + 1}`), 'Added during synthetic edit workflow');

        fireEvent.click(screen.getByLabelText('Remove defect type 1'));
        fireEvent.click(screen.getByLabelText('Confirm remove defect type 1'));
        fireEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));

        await waitFor(() => {
          expect(global.fetch).toHaveBeenCalledWith(
            '/api/projects/proj-1/configuration',
            expect.objectContaining({
              method: 'PUT',
              body: expect.stringContaining(`Escalated ${syntheticUser}`),
            }),
          );
        });
      });

      
      test(`blocks save and shows validation errors for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        config.part_views[0].required_modalities = ['nonexistent_modality'];
        // The color field never writes an invalid color, but a stored one is still rejected.
        config.defect_types[0].color = 'red';
        mockFetch(config);

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByLabelText('Defect type color 1')).toBeInTheDocument());
        commitText(screen.getByLabelText('Defect type name 1'), 'Renamed');
        const putCallsBefore = global.fetch.mock.calls.filter(
          ([url, options = {}]) => url === '/api/projects/proj-1/configuration' && options.method === 'PUT',
        ).length;

        fireEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));

        await waitFor(() => {
          expect(screen.getByText(/Defect type colors must be valid/)).toBeInTheDocument();
          expect(screen.getByText(/Stored side modality requirements must reference configured modalities/)).toBeInTheDocument();
        });

        expect(screen.queryByText(/Hotkeys must be/)).not.toBeInTheDocument();
        const putCallsAfter = global.fetch.mock.calls.filter(
          ([url, options = {}]) => url === '/api/projects/proj-1/configuration' && options.method === 'PUT',
        ).length;
        expect(putCallsAfter).toBe(putCallsBefore);
      });


      test(`blocks save on duplicate defect names for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        mockFetch(config);

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByLabelText('Defect type name 1')).toBeInTheDocument());

        fireEvent.click(screen.getByRole('button', { name: 'Add Defect Type' }));
        commitText(screen.getByLabelText(`Defect type name ${config.defect_types.length + 1}`), 'Defect 1');
        commitText(screen.getByLabelText(`Defect type color ${config.defect_types.length + 1}`), '#22c55e');

        const putCallsBefore = global.fetch.mock.calls.filter(
          ([url, options = {}]) => url === '/api/projects/proj-1/configuration' && options.method === 'PUT',
        ).length;

        fireEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));

        await waitFor(() => {
          expect(screen.getByText(/Defect type names must be unique/)).toBeInTheDocument();
        });

        const putCallsAfter = global.fetch.mock.calls.filter(
          ([url, options = {}]) => url === '/api/projects/proj-1/configuration' && options.method === 'PUT',
        ).length;
        expect(putCallsAfter).toBe(putCallsBefore);
      });

  });

  cloneWorkflowScenarioMatrix.forEach((syntheticUser) => {
    test(`copies configuration via clone endpoint for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        mockFetch(config);

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByLabelText('Source project')).toBeInTheDocument());

        fireEvent.change(screen.getByLabelText('Source project'), { target: { value: 'proj-copy' } });
        fireEvent.click(screen.getByRole('button', { name: 'Copy from Project' }));

        await waitFor(() => {
          expect(global.fetch).toHaveBeenCalledWith(
            '/api/projects/proj-1/configuration/clone',
            expect.objectContaining({
              method: 'POST',
              body: JSON.stringify({ source_project_id: 'proj-copy' }),
            }),
          );
          expect(screen.getByText('Configuration copied from Template Project.')).toBeInTheDocument();
        });
      });

      test(`resets clone source selection after successful copy for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        mockFetch(config);

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByLabelText('Source project')).toBeInTheDocument());

        fireEvent.change(screen.getByLabelText('Source project'), { target: { value: 'proj-copy' } });
        fireEvent.click(screen.getByRole('button', { name: 'Copy from Project' }));

        await waitFor(() => {
          expect(screen.getByText('Configuration copied from Template Project.')).toBeInTheDocument();
        });

        expect(screen.getByLabelText('Source project')).toHaveValue('');
        expect(screen.getByRole('button', { name: 'Copy from Project' })).toBeDisabled();
      });


      test(`surfaces clone API detail errors for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        const cloneFailureDetail = 'Source project configuration could not be copied';
        mockFetch(config, { cloneFailureDetail });

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByLabelText('Source project')).toBeInTheDocument());

        fireEvent.change(screen.getByLabelText('Source project'), { target: { value: 'proj-copy' } });
        fireEvent.click(screen.getByRole('button', { name: 'Copy from Project' }));

        await waitFor(() => {
          expect(screen.getByText(cloneFailureDetail)).toBeInTheDocument();
        });
        expect(screen.queryByText('Configuration copied from Template Project.')).not.toBeInTheDocument();
      });

      test(`falls back to status error when clone API response is non-JSON for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        mockFetch(config, { cloneInvalidJson: true });

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByLabelText('Source project')).toBeInTheDocument());

        fireEvent.change(screen.getByLabelText('Source project'), { target: { value: 'proj-copy' } });
        fireEvent.click(screen.getByRole('button', { name: 'Copy from Project' }));

        await waitFor(() => {
          expect(screen.getByText('Failed to copy project configuration (502)')).toBeInTheDocument();
        });
      });

      test(`rejects clone success payloads that omit config for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        mockFetch(config, { cloneMissingConfig: true });

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByLabelText('Source project')).toBeInTheDocument());

        fireEvent.change(screen.getByLabelText('Source project'), { target: { value: 'proj-copy' } });
        fireEvent.click(screen.getByRole('button', { name: 'Copy from Project' }));

        await waitFor(() => {
          expect(screen.getByText('Failed to copy project configuration (missing config payload)')).toBeInTheDocument();
        });
        expect(screen.queryByText('Configuration copied from Template Project.')).not.toBeInTheDocument();
      });

      test(`rejects clone success payloads with invalid config shape for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        mockFetch(config, { cloneInvalidConfigShape: true });

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByLabelText('Source project')).toBeInTheDocument());

        fireEvent.change(screen.getByLabelText('Source project'), { target: { value: 'proj-copy' } });
        fireEvent.click(screen.getByRole('button', { name: 'Copy from Project' }));

        await waitFor(() => {
          expect(screen.getByText('Failed to copy project configuration (invalid config payload shape)')).toBeInTheDocument();
        });
        expect(screen.queryByText('Configuration copied from Template Project.')).not.toBeInTheDocument();
      });

      test(`rejects clone success payloads with invalid config entries for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        mockFetch(config, { cloneInvalidConfigEntries: true });

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByLabelText('Source project')).toBeInTheDocument());

        fireEvent.change(screen.getByLabelText('Source project'), { target: { value: 'proj-copy' } });
        fireEvent.click(screen.getByRole('button', { name: 'Copy from Project' }));

        await waitFor(() => {
          expect(screen.getByText('Failed to copy project configuration (invalid config payload entries)')).toBeInTheDocument();
        });
        expect(screen.queryByText('Configuration copied from Template Project.')).not.toBeInTheDocument();
      });

      test(`rejects clone success payloads with invalid config scalar fields for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        mockFetch(config, { cloneInvalidConfigScalarFields: true });

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByLabelText('Source project')).toBeInTheDocument());

        fireEvent.change(screen.getByLabelText('Source project'), { target: { value: 'proj-copy' } });
        fireEvent.click(screen.getByRole('button', { name: 'Copy from Project' }));

        await waitFor(() => {
          expect(screen.getByText('Failed to copy project configuration (invalid config scalar fields)')).toBeInTheDocument();
        });
        expect(screen.queryByText('Configuration copied from Template Project.')).not.toBeInTheDocument();
      });

      test(`rejects clone success payloads with invalid config settings fields for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        mockFetch(config, { cloneInvalidConfigSettingsFields: true });

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByLabelText('Source project')).toBeInTheDocument());

        fireEvent.change(screen.getByLabelText('Source project'), { target: { value: 'proj-copy' } });
        fireEvent.click(screen.getByRole('button', { name: 'Copy from Project' }));

        await waitFor(() => {
          expect(screen.getByText('Failed to copy project configuration (invalid config settings fields)')).toBeInTheDocument();
        });
        expect(screen.queryByText('Configuration copied from Template Project.')).not.toBeInTheDocument();
      });

      test(`rejects clone success payloads with invalid config domain fields for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        mockFetch(config, { cloneInvalidConfigDomainFields: true });

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByLabelText('Source project')).toBeInTheDocument());

        fireEvent.change(screen.getByLabelText('Source project'), { target: { value: 'proj-copy' } });
        fireEvent.click(screen.getByRole('button', { name: 'Copy from Project' }));

        await waitFor(() => {
          expect(screen.getByText('Failed to copy project configuration (invalid config domain fields)')).toBeInTheDocument();
        });
        expect(screen.queryByText('Configuration copied from Template Project.')).not.toBeInTheDocument();
      });

      test(`rejects clone success payloads with invalid config relational fields for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        mockFetch(config, { cloneInvalidConfigRelationalFields: true });

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByLabelText('Source project')).toBeInTheDocument());

        fireEvent.change(screen.getByLabelText('Source project'), { target: { value: 'proj-copy' } });
        fireEvent.click(screen.getByRole('button', { name: 'Copy from Project' }));

        await waitFor(() => {
          expect(screen.getByText('Failed to copy project configuration (invalid config relational fields)')).toBeInTheDocument();
        });
        expect(screen.queryByText('Configuration copied from Template Project.')).not.toBeInTheDocument();
      });

      test(`rejects clone success payloads with invalid config semantic fields for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        mockFetch(config, { cloneInvalidConfigSemanticFields: true });

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByLabelText('Source project')).toBeInTheDocument());

        fireEvent.change(screen.getByLabelText('Source project'), { target: { value: 'proj-copy' } });
        fireEvent.click(screen.getByRole('button', { name: 'Copy from Project' }));

        await waitFor(() => {
          expect(screen.getByText('Failed to copy project configuration (invalid config semantic fields)')).toBeInTheDocument();
        });
        expect(screen.queryByText('Configuration copied from Template Project.')).not.toBeInTheDocument();
      });

      test(`accepts clone payloads without retired sections for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        const sourceConfig = {
          ...makeConfig(syntheticUser),
          defect_types: [{ name: 'Copied defect', color: '#22c55e', definition: '' }],
          display_settings: { inspection_tile_max_columns: 5 },
        };
        expect(sourceConfig).not.toHaveProperty('process_settings');
        mockFetch(config, { cloneLegacyConfig: sourceConfig });

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByLabelText('Source project')).toBeInTheDocument());
        fireEvent.change(screen.getByLabelText('Source project'), { target: { value: 'proj-copy' } });
        fireEvent.click(screen.getByRole('button', { name: 'Copy from Project' }));

        expect(await screen.findByText('Configuration copied from Template Project.')).toBeInTheDocument();
        expect(screen.getByDisplayValue('Copied defect')).toBeInTheDocument();
        expect(screen.getByLabelText('Maximum inspection images per row')).toHaveValue(5);
      });

      test(`accepts clone payloads carrying legacy retired sections and never saves them for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        const legacySource = {
          ...makeLegacyConfig(syntheticUser),
          defect_types: [{ name: 'Legacy copied defect', color: '#22c55e', definition: '' }],
        };
        mockFetch(config, { cloneLegacyConfig: legacySource });

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByLabelText('Source project')).toBeInTheDocument());
        fireEvent.change(screen.getByLabelText('Source project'), { target: { value: 'proj-copy' } });
        fireEvent.click(screen.getByRole('button', { name: 'Copy from Project' }));

        expect(await screen.findByText('Configuration copied from Template Project.')).toBeInTheDocument();
        // Legacy ui_sections in the copied config do not hide anything.
        expect(screen.getByRole('heading', { name: 'Defect Types' })).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: 'Calibration' })).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: 'NCR Configuration' })).toBeInTheDocument();

        commitText(screen.getByLabelText('Defect type definition 1'), 'edited after copy');
        fireEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));
        await waitFor(() => expect(configurationPutCalls().length).toBeGreaterThan(0));
        const savedConfig = JSON.parse(configurationPutCalls().at(-1)[1].body).config;
        expect(savedConfig.defect_types[0]).toEqual(expect.objectContaining({
          name: 'Legacy copied defect',
          definition: 'edited after copy',
        }));
        expectNoRetiredKeys(savedConfig);
      });

      test(`rejects clone success payloads with duplicate defect names for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        mockFetch(config, { cloneInvalidConfigDefectRelationalFields: true });

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByLabelText('Source project')).toBeInTheDocument());

        fireEvent.change(screen.getByLabelText('Source project'), { target: { value: 'proj-copy' } });
        fireEvent.click(screen.getByRole('button', { name: 'Copy from Project' }));

        await waitFor(() => {
          expect(screen.getByText('Failed to copy project configuration (invalid config relational fields)')).toBeInTheDocument();
        });
        expect(screen.queryByText('Configuration copied from Template Project.')).not.toBeInTheDocument();
      });

      test(`clears clone status alerts when source project selection changes for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        mockFetch(config);

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByLabelText('Source project')).toBeInTheDocument());

        fireEvent.change(screen.getByLabelText('Source project'), { target: { value: 'proj-copy' } });
        fireEvent.click(screen.getByRole('button', { name: 'Copy from Project' }));

        await waitFor(() => {
          expect(screen.getByText('Configuration copied from Template Project.')).toBeInTheDocument();
        });

        fireEvent.change(screen.getByLabelText('Source project'), { target: { value: 'proj-copy-2' } });

        expect(screen.queryByText('Configuration copied from Template Project.')).not.toBeInTheDocument();
      });

      test(`lists every other project as a copy source for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        mockFetch(config);

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByLabelText('Source project')).toBeInTheDocument());

        expect(screen.queryByText(/source projects are listed/)).not.toBeInTheDocument();
        const optionNames = within(screen.getByLabelText('Source project')).getAllByRole('option')
          .map((option) => option.textContent);
        expect(optionNames).toEqual(['Select project', 'Template Project', 'Template Project 2', 'Other Project']);
      });

      test(`shows empty-state guidance when no other projects exist for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        mockFetch(config);
        const originalFetch = global.fetch;
        global.fetch = jest.fn((url, requestOptions = {}) => {
          if (url === '/api/projects/') {
            return Promise.resolve({
              ok: true,
              json: async () => [{ id: 'proj-1', name: 'Current Project' }],
            });
          }
          return originalFetch(url, requestOptions);
        });

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByLabelText('Source project')).toBeInTheDocument());
        expect(screen.getByTestId('no-compatible-copy-sources')).toBeInTheDocument();
        expect(screen.getByLabelText('Source project')).toBeDisabled();
      });

      test(`prevents duplicate clone submissions while copy is in progress for ${syntheticUser} synthetic user`, async () => {
        const config = makeConfig(syntheticUser);
        mockFetch(config, { delayedClone: true });

        render(<ProjectConfigurationPanel projectId="proj-1" />);

        await waitFor(() => expect(screen.getByLabelText('Source project')).toBeInTheDocument());

        fireEvent.change(screen.getByLabelText('Source project'), { target: { value: 'proj-copy' } });
        const copyButton = screen.getByRole('button', { name: 'Copy from Project' });

        fireEvent.click(copyButton);
        expect(screen.getByRole('button', { name: 'Copying...' })).toBeDisabled();
        expect(screen.getByLabelText('Source project')).toBeDisabled();

        fireEvent.click(screen.getByRole('button', { name: 'Copying...' }));

        await waitFor(() => {
          const cloneCalls = global.fetch.mock.calls.filter(
            ([url, options = {}]) => url === '/api/projects/proj-1/configuration/clone' && options.method === 'POST',
          );
          expect(cloneCalls).toHaveLength(1);
          expect(screen.getByText('Configuration copied from Template Project.')).toBeInTheDocument();
        });
      });
  });

  test('shows interface default buttons and calls save endpoints', async () => {
    const config = makeConfig('advanced');
    mockFetch(config);
    const layoutModel = {
      layout: { type: 'row', children: [] },
    };

    render(
      <ProjectConfigurationPanel
        projectId="proj-1"
        currentInterfaceLayout={layoutModel}
        isAdminUser
      />,
    );

    await waitFor(() => expect(screen.getByRole('tablist', { name: 'Configuration sections' })).toBeInTheDocument());

    expect(screen.queryByRole('button', { name: /Save Current Interface as (PT1|Image) Default/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save Current Interface as Project Default' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Current Interface as Default for All Projects' }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/projects/proj-1/configuration/interface-layout/default',
        expect.objectContaining({ method: 'POST' }),
      );
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/projects/proj-1/configuration/interface-layout/all-projects-default',
        expect.objectContaining({ method: 'POST' }),
      );
    });
    expect(await screen.findByText('Current interface saved as the default for all projects.')).toBeInTheDocument();
    const allProjectsCall = global.fetch.mock.calls.find(
      ([url]) => url === '/api/projects/proj-1/configuration/interface-layout/all-projects-default',
    );
    expect(JSON.parse(allProjectsCall[1].body)).toEqual({ layout_model: layoutModel });
    expect(global.fetch.mock.calls.map(([url]) => url)).not.toContain(
      '/api/projects/proj-1/configuration/interface-layout/project-type-default',
    );
  });

  test('hides the all-projects default button for non-admin users', async () => {
    mockFetch(makeConfig('advanced'));
    render(
      <ProjectConfigurationPanel
        projectId="proj-1"
        currentInterfaceLayout={{ layout: { type: 'row', children: [] } }}
      />,
    );

    expect(await screen.findByRole('button', { name: 'Save Current Interface as Project Default' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save Current Interface as Default for All Projects' })).not.toBeInTheDocument();
  });

  describe('retired configuration sections', () => {
    test('lists exactly the supported subtabs', async () => {
      mockFetch(makeConfig('basic'));
      render(<ProjectConfigurationPanel projectId="proj-1" />);

      const tablist = await screen.findByRole('tablist', { name: 'Configuration sections' });
      expect(within(tablist).getAllByRole('tab').map((tab) => tab.textContent))
        .toEqual(['General', 'Calibration', 'NCR Configuration']);
      expect(screen.getByRole('tab', { name: 'General' })).toHaveAttribute('aria-selected', 'true');
    });

    test('does not render removed sections, controls, or subtitle', async () => {
      mockFetch(makeConfig('advanced'));
      render(<ProjectConfigurationPanel projectId="proj-1" />);

      await screen.findByTestId('configuration-sections-grid');
      expect(screen.getByRole('heading', { name: 'Defect Types' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Display Settings' })).toBeInTheDocument();
      expect(screen.getByLabelText('Maximum inspection images per row')).toBeInTheDocument();

      expect(screen.queryByText(/Configure filename side and modality labels/)).not.toBeInTheDocument();
      [
        'Project Owner',
        'Current User',
        'Process Settings',
        'Serial Number Scheme',
        'Project Phase',
        'Project Phase Settings',
        'Hotkeys',
        'UI Configuration',
        'Available UI Sections',
      ].forEach((name) => {
        expect(screen.queryByRole('heading', { name })).not.toBeInTheDocument();
        expect(screen.queryByRole('tab', { name })).not.toBeInTheDocument();
        expect(screen.queryByText(name)).not.toBeInTheDocument();
      });
      [
        'Owner Name',
        'Owner Email',
        'Active Username',
        'Default colormap',
        'Anomaly colormap',
        'Use grayscale base image',
        'Require disposition on submit',
        'Manual project phase',
        'Track serial number at part level',
        'Accept hotkey',
      ].forEach((label) => {
        expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
      });
      expect(screen.queryByText(/No General configuration sections are enabled/)).not.toBeInTheDocument();
      expect(screen.queryByText(/No Project Configuration sections are enabled/)).not.toBeInTheDocument();
      // The current-user auto-fill no longer queries the signed-in user.
      expect(global.fetch.mock.calls.map(([url]) => url)).not.toContain('/api/users/me');
    });

    test('loads a legacy config with retired sections, shows every subtab, and never saves retired keys', async () => {
      mockFetch(makeLegacyConfig());
      render(<ProjectConfigurationPanel projectId="proj-1" />);

      const tablist = await screen.findByRole('tablist', { name: 'Configuration sections' });
      expect(within(tablist).getAllByRole('tab').map((tab) => tab.textContent))
        .toEqual(['General', 'Calibration', 'NCR Configuration']);

      // Legacy ui_sections hid General and its child sections; they are still shown.
      expect(screen.getByRole('tab', { name: 'General' })).toHaveAttribute('aria-selected', 'true');
      const grid = screen.getByTestId('configuration-sections-grid');
      expect(within(grid).getByRole('heading', { name: 'Access Group' })).toBeInTheDocument();
      expect(within(grid).getByRole('region', { name: 'Defect types' })).toBeInTheDocument();
      expect(within(grid).getByRole('region', { name: 'Image classes' })).toBeInTheDocument();
      expect(within(grid).getByRole('region', { name: 'Display settings' })).toBeInTheDocument();
      expect(within(grid).getByRole('region', { name: 'Copy configuration' })).toBeInTheDocument();
      expect(screen.queryByDisplayValue('Legacy Owner')).not.toBeInTheDocument();
      expect(screen.queryByDisplayValue('legacy-user')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Default colormap')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('tab', { name: 'Calibration' }));
      expect(await screen.findByRole('tabpanel', { name: 'Calibration configuration' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('tab', { name: 'NCR Configuration' }));
      expect(await screen.findByRole('tabpanel', { name: 'NCR configuration' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('tab', { name: 'General' }));
      commitText(await screen.findByLabelText('Maximum inspection images per row'), '6');
      fireEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));

      await waitFor(() => expect(configurationPutCalls().length).toBeGreaterThan(0));
      configurationPutCalls().forEach(([, options]) => {
        expectNoRetiredKeys(JSON.parse(options.body).config);
      });
      const savedConfig = JSON.parse(configurationPutCalls().at(-1)[1].body).config;
      expect(savedConfig.display_settings).toEqual({ inspection_tile_max_columns: 6 });
      expect(savedConfig.defect_types).toEqual(makeConfig('basic').defect_types);
    });
  });

  describe('advanced calibration', () => {
    const rule = (id, key, value, pixelsPerMm) => ({
      id,
      metadata_key: key,
      metadata_value: value,
      pixels_per_mm: pixelsPerMm,
      pixels_per_inch: pixelsPerMm * 25.4,
      unit: 'mm',
    });
    const putCalls = () => global.fetch.mock.calls.filter(
      ([url, options = {}]) => url === '/api/projects/proj-1/configuration' && options.method === 'PUT',
    );

    test('lives inside Project Calibration and saves added calibrations with the config', async () => {
      mockFetch(makeConfig('basic'), {
        images: [{ id: 'img-1', filename: 'a.png', metadata: { modality: 'optical' } }],
      });
      render(<ProjectConfigurationPanel projectId="proj-1" />);
      await openCalibrationSubtab();
      const card = (await screen.findByRole('heading', { name: 'Project Calibration' })).closest('section');
      expect(within(card).getByRole('heading', { name: 'Advanced Calibration' })).toBeInTheDocument();
      fireEvent.click(within(card).getByRole('button', { name: 'Add Calibration' }));
      fireEvent.change(within(card).getByLabelText('Calibration 1 metadata key'), { target: { value: 'modality' } });
      fireEvent.change(within(card).getByLabelText('Calibration 1 metadata value'), { target: { value: 'optical' } });
      commitText(within(card).getByLabelText('Calibration 1 pixels per millimeter'), '8');
      expect(await within(card).findByText('1 image matched')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));
      await waitFor(() => {
        expect(putCalls().length).toBeGreaterThan(0);
        const saved = JSON.parse(putCalls().at(-1)[1].body).config;
        expect(saved.calibration.rules).toEqual([expect.objectContaining({
          metadata_key: 'modality',
          metadata_value: 'optical',
          pixels_per_mm: 8,
        })]);
        expect(saved.calibration_settings).toEqual({ suppress_missing_calibration_warning: false });
      });
    });

    test('blocks saving when an image matches two calibrations', async () => {
      mockFetch({
        ...makeConfig('basic'),
        calibration: { rules: [rule('a', 'modality', 'optical', 5)] },
      }, {
        images: [{ id: 'img-1', filename: 'both.png', metadata: { modality: 'optical', sensor: 'cam-1' } }],
      });
      render(<ProjectConfigurationPanel projectId="proj-1" />);
      await openCalibrationSubtab();
      const card = (await screen.findByRole('heading', { name: 'Project Calibration' })).closest('section');
      fireEvent.click(within(card).getByRole('button', { name: 'Add Calibration' }));
      fireEvent.change(within(card).getByLabelText('Calibration 2 metadata key'), { target: { value: 'sensor' } });
      fireEvent.change(within(card).getByLabelText('Calibration 2 metadata value'), { target: { value: 'cam-1' } });
      commitText(within(card).getByLabelText('Calibration 2 pixels per millimeter'), '3');

      expect(await within(card).findByText(/1 image matches more than one/)).toBeInTheDocument();
      expect(within(card).getByText('both.png')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save Configuration' })).toBeDisabled();
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 700));
      });
      expect(putCalls()).toHaveLength(0);

      fireEvent.click(within(card).getByRole('button', { name: 'Remove Calibration 2' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Save Configuration' })).toBeEnabled());
    });

    test('pre-existing conflicts from image metadata warn but do not block unrelated saves', async () => {
      mockFetch({
        ...makeConfig('basic'),
        calibration: { rules: [rule('a', 'modality', 'optical', 5), rule('b', 'lens', 'wide', 3)] },
      }, {
        images: [{ id: 'img-1', filename: 'both.png', metadata: { modality: 'optical', lens: 'wide' } }],
      });
      render(<ProjectConfigurationPanel projectId="proj-1" />);
      await openCalibrationSubtab();
      const card = (await screen.findByRole('heading', { name: 'Project Calibration' })).closest('section');
      expect(await within(card).findByText('both.png')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save Configuration' })).toBeEnabled();
      fireEvent.click(screen.getByRole('checkbox', { name: /Disable the missing-calibration warning/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));
      await waitFor(() => expect(putCalls().length).toBeGreaterThan(0));

      // Editing a calibration that keeps the same conflict is allowed...
      commitText(within(card).getByLabelText('Calibration 2 pixels per millimeter'), '4');
      expect(screen.getByRole('button', { name: 'Save Configuration' })).toBeEnabled();
      // ...but adding a calibration that creates a new overlap blocks saving.
      fireEvent.click(within(card).getByRole('button', { name: 'Add Calibration' }));
      fireEvent.change(within(card).getByLabelText('Calibration 3 metadata key'), { target: { value: 'modality' } });
      fireEvent.change(within(card).getByLabelText('Calibration 3 metadata value'), { target: { value: 'optical' } });
      commitText(within(card).getByLabelText('Calibration 3 pixels per millimeter'), '7');
      await waitFor(() => expect(screen.getByRole('button', { name: 'Save Configuration' })).toBeDisabled());
    });

    test('shows a server-reported conflict inline without replacing the editor', async () => {
      mockFetch(makeConfig('basic'), {
        configurationPutFailure: {
          status: 422,
          body: {
            detail: {
              code: 'calibration_conflict',
              message: '1 image(s) match more than one calibration rule.',
              conflict_count: 1,
              conflicts: [{ image_id: 'img-new', filename: 'new-upload.png', rule_ids: ['x'] }],
            },
          },
        },
      });
      render(<ProjectConfigurationPanel projectId="proj-1" />);
      await openCalibrationSubtab();
      const card = (await screen.findByRole('heading', { name: 'Project Calibration' })).closest('section');
      fireEvent.change(within(card).getByLabelText('Pixels per millimeter'), { target: { value: '10' } });
      fireEvent.blur(within(card).getByLabelText('Pixels per millimeter'));
      fireEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));
      expect(await within(card).findByText('new-upload.png')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Project Calibration' })).toBeInTheDocument();
      expect(screen.getAllByText(/Each image can have only one calibration/).length).toBeGreaterThan(0);
    });

    test('keeps the editor and explains an out-of-date server when it rejects advanced calibrations', async () => {
      mockFetch(makeConfig('basic'), {
        images: [{ id: 'img-1', filename: 'a.png', metadata: { modality: 'acoustic' } }],
        configurationPutFailure: {
          status: 422,
          body: {
            detail: ['pixels_per_mm', 'pixels_per_inch', 'unit'].map((field) => ({
              type: 'missing',
              loc: ['body', 'config', 'calibration', field],
              msg: 'Field required',
              input: { rules: [rule('a', 'modality', 'acoustic', 500)] },
            })),
          },
        },
      });
      render(<ProjectConfigurationPanel projectId="proj-1" />);
      await openCalibrationSubtab();
      const card = (await screen.findByRole('heading', { name: 'Project Calibration' })).closest('section');
      fireEvent.click(within(card).getByRole('button', { name: 'Add Calibration' }));
      fireEvent.change(within(card).getByLabelText('Calibration 1 metadata key'), { target: { value: 'modality' } });
      fireEvent.change(within(card).getByLabelText('Calibration 1 metadata value'), { target: { value: 'acoustic' } });
      commitText(within(card).getByLabelText('Calibration 1 pixels per millimeter'), '500');
      fireEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));
      expect(await screen.findByText(/does not support advanced calibration yet/)).toBeInTheDocument();
      expect(screen.getByText(/calibration\.pixels_per_mm: Field required/)).toBeInTheDocument();
      // The editor is still there, with the user's calibration intact.
      expect(within(card).getByLabelText('Calibration 1 metadata value')).toHaveValue('acoustic');
    });

    test('an invalid advanced scale blocks saving and leaving Configuration until it is fixed', async () => {
      mockFetch({
        ...makeConfig('basic'),
        calibration: { rules: [{ ...rule('r1', 'modality', 'optical', 5), updated_at: null }] },
      }, { images: [{ id: 'img-1', filename: 'a.png', metadata: { modality: 'optical' } }] });
      const ref = React.createRef();
      render(<ProjectConfigurationPanel projectId="proj-1" ref={ref} />);
      await openCalibrationSubtab();
      const card = (await screen.findByRole('heading', { name: 'Project Calibration' })).closest('section');
      const scale = within(card).getByLabelText('Calibration 1 pixels per millimeter');
      commitText(scale, '-2');
      expect(scale).toHaveValue(-2);
      expect(screen.getByRole('button', { name: 'Save Configuration' })).toBeDisabled();
      expect(ref.current.hasPendingAutosave()).toBe(true);
      let flushed;
      await act(async () => { flushed = await ref.current.flushPendingAutosave(); });
      expect(flushed).toBe(false);
      expect(screen.getByText('Enter a valid project calibration before saving or leaving Configuration.')).toBeInTheDocument();
      expect(putCalls()).toHaveLength(0);

      commitText(scale, '6');
      expect(screen.getByRole('button', { name: 'Save Configuration' })).toBeEnabled();
      fireEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));
      await waitFor(() => expect(putCalls().length).toBeGreaterThan(0));
      expect(JSON.parse(putCalls().at(-1)[1].body).config.calibration.rules[0].pixels_per_mm).toBe(6);
    });

    test('advanced scale and unit fields stay enabled while a save is in flight', async () => {
      let resolvePut;
      mockFetch({
        ...makeConfig('basic'),
        calibration: { rules: [{ ...rule('r1', 'modality', 'optical', 5), updated_at: null }] },
      }, {
        images: [{ id: 'img-1', filename: 'a.png', metadata: { modality: 'optical' } }],
        putResponsePromise: new Promise((resolve) => { resolvePut = resolve; }),
      });
      render(<ProjectConfigurationPanel projectId="proj-1" />);
      await openCalibrationSubtab();
      const card = (await screen.findByRole('heading', { name: 'Project Calibration' })).closest('section');
      const scale = within(card).getByLabelText('Calibration 1 pixels per millimeter');
      commitText(scale, '9');
      fireEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));
      await waitFor(() => expect(within(card).getByRole('button', { name: 'Add Calibration' })).toBeDisabled());
      expect(scale).toBeEnabled();
      expect(within(card).getByLabelText('Calibration 1 unit')).toBeEnabled();
      expect(within(card).getByLabelText('Project calibration unit')).toBeEnabled();
      expect(within(card).getByLabelText('Pixels per millimeter')).toBeEnabled();
      await act(async () => {
        resolvePut({ ok: true, json: async () => ({ config: {} }) });
      });
      await waitFor(() => expect(within(card).getByRole('button', { name: 'Add Calibration' })).toBeEnabled());
    });

    test('saves the missing-calibration warning checkbox immediately, even with an unfinished rule', async () => {
      mockFetch(makeConfig('basic'), {
        images: [{ id: 'img-1', filename: 'a.png', metadata: { modality: 'optical' } }],
      });
      render(<ProjectConfigurationPanel projectId="proj-1" />);
      await openCalibrationSubtab();
      const card = (await screen.findByRole('heading', { name: 'Project Calibration' })).closest('section');
      fireEvent.click(within(card).getByRole('button', { name: 'Add Calibration' }));
      fireEvent.click(screen.getByRole('checkbox', { name: /Disable the missing-calibration warning/ }));
      await waitFor(() => {
        expect(putCalls().length).toBe(1);
        const saved = JSON.parse(putCalls()[0][1].body).config;
        expect(saved.calibration_settings).toEqual({ suppress_missing_calibration_warning: true });
        // The unfinished advanced calibration is not saved with it.
        expect(saved.calibration).toBeUndefined();
      });
      expect(await screen.findByText('Missing-calibration warning setting saved.')).toBeInTheDocument();
      expect(screen.getByRole('checkbox', { name: /Disable the missing-calibration warning/ })).toBeChecked();
    });
  });
});
