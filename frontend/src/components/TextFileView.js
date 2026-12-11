import React, { useEffect, useState } from 'react';
import { fetchImageText } from '../api/images';
import './TextFileView.css';

// Renders the decoded text content of a text file stored as an image
// (see utils/fileKinds.js), instead of putting it in an <img> tag.
function TextFileView({ imageId, className = '' }) {
  const [state, setState] = useState({ status: 'loading', data: null, error: null });

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading', data: null, error: null });

    fetchImageText(imageId)
      .then((data) => {
        if (!cancelled) setState({ status: 'ready', data, error: null });
      })
      .catch((error) => {
        if (!cancelled) {
          setState({
            status: 'error',
            data: null,
            error: error?.message || 'Failed to load text file.',
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [imageId]);

  if (state.status === 'loading') {
    return <div className={`text-file-view text-file-view-loading ${className}`}>Loading text...</div>;
  }

  if (state.status === 'error') {
    return (
      <div className={`text-file-view text-file-view-error ${className}`} role="alert">
        {state.error}
      </div>
    );
  }

  const { filename, text, truncated, line_count: lineCount } = state.data;

  return (
    <div className={`text-file-view ${className}`}>
      <div className="text-file-view-header">
        <span className="text-file-view-filename">{filename}</span>
        <span className="text-file-view-line-count">
          {lineCount} {lineCount === 1 ? 'line' : 'lines'}
        </span>
      </div>
      <pre className="text-file-view-content">{text}</pre>
      {truncated && (
        <div className="text-file-view-truncated" role="status">Showing the first 256 KB of this file.</div>
      )}
    </div>
  );
}

export default TextFileView;
