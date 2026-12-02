import { api } from '../api';
import type { ActionItem, Project, ProjectApprovalStatus, WorkStatus } from '../../types';
import { BackendApprovalStatus, BackendProjectStatus, BackendProjectType } from './projects';
import { BackendActionStatus } from './actions';

/** One project row of the portfolio page, exactly as `GET /api/portfolio/overview` sends it (only what the page uses). */
export interface BackendPortfolioProject {
  id: string;
  name: string;
  code: string;
  type: number;
  status: number;
  approvalStatus: number;
  startDate: string | null;
  endDate: string | null;
  organizationUnitId: string | null;
  managerUserId: string | null;
  ownerUserId: string | null;
  /** The signed-in user is on this project's team. */
  isTeamMember: boolean;
}

/** One action row of the portfolio page. */
export interface BackendPortfolioAction {
  id: string;
  title: string;
  status: number;
  startDate: string | null;
  endDate: string | null;
  organizationUnitId: string;
  responsibleUserId: string | null;
}

export interface BackendPortfolioOverview {
  projects: BackendPortfolioProject[];
  actions: BackendPortfolioAction[];
}

/** The portfolio page in one call: the projects and actions the user may see (the backend decides which), with only the page's fields. */
export const portfolioApi = {
  overview: () => api.get<BackendPortfolioOverview>('/api/portfolio/overview')
};

/** A portfolio row in the shape the page already draws; `isTeamMember` replaces the full team list the page used to need. */
export type PortfolioProject = Pick<
  Project, 'id' | 'name' | 'code' | 'type' | 'status' | 'approvalStatus' | 'startDate' | 'endDate' | 'owningUnit' | 'projectManagerId' | 'ownerId'
> & { isTeamMember: boolean };

export type PortfolioAction = Pick<ActionItem, 'id' | 'title' | 'status' | 'startDate' | 'endDate' | 'owningUnit' | 'responsibleUserId'>;

export const PROJECT_STATUS: Record<number, WorkStatus> = {
  [BackendProjectStatus.Draft]: 'Planning',
  [BackendProjectStatus.Active]: 'In Progress',
  [BackendProjectStatus.OnHold]: 'On Hold',
  [BackendProjectStatus.Completed]: 'Completed',
  [BackendProjectStatus.Archived]: 'Completed'
};

const APPROVAL: Record<number, ProjectApprovalStatus> = {
  [BackendApprovalStatus.NotSubmitted]: 'Draft',
  [BackendApprovalStatus.PendingApproval]: 'Pending Approval',
  [BackendApprovalStatus.Approved]: 'Approved',
  [BackendApprovalStatus.Rejected]: 'Rejected'
};

export const ACTION_STATUS: Record<number, WorkStatus> = {
  [BackendActionStatus.Planning]: 'Planning',
  [BackendActionStatus['In Progress']]: 'In Progress',
  [BackendActionStatus.Completed]: 'Completed',
  [BackendActionStatus.Cancelled]: 'On Hold',
  [BackendActionStatus['On Hold']]: 'On Hold'
};

const day = (iso: string | null) => (iso ? iso.slice(0, 10) : '');

/** Shape adapters only (backend numbers to the words the page uses, unit ids to the unit paths it groups by). */
export function toPortfolioProject(p: BackendPortfolioProject, unitPathById: Map<string, string>): PortfolioProject {
  return {
    id: p.id,
    name: p.name,
    code: p.code,
    type: p.type === BackendProjectType.Agile ? 'agile' : 'waterfall',
    status: PROJECT_STATUS[p.status] ?? 'Planning',
    approvalStatus: APPROVAL[p.approvalStatus] ?? 'Draft',
    startDate: day(p.startDate),
    endDate: day(p.endDate),
    owningUnit: p.organizationUnitId ? unitPathById.get(p.organizationUnitId) ?? '' : '',
    projectManagerId: p.managerUserId ?? '',
    ownerId: p.ownerUserId ?? '',
    isTeamMember: p.isTeamMember
  } as PortfolioProject;
}

export function toPortfolioAction(a: BackendPortfolioAction, unitPathById: Map<string, string>): PortfolioAction {
  return {
    id: a.id,
    title: a.title,
    status: ACTION_STATUS[a.status] ?? 'Planning',
    startDate: day(a.startDate),
    endDate: day(a.endDate),
    owningUnit: unitPathById.get(a.organizationUnitId) ?? '',
    responsibleUserId: a.responsibleUserId ?? ''
  } as PortfolioAction;
}
