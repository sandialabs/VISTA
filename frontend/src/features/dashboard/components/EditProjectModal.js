import React, { memo, useEffect, useState } from 'react';
import { PROJECT_TYPE_OPTIONS, isSupportedProjectTypeValue, normalizeProjectTypeValue } from '../../../projectTypes';

const EditProjectModal = memo(function EditProjectModal({ project, onClose, onSubmit }) {
  const [name, setName] = useState(project?.name || '');
  const [description, setDescription] = useState(project?.description || '');
  const [projectType, setProjectType] = useState(normalizeProjectTypeValue(project?.project_type));

  useEffect(() => {
    setName(project?.name || '');
    setDescription(project?.description || '');
    setProjectType(normalizeProjectTypeValue(project?.project_type));
  }, [project]);

  const handleSubmit = (e) => {
    e.preventDefault();
    // A legacy record with a retired type (PT3) is shown as Image but its
    // stored type is not rewritten by an unrelated name/description edit.
    const storedTypeSupported = isSupportedProjectTypeValue(project?.project_type);
    onSubmit({
      name,
      description,
      ...(storedTypeSupported ? { project_type: projectType } : {}),
    });
  };

  if (!project) return null;

  return (
    <div className="modal">
      <div className="modal-content">
        <div className="modal-header">
          <h3>Edit Project</h3>
          <button type="button" className="modal-close-btn" aria-label="Close" onClick={onClose}>&times;</button>
        </div>
        <div className="modal-body">
          <form id="edit-project-form" onSubmit={handleSubmit}>
            <div className="form-group">
              <label htmlFor="edit_name">Project Name *</label>
              <input
                type="text"
                id="edit_name"
                className="form-control"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>
            <div className="form-group">
              <label htmlFor="edit_description">Description</label>
              <textarea
                id="edit_description"
                rows="3"
                className="form-control"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              ></textarea>
            </div>
            <div className="form-group">
              <label htmlFor="edit_project_type">Project Type *</label>
              <select
                id="edit_project_type"
                className="form-control"
                value={projectType}
                onChange={(e) => setProjectType(e.target.value)}
              >
                {PROJECT_TYPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>
          </form>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="edit-project-form" className="btn btn-success btn-large">
            Save Changes
          </button>
        </div>
      </div>
    </div>
  );
});

export default EditProjectModal;
