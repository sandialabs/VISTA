import React from 'react';
import { createPortal } from 'react-dom';

/** A dialog rendered on document.body so page styles do not leak in. */
export default function Modal({ title, titleId, onClose, children, wide = false }) {
  return createPortal(
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className={`modal-content mm-modal ${wide ? 'mm-modal-wide' : ''}`}>
        <div className="modal-header">
          <h3 id={titleId}>{title}</h3>
          <button type="button" className="modal-close-btn" aria-label="Close" onClick={onClose}>&times;</button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
