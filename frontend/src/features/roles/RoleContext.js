import React, {
  createContext, useCallback, useContext, useEffect, useMemo, useState,
} from 'react';
import { fetchMyRoles } from '../../api/roles';
import { getSimulatedRole, setSimulatedRole as storeSimulatedRole } from '../../api/simulatedRole';
import { CAP, DEFAULT_CAPABILITIES } from './capabilities';

const RoleContext = createContext(null);
const ProjectGroupContext = createContext(null);

function indexMetagroups(payload) {
  const byGroup = new Map();
  (payload?.metagroups || []).forEach((entry) => {
    byGroup.set(entry.meta_group_id, {
      ...entry,
      capabilities: new Set(entry.capabilities || []),
    });
  });
  return byGroup;
}

// Loads the caller's role in every group from /api/me/roles and reloads it
// whenever the simulated role changes.
export function RoleProvider({ children }) {
  const [payload, setPayload] = useState(null);
  const [status, setStatus] = useState('loading');
  const [simulatedRole, setSimulatedRoleState] = useState(getSimulatedRole());

  const refresh = useCallback(async () => {
    try {
      const next = await fetchMyRoles();
      setPayload(next);
      setStatus('ready');
    } catch (_) {
      // Fall back to the default role; the backend still enforces roles.
      setPayload(null);
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh, simulatedRole]);

  const setSimulatedRole = useCallback((role) => {
    storeSimulatedRole(role);
    setSimulatedRoleState(role || null);
  }, []);

  const value = useMemo(() => {
    const byGroup = indexMetagroups(payload);
    const entryFor = (groupId) => byGroup.get(groupId) || null;
    const capabilitiesFor = (groupId) => entryFor(groupId)?.capabilities || DEFAULT_CAPABILITIES;
    const isActualAdmin = (groupId) => entryFor(groupId)?.actual_role === 'administrator';
    return {
      loaded: status !== 'loading',
      payload,
      roles: payload?.roles || [],
      roleLabels: payload?.role_labels || {},
      simulatedRole,
      setSimulatedRole,
      refresh,
      entryFor,
      capabilitiesFor,
      can: (groupId, capability) => capabilitiesFor(groupId).has(capability),
      isActualAdmin,
      canSimulate: [...byGroup.keys()].some(isActualAdmin),
    };
  }, [payload, refresh, setSimulatedRole, simulatedRole, status]);

  return <RoleContext.Provider value={value}>{children}</RoleContext.Provider>;
}

export function useRoles() {
  return useContext(RoleContext);
}

// Wraps a project's page so leaf components can check the user's
// capabilities in that project's group without prop drilling.
export function ProjectRoleProvider({ groupId, children }) {
  return <ProjectGroupContext.Provider value={groupId || null}>{children}</ProjectGroupContext.Provider>;
}

// Returns the capability set for the current project's group. Outside a
// RoleProvider (isolated component tests) everything is allowed.
export function useProjectCapabilities() {
  const roles = useContext(RoleContext);
  const groupId = useContext(ProjectGroupContext);
  return useMemo(() => {
    if (!roles) return new Set(Object.values(CAP));
    if (!groupId) return DEFAULT_CAPABILITIES;
    return roles.capabilitiesFor(groupId);
  }, [groupId, roles]);
}

export function useProjectCan() {
  const capabilities = useProjectCapabilities();
  return useCallback((capability) => capabilities.has(capability), [capabilities]);
}
