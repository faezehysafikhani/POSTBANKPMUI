import { api, type ApiResult } from '../api';

/**
 * Project roles: what the owner, the manager and a team member may do inside a project. The organisation has a default
 * template for each role; a project may differ from it, and the project's own setting wins. The backend decides every
 * request itself - this only edits the settings and hides what would be refused.
 */
export interface BackendProjectPermissionInfo {
  name: string;
  module: string;
  description: string;
  /** The "responsible for the activity" role has a cell for this permission (it has cells only for these). */
  appliesToResponsible?: boolean;
}

export interface BackendRoleTemplate {
  key: string;
  title: string;
  permissionNames: string[];
  isCustomized: boolean;
}

export interface BackendTemplates {
  permissions: BackendProjectPermissionInfo[];
  roles: BackendRoleTemplate[];
}

export interface BackendPermissionCell {
  name: string;
  granted: boolean;
  templateGranted: boolean;
  overridden: boolean;
}

export interface BackendProjectRoleAccess {
  key: string;
  title: string;
  permissions: BackendPermissionCell[];
  overrideCount: number;
}

export interface BackendProjectAccessMatrix {
  projectId: string;
  permissions: BackendProjectPermissionInfo[];
  roles: BackendProjectRoleAccess[];
}

const base = '/api/project-management/access';

export const projectAccessApi = {
  templates: () => api.get<BackendTemplates>(`${base}/templates`),
  saveTemplate: (roleKey: string, permissionNames: string[]) => api.put<BackendRoleTemplate>(`${base}/templates/${roleKey}`, { permissionNames }),
  project: (projectId: string) => api.get<BackendProjectAccessMatrix>(`${base}/projects/${projectId}`),
  /** The whole desired state of the role's cells in this project; only real differences from the template are kept. */
  saveOverrides: (projectId: string, roleKey: string, cells: { permissionName: string; granted: boolean }[]) =>
    api.put<BackendProjectRoleAccess>(`${base}/projects/${projectId}/roles/${roleKey}/overrides`, { cells }),
  resetRole: (projectId: string, roleKey: string) => api.delete<BackendProjectRoleAccess>(`${base}/projects/${projectId}/roles/${roleKey}/overrides`),
  resetProject: (projectId: string) => api.delete<void>(`${base}/projects/${projectId}/overrides`),
  /** What the signed-in user may do in the project (the project-scoped permissions they hold there). */
  mine: async (projectId: string): Promise<ApiResult<string[]>> => {
    // Ask once (cached) whether project roles exist at all, instead of probing a per-project route and reading its 404 as "off".
    const feature = await api.get<{ enabled: boolean }>(`${base}/feature`);
    if (feature.ok && feature.value && !feature.value.enabled) {
      return { ok: false, error: { status: 404, code: 'project_access.disabled', message: 'Project roles are switched off.' } };
    }
    return api.get<string[]>(`${base}/projects/${projectId}/me`);
  }
};

/** The backend answers 404 for these routes while project roles are switched off (Features:ProjectAccess:Enabled). */
export const isProjectAccessOff = (error?: { status: number }): boolean => error?.status === 404;
