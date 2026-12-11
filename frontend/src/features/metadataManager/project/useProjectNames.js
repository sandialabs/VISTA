import { useEffect, useState } from 'react';
import { fetchProjects } from '../../../api/projects';

/** Projects the user can see (for the link picker and to name linked IDs). */
export default function useProjectNames() {
  const [state, setState] = useState({ projects: [], error: '' });
  useEffect(() => {
    let active = true;
    fetchProjects({ includeArchived: true })
      .then((rows) => {
        if (!active) return;
        const projects = (Array.isArray(rows) ? rows : [])
          .map((row) => ({ id: String(row.id), name: row.name, archived: Boolean(row.is_archived || row.effective_archived), group: row.meta_group_id }))
          .sort((a, b) => a.name.localeCompare(b.name));
        setState({ projects, error: '' });
      })
      .catch((error) => { if (active) setState({ projects: [], error: error.message || 'Could not load projects.' }); });
    return () => { active = false; };
  }, []);
  const names = new Map(state.projects.map((project) => [project.id, project.name]));
  const nameOf = (id) => names.get(String(id)) || `${id} (not available)`;
  return { ...state, nameOf };
}
