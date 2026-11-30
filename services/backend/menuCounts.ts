import { api } from '../api';

/**
 * The red numbers on the menu, each asked for on its own small call when a page loads (and after a change), so a refresh never has to
 * read every project just to count. What counts is the backend's rule:
 * - approvals: what is waiting for the signed-in user (an administrator: every approval still in progress);
 * - portfolio: approved projects the user may see that are past their end date and not completed;
 * - task centre: the user's new or overdue activities, tasks and actions with nothing waiting for approval.
 */
export const menuCountsApi = {
  approvals: () => api.get<{ count: number }>('/api/workflow/approval-center/count'),
  portfolio: () => api.get<{ overdueProjects: number }>('/api/portfolio/counts'),
  taskCenter: () => api.get<{ count: number }>('/api/project-management/task-center/count')
};
