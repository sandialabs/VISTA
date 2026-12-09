import React, { useState } from 'react';
import ProjectDataMetadataTab from '../../components/ProjectDataMetadataTab';
import SelectionEditor from './selection/SelectionEditor';
import SelectionSummary from './selection/SelectionSummary';
import { ALL_IMAGES } from './selection/selectionTree';
import useSelectionCount from './selection/useSelectionCount';
import useMetadataKeys from './useMetadataKeys';
import './metadataManager.css';

const SCOPES = [
  { key: 'image', label: 'Image metadata' },
  { key: 'project', label: 'Project metadata' },
];

function ImageScope({ projectId }) {
  const keys = useMetadataKeys(projectId);
  const [tree, setTree] = useState(ALL_IMAGES);
  const count = useSelectionCount(projectId, tree);
  return (
    <div className="mm-scope-body">
      <section className="mm-step" aria-labelledby="mm-step-select">
        <h3 id="mm-step-select">1. Select images</h3>
        {keys.error && <p className="error-message" role="alert">{keys.error}</p>}
        <SelectionEditor tree={tree} onChange={setTree} keys={keys.keys.map((entry) => entry.key)} />
        <SelectionSummary count={count} />
      </section>
    </div>
  );
}

function ProjectScope({ projectId, metadata, parts, onAssociationsChanged, setError }) {
  return (
    <div className="mm-scope-body">
      <ProjectDataMetadataTab
        projectId={projectId}
        metadata={metadata}
        parts={parts}
        onAssociationsChanged={onAssociationsChanged}
        setError={setError}
      />
    </div>
  );
}

/**
 * Project Data > Metadata Manager: select images (or the project), add
 * changes, preview, confirm, and review or revert earlier changes.
 */
export default function MetadataManagerTab({ projectId, metadata, parts, onAssociationsChanged, setError }) {
  const [scope, setScope] = useState('image');
  return (
    <div className="project-data-tab-panel mm-tab" role="tabpanel" aria-label="Metadata Manager">
      <section className="workbench-panel mm-panel">
        <header className="workbench-header mm-header">
          <div>
            <h2>Metadata Manager</h2>
            <p>Select images, describe the changes, preview them, then confirm. Every change is recorded and can be reverted.</p>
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
          <ImageScope projectId={projectId} />
        ) : (
          <ProjectScope
            projectId={projectId}
            metadata={metadata}
            parts={parts}
            onAssociationsChanged={onAssociationsChanged}
            setError={setError}
          />
        )}
      </section>
    </div>
  );
}
