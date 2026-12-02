import { api } from '../api';
import type { ReadOptions } from '../readCache';
import { PROJECT_STATUS, ACTION_STATUS } from './portfolio';
import type { WorkStatus } from '../../types';

/**
 * The management dashboard's data: one small call per part of the page (`/api/project-management/dashboard/...`). The backend counts,
 * groups and filters by day in the database within what the user may see; nothing here is a project list, and no project or action is
 * loaded to draw the cards, the chart or the calendar.
 */

export interface BackendDashboardSummary {
  totalProjects: number;
  totalActions: number;
  activeProjects: number;
  activeProjectsPercent: number;
  openActions: number;
}

/** InProgress, Planning, Completed or OnHold: the chart's own categories. */
export interface BackendDashboardCharts {
  projectsByStatus: { status: string; count: number }[];
}

/** The cards and the chart in one answer: one request, one count of the visible projects by status. */
export interface BackendDashboardOverview {
  summary: BackendDashboardSummary;
  charts: BackendDashboardCharts;
}

export interface BackendAgendaProject { id: string; name: string; status: number; startDate: string | null; endDate: string | null }
export interface BackendAgendaAction { id: string; title: string; status: number; startDate: string | null; endDate: string | null }
export interface BackendDailyAgenda {
  /** The day the answer is for (yyyy-MM-dd): an answer for another day is never shown. */
  date: string;
  projectCount: number;
  actionCount: number;
  projects: BackendAgendaProject[];
  actions: BackendAgendaAction[];
}

const base = '/api/project-management/dashboard';

export const dashboardApi = {
  /** What the page asks: the cards and the chart together (the two calls below remain for a screen that needs only one of them). */
  overview: (options?: ReadOptions) => api.get<BackendDashboardOverview>(`${base}/overview`, options),
  summary: (options?: ReadOptions) => api.get<BackendDashboardSummary>(`${base}/summary`, options),
  charts: (options?: ReadOptions) => api.get<BackendDashboardCharts>(`${base}/charts`, options),
  /** The projects and actions that run on `day` (yyyy-MM-dd, the civil day as the calendar shows it). */
  dailyAgenda: (day: string, options?: ReadOptions) => api.get<BackendDailyAgenda>(`${base}/daily-agenda?date=${encodeURIComponent(day)}`, options)
};

/** What the day panel draws for a project or an action, with the status as the screens name it. */
export interface AgendaItem { id: string; title: string; status: WorkStatus | string; startDate: string | null; endDate: string | null }

/**
 * `projectCount` / `actionCount` are the true numbers for the day; the lists hold at most what the backend sends (the newest ones), so
 * a day with more than that shows `projectCount > projects.length`.
 */
export interface DailyAgenda { date: string; projectCount: number; actionCount: number; projects: AgendaItem[]; actions: AgendaItem[] }

/** Shape adapter only: backend numbers become the status words the page already labels. */
export function toDailyAgenda(agenda: BackendDailyAgenda): DailyAgenda {
  return {
    date: agenda.date,
    projectCount: agenda.projectCount,
    actionCount: agenda.actionCount,
    projects: agenda.projects.map(p => ({ id: p.id, title: p.name, status: PROJECT_STATUS[p.status] ?? 'Planning', startDate: p.startDate, endDate: p.endDate })),
    actions: agenda.actions.map(a => ({ id: a.id, title: a.title, status: ACTION_STATUS[a.status] ?? 'Planning', startDate: a.startDate, endDate: a.endDate }))
  };
}
