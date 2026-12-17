// The NCR form is inline in its pane (not a dialog) and has no hotkeys, so it
// must not capture Escape from the sticky drawing tools.
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import useAnnotationToolEscape from '../useAnnotationToolEscape';
import { NcrEditorForm } from '../NcrEditorForm';

function Harness({ turnOffTileTool }) {
  useAnnotationToolEscape({
    annotationToolMode: 'measure',
    turnOffTileTool,
    annotationDraftsRef: { current: {} },
    cancelAnnotationDraft: jest.fn(),
    fullscreenSession: {
      fullscreenImageModal: null,
      fullscreenMeasureActive: false,
      fullscreenBoxActive: false,
      fullscreenCropActive: false,
      setFullscreenMeasureActive: jest.fn(),
      setFullscreenBoxActive: jest.fn(),
      setFullscreenCropActive: jest.fn(),
    },
  });
  return (
    <div>
      <button type="button">Tile</button>
      <NcrEditorForm
        editor={{ mode: 'create', ncr: null, draft: { comment: '', failure_code: '', disposition_code: '', disposition_instructions: '' } }}
        readOnly={false}
        busy={false}
        error=""
        failureCodes={[]}
        dispositionCodes={[]}
        selectedPart={{ id: 'p', serial_number: 'SN' }}
        setDraft={jest.fn()}
        onSave={jest.fn()}
        onClose={jest.fn()}
      />
    </div>
  );
}

describe('drawing-tool Escape with the inline NCR form open', () => {
  test('Escape outside text fields still turns off the drawing tool', () => {
    const turnOffTileTool = jest.fn();
    render(<Harness turnOffTileTool={turnOffTileTool} />);
    expect(screen.getByRole('region', { name: 'Add NCR' })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Tile' }), { key: 'Escape' });
    expect(turnOffTileTool).toHaveBeenCalledTimes(1);
  });

  test('Escape typed into an NCR text field is ignored by the drawing tool', () => {
    const turnOffTileTool = jest.fn();
    render(<Harness turnOffTileTool={turnOffTileTool} />);
    fireEvent.keyDown(screen.getByLabelText('Comment'), { key: 'Escape' });
    expect(turnOffTileTool).not.toHaveBeenCalled();
    expect(screen.getByRole('region', { name: 'Add NCR' })).toBeInTheDocument();
  });
});
