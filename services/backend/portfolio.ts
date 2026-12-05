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
  /** The words the page prints, sent with the row (so it needs neither the unit tree nor the user list). */
  unitPath?: string | null;
  managerLabel?: string | null;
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
  unitPath?: string | null;
  responsibleLabel?: string | null;
}

export interface BackendPortfolioOverview {
  projects: BackendPortfolioProject[];
  actions: BackendPortfolioAction[];
}

/** The portfolio page in one call: the projects and actions the user may see (the backend decides which), with only the page's fields. */
export const portfolioApi = {
  overview: () => api.get<BackendPortfolioOverview>('/api/portfolio/overview', { force: true })
};

/** A portfolio row in the shape the page already draws; `isTeamMember` replaces the full team list the page used to need. */
export type PortfolioProject = Pick<
  Project, 'id' | 'name' | 'code' | 'type' | 'status' | 'approvalStatus' | 'startDate' | 'endDate' | 'owningUnit' | 'projectManagerId' | 'ownerId'
> & { isTeamMember: boolean; managerLabel: string };

export type PortfolioAction = Pick<ActionItem, 'id' | 'title' | 'status' | 'startDate' | 'endDate' | 'owningUnit' | 'responsibleUserId'> & { responsibleLabel: string };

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

/** Shape adapters only (backend numbers to the words the page uses; the unit path and the person's label come with the row). */
export function toPortfolioProject(p: BackendPortfolioProject): PortfolioProject {
  return {
    id: p.id,
    name: p.name,
    code: p.code,
    type: p.type === BackendProjectType.Agile ? 'agile' : 'waterfall',
    status: PROJECT_STATUS[p.status] ?? 'Planning',
    approvalStatus: APPROVAL[p.approvalStatus] ?? 'Draft',
    startDate: day(p.startDate),
    endDate: day(p.endDate),
    owningUnit: p.unitPath ?? '',
    managerLabel: p.managerLabel ?? '',
    projectManagerId: p.managerUserId ?? '',
    ownerId: p.ownerUserId ?? '',
    isTeamMember: p.isTeamMember
  } as PortfolioProject;
}

export function toPortfolioAction(a: BackendPortfolioAction): PortfolioAction {
  return {
    id: a.id,
    title: a.title,
    status: ACTION_STATUS[a.status] ?? 'Planning',
    startDate: day(a.startDate),
    endDate: day(a.endDate),
    owningUnit: a.unitPath ?? '',
    responsibleLabel: a.responsibleLabel ?? '',
    responsibleUserId: a.responsibleUserId ?? ''
  } as PortfolioAction;
}
