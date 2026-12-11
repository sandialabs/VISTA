import React, { useState } from 'react';
import { CAP } from '../roles/capabilities';
import { useProjectCan } from '../roles/RoleContext';
import ImageScope from './ImageScope';
import ProjectScope from './project/ProjectScope';
import './metadataManager.css';
import './current/current.css';
import './edit/edit.css';

const SCOPES = [
  { key: 'image', label: 'Image metadata' },
  { key: 'project', label: 'Project metadata' },
];

/**
 * Project Data > Metadata Manager: select images (or the project), add
 * changes, preview, confirm, and review or revert earlier changes.
 */
export default function MetadataManagerTab({
  projectId, projectConfiguration, metadata, parts, onAssociationsChanged, setError,
}) {
  const [scope, setScope] = useState('image');
  const can = useProjectCan();
  const canEdit = can(CAP.METADATA_MANAGER);
  return (
    <div className="project-data-tab-panel mm-tab" role="tabpanel" aria-label="Metadata Manager">
      <section className="workbench-panel mm-panel">
        <header className="workbench-header mm-header">
          <div>
            <h2>Metadata Manager</h2>
            <p>Select images or the project, describe the changes, preview them, then confirm. Every change is recorded and can be reverted.</p>
          </div>
          <div className="mm-segmented" role="group" aria-label="Metadata scope">
            {SCOPES.map((entry) => (
              <button key={entry.key} type="button" aria-pressed={scope === entry.key} onClick={() => setScope(entry.key)}>
                {entry.label}
              </button>
            ))}
          </div>
        </header>
        {scope === 'image' ? (
          <ImageScope projectId={projectId} projectConfiguration={projectConfiguration} canEdit={canEdit} />
        ) : (
          <ProjectScope
            projectId={projectId}
            metadata={metadata}
            parts={parts}
            canEdit={canEdit}
            onAssociationsChanged={onAssociationsChanged}
            setError={setError}
          />
        )}
      </section>
    </div>
  );
}
