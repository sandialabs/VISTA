import React, { useEffect, useMemo, useState } from 'react';
import { fetchProjectGenealogy } from '../../api/projects';
import { buildGenealogyModel, nodeLabel, RELATIONS } from './genealogyModel';
import GenealogyDetails from './GenealogyDetails';
import TreeView from './views/TreeView';
import EgoView from './views/EgoView';
import OutlineView from './views/OutlineView';
import MatrixView from './views/MatrixView';
import './genealogy.css';

export const GENEALOGY_VIEWS = [
  { key: 'vertical', label: 'Vertical tree', hint: 'Ancestors above, descendants below.' },
  { key: 'horizontal', label: 'Horizontal tree', hint: 'Ancestors on the left, descendants on the right.' },
  { key: 'ego', label: 'Ego graph', hint: 'Every linked project on rings by link hops from the selected project.' },
  { key: 'outline', label: 'Outline', hint: 'Collapsible text lists of ancestors and descendants.' },
  { key: 'matrix', label: 'Link matrix', hint: 'Parents by children, including links recorded on one side only.' },
];
const DEPTHS = [1, 2, 3, 4, 6, 8];
const VIEW_STORAGE_KEY = 'vista.genealogy.view';

function readStoredView() {
  try {
    const stored = window.localStorage.getItem(VIEW_STORAGE_KEY);
    return GENEALOGY_VIEWS.some((v) => v.key === stored) ? stored : 'vertical';
  } catch {
    return 'vertical';
  }
}

function storeView(view) {
  try { window.localStorage.setItem(VIEW_STORAGE_KEY, view); } catch { /* storage unavailable */ }
}

function useGenealogy(focusId, depth) {
  const [state, setState] = useState({ result: null, error: '', loading: true });
  useEffect(() => {
    if (!focusId) return undefined;
    const controller = new AbortController();
    setState((prev) => ({ ...prev, loading: true, error: '' }));
    fetchProjectGenealogy(focusId, depth, { signal: controller.signal })
      .then((result) => setState({ result, error: '', loading: false }))
      .catch((error) => {
        if (controller.signal.aborted) return;
        setState({ result: null, error: error.message || 'Could not load the project genealogy.', loading: false });
      });
    return () => controller.abort();
  }, [focusId, depth]);
  return state;
}

function Legend() {
  return (
    <ul className="genealogy-legend" aria-label="Legend">
      {Object.entries(RELATIONS).map(([key, { label }]) => (
        <li key={key} className={`genealogy-rel-${key}`}><span className="genealogy-swatch" aria-hidden="true" />{label}</li>
      ))}
      <li><span className="genealogy-legend-line" aria-hidden="true" />Link</li>
      <li><span className="genealogy-legend-line genealogy-legend-dashed" aria-hidden="true" />Recorded on one side only</li>
      <li><span className="genealogy-legend-more" aria-hidden="true">+n</span>Links beyond the depth</li>
    </ul>
  );
}

// Project Data > Genealogy: the parent / child project links drawn five ways.
export default function GenealogyTab({ projectId, projectName }) {
  const [view, setView] = useState(readStoredView);
  const [focusId, setFocusId] = useState(String(projectId));
  const [depth, setDepth] = useState(3);
  const [selectedId, setSelectedId] = useState(String(projectId));
  const [knownProjects, setKnownProjects] = useState(() => new Map([[String(projectId), projectName || 'This project']]));
  const { result, error, loading } = useGenealogy(focusId, depth);
  const model = useMemo(() => (result ? buildGenealogyModel(result, focusId) : null), [result, focusId]);

  useEffect(() => {
    setFocusId(String(projectId));
    setSelectedId(String(projectId));
  }, [projectId]);

  useEffect(() => {
    if (!result) return;
    setKnownProjects((prev) => {
      const next = new Map(prev);
      result.nodes.filter((n) => n.status === 'ok').forEach((n) => next.set(n.id, n.name));
      return next;
    });
    setSelectedId((prev) => (result.nodes.some((n) => n.id === prev) ? prev : result.root_id));
  }, [result]);

  const chooseView = (key) => { setView(key); storeView(key); };
  const centerOn = (id) => { setFocusId(id); setSelectedId(id); };
  const projectOptions = [...knownProjects.entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  const activeView = GENEALOGY_VIEWS.find((v) => v.key === view);
  const viewProps = { model, selectedId, onSelect: setSelectedId };

  return (
    <div className="project-data-tab-panel genealogy-tab" role="tabpanel" aria-label="Genealogy">
      <div className="genealogy-toolbar">
        <div className="genealogy-views" role="radiogroup" aria-label="Visualization">
          {GENEALOGY_VIEWS.map((v) => (
            <button
              key={v.key}
              type="button"
              role="radio"
              aria-checked={view === v.key}
              className={`genealogy-view-button ${view === v.key ? 'active' : ''}`}
              onClick={() => chooseView(v.key)}
              title={v.hint}
            >
              {v.label}
            </button>
          ))}
        </div>
        <label className="genealogy-control">
          <span>Center on</span>
          <select value={focusId} onChange={(e) => centerOn(e.target.value)}>
            {projectOptions.map(([id, name]) => (
              <option key={id} value={id}>{name}{id === String(projectId) ? ' (this project)' : ''}</option>
            ))}
          </select>
        </label>
        <label className="genealogy-control">
          <span>Depth</span>
          <select value={depth} onChange={(e) => setDepth(Number(e.target.value))}>
            {DEPTHS.map((d) => <option key={d} value={d}>{d} {d === 1 ? 'link' : 'links'}</option>)}
          </select>
        </label>
      </div>
      <p className="muted genealogy-hint">{activeView.hint} Select a project to see its details.</p>
      <Legend />

      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {loading && !model && <p className="loading-text" role="status">Loading genealogy...</p>}
      {model && (
        <>
          {result.truncated && (
            <div className="alert alert-warning" role="status">
              The genealogy is larger than can be shown at once; only the nearest {result.nodes.length} projects are drawn. Lower the depth or center on another project.
            </div>
          )}
          {model.oneSidedCount > 0 && (
            <div className="alert alert-warning" role="status">
              {model.oneSidedCount} {model.oneSidedCount === 1 ? 'link is' : 'links are'} recorded on one project only (dashed).
              Link the projects again in Metadata Manager, Project metadata, to repair {model.oneSidedCount === 1 ? 'it' : 'them'}.
            </div>
          )}
          {model.edges.length === 0 && (
            <p className="muted genealogy-empty" role="status">
              {nodeLabel(model.nodes.get(model.focusId))} has no parent or child projects yet. Add links in Metadata Manager under Project metadata.
            </p>
          )}
          <div className={`genealogy-body ${loading ? 'genealogy-refreshing' : ''}`} aria-busy={loading}>
            <div className="genealogy-view">
              {view === 'vertical' && <TreeView {...viewProps} orientation="vertical" />}
              {view === 'horizontal' && <TreeView {...viewProps} orientation="horizontal" />}
              {view === 'ego' && <EgoView {...viewProps} />}
              {view === 'outline' && <OutlineView {...viewProps} />}
              {view === 'matrix' && <MatrixView {...viewProps} />}
            </div>
            <GenealogyDetails
              model={model}
              selectedId={selectedId}
              currentProjectId={String(projectId)}
              onCenter={centerOn}
              onSelect={setSelectedId}
            />
          </div>
        </>
      )}
    </div>
  );
}
