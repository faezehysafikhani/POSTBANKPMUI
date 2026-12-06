import { api } from '../api';
import type { ActionItem, EnrichedKanbanTask, EnrichedTask, KanbanStatus, TaskPriority, WorkStatus } from '../../types';

/** One row of the task centre, complete: names, dates and states are already on it, nothing is asked per row. */
export interface BackendTaskCenterItem {
  id: string;
  source: 'waterfall' | 'agile' | 'action' | 'risk_response';
  subjectId: string;
  projectId: string | null;
  projectName: string | null;
  title: string;
  parentName: string | null;
  startDate: string | null;
  endDate: string | null;
  approverUserId: string | null;
  approverName: string | null;
  status: string | null;
  isPending: boolean;
  progress: number | null;
  priority: string | null;
  description: string | null;
  riskId: string | null;
  needsAttention: boolean;
  delegatedToMe: boolean;
  weight?: number | null;
  plannedProgress?: number | null;
  /** The newest progress report of the activity (waterfall rows only). */
  report?: BackendTaskCenterReport | null;
  /** The activity's status, decided by the backend (Assigned / PendingApproval / Approved / Rejected). */
  activityStatus?: string | null;
}

export interface BackendTaskCenterReport {
  id: string; submittedProgress: number; status: 'PendingApproval' | 'Approved' | 'Rejected' | string;
  comment: string | null; rejectionReason: string | null; submittedAtUtc: string; decidedAtUtc: string | null;
}

/** The whole task centre in one answer. */
export interface BackendTaskCenter {
  items: BackendTaskCenterItem[];
  totalCount: number;
  pendingCount: number;
  attentionCount: number;
}

/** The whole task centre in ONE request (the menu's number comes with it). */
export const taskCenterApi = {
  list: (refresh = false) => api.get<BackendTaskCenter>('/api/project-management/task-center', refresh ? { force: true } : undefined)
};

// ------------------------------------------------------------------------------------------------- the row as the screen's forms use it

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : undefined);

/** The backend's column names -> the Kanban words the screen uses (an item under review is still being worked on). */
const KANBAN: Record<string, KanbanStatus> = { ToDo: 'To-Do', InProgress: 'Doing', UnderReview: 'Doing', Done: 'Done' };
const PRIORITY: Record<string, TaskPriority> = { Low: 'Low', Medium: 'Medium', High: 'High', Critical: 'High' };
/** An action's backend status -> the work statuses the screen uses (cancelled reads as on hold, as everywhere else). */
const ACTION: Record<string, WorkStatus> = { Open: 'Planning', InProgress: 'In Progress', Completed: 'Completed', Cancelled: 'On Hold', OnHold: 'On Hold' };
const RESPONSE: Record<string, WorkStatus> = { Planning: 'Planning', InProgress: 'In Progress', OnHold: 'On Hold', Completed: 'Completed' };

export const uiKanbanStatusOf = (status: string | null): KanbanStatus => KANBAN[status ?? ''] ?? 'To-Do';
export const uiActionStatusOf = (status: string | null): WorkStatus => ACTION[status ?? ''] ?? 'Planning';
export const uiResponseStatusOf = (status: string | null): WorkStatus => RESPONSE[status ?? ''] ?? 'Planning';

/** An activity the way the progress form reads it. */
export const toEnrichedActivity = (item: BackendTaskCenterItem): EnrichedTask => ({
  id: item.subjectId,
  name: item.title,
  projectId: item.projectId ?? '',
  projectName: item.projectName ?? '',
  parentActivityName: item.parentName ?? '-',
  approverName: item.approverName ?? 'N/A',
  submissionStatus: item.isPending ? 'Pending Approval' : item.report?.status === 'Rejected' ? 'Rejected' : 'Unsubmitted',
  weight: item.weight ?? 0,
  plannedProgress: item.plannedProgress ?? 0,
  report: item.report ?? null,
  activityStatus: item.activityStatus ?? null,
  startDate: day(item.startDate) ?? '',
  endDate: day(item.endDate) ?? '',
  actualProgress: item.progress ?? 0,
  assignedToId: undefined
} as unknown as EnrichedTask);

/** An agile task the way the status form reads it. */
export const toEnrichedTask = (item: BackendTaskCenterItem): EnrichedKanbanTask => ({
  id: item.subjectId,
  description: item.title,
  dueDate: day(item.endDate) ?? '',
  priority: PRIORITY[item.priority ?? ''] ?? 'Medium',
  status: uiKanbanStatusOf(item.status),
  projectId: item.projectId ?? '',
  projectName: item.projectName ?? '',
  approverName: item.approverName ?? 'N/A',
  submissionStatus: item.isPending ? 'Pending Approval' : 'Unsubmitted'
} as unknown as EnrichedKanbanTask);

/** An action (or a risk response) the way the status form reads it. */
export const toRowAction = (item: BackendTaskCenterItem, responsibleUserId: string): ActionItem & { isPending: boolean } => ({
  id: item.subjectId,
  title: item.title,
  projectId: item.projectId ?? undefined,
  startDate: day(item.startDate),
  endDate: day(item.endDate),
  status: uiActionStatusOf(item.status),
  responsibleUserId,
  isPending: item.isPending
} as unknown as ActionItem & { isPending: boolean });
