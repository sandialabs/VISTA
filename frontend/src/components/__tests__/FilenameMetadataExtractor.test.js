import { applyOverlayIndicatorMetadata, buildConfiguredFilenameFields, extractValues, isFilenameConventionEnabled, stripExtension } from '../FilenameMetadataExtractor';

const makeFile = (name) => new File([''], name, { type: 'image/png' });

const renderExtractor = (props = {}) => {
  const defaultProps = {
    files: [],
    onConfigChange: jest.fn(),
    ...props,
  };
  return render(<FilenameMetadataExtractor {...defaultProps} />);
};



describe('filename configuration helpers', () => {
  test('maps arbitrary custom hierarchy and image descriptor labels to metadata keys', () => {
    const fields = buildConfiguredFilenameFields({
      hierarchy_levels: [
        { id: 'other', label: 'Work Cell', abbreviation: 'WC' },
        { id: 'drawing_number', label: 'Drawing', abbreviation: 'D' },
      ],
      image_descriptors: [
        { id: 'other', label: 'Capture Version', abbreviation: 'v' },
        { id: 'image_identifier', label: 'Image Identifier', abbreviation: 'IMG' },
      ],
    });

    expect(fields.map((field) => field.key)).toEqual([
      'work_cell',
      'design_number',
      'capture_version',
      'image_identifier',
      'overlay',
    ]);
  });

  test('returns no configured fields when filename convention is disabled', () => {
    const fields = buildConfiguredFilenameFields({
      use_filename_convention: false,
      hierarchy_levels: [{ id: 'drawing_number', label: 'Drawing', abbreviation: 'D' }],
      image_descriptors: [{ id: 'modality', label: 'Modality', abbreviation: 'M' }],
    });

    expect(isFilenameConventionEnabled({ use_filename_convention: false })).toBe(false);
    expect(fields).toEqual([]);
  });

  test('derives overlay truth and base filename from configured overlay specifier', () => {
    const metadata = applyOverlayIndicatorMetadata(
      'D100_LOT1_SET2_SN3_front_visual_v1_overlay.png',
      {
        design_number: 'D100',
        lot_number: 'LOT1',
        set_number: 'SET2',
        serial_number: 'SN3',
        side: 'front',
        modality: 'visual',
        version: 'v1',
        overlay_role: 'overlay',
      },
      ['D100', 'LOT1', 'SET2', 'SN3', 'front', 'visual', 'v1', 'overlay'],
      ['design_number', 'lot_number', 'set_number', 'serial_number', 'side', 'modality', 'version', 'overlay_role'],
      'simple',
      '_',
      { overlay_indicator: { enabled: true, field_key: 'overlay_role', values: ['overlay'], remove_from_base_filename: true } },
    );

    expect(metadata).toEqual(expect.objectContaining({
      overlay: true,
      version: 'v1',
      overlay_base_filename: 'D100_LOT1_SET2_SN3_front_visual_v1.png',
    }));
  });
});

describe('extractValues / stripExtension', () => {
  test('splits and matches like the Images to Parts parsers expect', () => {
    expect(stripExtension('a_b.c.png')).toBe('a_b.c');
    expect(extractValues('a_b', 'simple', '_')).toEqual({ values: ['a', 'b'], error: null });
    expect(extractValues('x', 'advanced', '(')).toMatchObject({ values: [], error: expect.stringMatching(/^Invalid regex: /) });
    expect(extractValues('x', 'advanced', 'y')).toEqual({ values: [], error: 'Pattern does not match filename' });
  });
});
