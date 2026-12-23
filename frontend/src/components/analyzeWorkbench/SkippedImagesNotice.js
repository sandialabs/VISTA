import React from 'react';
import { noticeWording } from '../../features/analyzeWorkbench/runDiagnostics';

/**
 * Compact warning on a block's settings panel: the images it will warn about
 * (pre-run check, ``source: 'check'``) or warned about in the last run, for
 * example images Align cannot match to the reference (passed on unaligned).
 * Long lists scroll.
 */
function SkippedImagesNotice({ entries, source = 'run', checking = false, error = '' }) {
  if (!entries.length) {
    if (checking) return <p className="analyze-block-checking muted" data-testid="analyze-block-checking">Checking images...</p>;
    return error
      ? <p className="analyze-block-checking muted" role="status" data-testid="analyze-block-check-error">{`Could not check the images: ${error}`}</p>
      : null;
  }
  const wording = noticeWording(entries);
  const heading = `${wording.count} ${source === 'run' ? 'in the last run' : 'when run'}`;
  return (
    <div
      className="analyze-block-warning"
      role="status"
      data-testid="analyze-block-skipped-warning"
      title={`${wording.detail[0].toUpperCase()}${wording.detail.slice(1)}. Open the tool and go to the image to check it.`}
    >
      <strong>
        <span className="analyze-block-warning-icon" aria-hidden="true">!</span>
        {heading}
        {checking && <span className="muted"> (checking)</span>}
      </strong>
      <ul tabIndex={0} aria-label={`Images ${heading}`}>
        {entries.map((entry) => (
          <li key={entry.imageId} title={entry.warning}>{entry.filename}</li>
        ))}
      </ul>
    </div>
  );
}

export default SkippedImagesNotice;
