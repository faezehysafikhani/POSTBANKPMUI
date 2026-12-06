import { api, query } from '../api';

/** Read-only view of one thing's approval requests, as started (the instance's own steps), from the project-scoped endpoint. */
export interface BackendApprovalStep { order: number; title: string; approverName: string | null; state: 'approved' | 'rejected' | 'current' | 'waiting' | 'cancelled'; receivedAtUtc: string | null }
export interface BackendApprovalDecision { stepOrder: number; result: 'approved' | 'rejected'; actorName: string | null; onBehalfOfName: string | null; comment: string | null; decidedAtUtc: string }
export interface BackendApprovalRequest {
  instanceId: string; status: 'InProgress' | 'Approved' | 'Rejected' | 'Withdrawn'; totalSteps: number; currentStepOrder: number;
  submittedByName: string | null; submittedAtUtc: string | null; workflowScope: string | null; isLatest: boolean;
  steps: BackendApprovalStep[]; decisions: BackendApprovalDecision[];
}
export interface BackendApprovalStatus { projectId: string; subjectType: string; subjectId: string; requests: BackendApprovalRequest[] }

/** A failed status read: what to tell the person (never the backend's own text) and whether trying again could help. */
export class ApprovalStatusError extends Error {
  constructor(message: string, readonly retryable: boolean, readonly status: number) { super(message); }
}

/** The message and retry rule for each way the read can fail. A 404 from the route itself (no body of ours) is not "this item was not found". */
export const approvalStatusErrorOf = (status: number, code: string): ApprovalStatusError => {
  if (status === 0 || code === 'timeout' || code === 'network') return new ApprovalStatusError('ارتباط با سرور برقرار نشد. اتصال را بررسی کنید و دوباره تلاش کنید.', true, status);
  if (status === 401) return new ApprovalStatusError('نشست شما به پایان رسیده است. دوباره وارد شوید.', false, status);
  if (status === 403) return new ApprovalStatusError('مجوز مشاهده وضعیت تأیید این مورد را ندارید.', false, status);
  if (status === 404 && code.startsWith('http.')) return new ApprovalStatusError('سرویس وضعیت تأیید روی سرور در دسترس نیست؛ نسخهٔ سرور را به‌روزرسانی کنید.', false, status);
  if (status === 404) return new ApprovalStatusError('درخواست تأییدی برای این مورد یافت نشد یا اجازهٔ مشاهدهٔ آن را ندارید.', false, status);
  if (status >= 500) return new ApprovalStatusError('خطایی در سرور رخ داد. کمی بعد دوباره تلاش کنید.', true, status);
  return new ApprovalStatusError('دریافت وضعیت تأیید انجام نشد.', true, status);
};

export const approvalStatusApi = {
  /** `refresh` skips any shared/kept answer (the "refresh" button); the first read of an opened window may share one already on its way. */
  get: async (projectId: string, subjectType: string, subjectId: string, refresh = false): Promise<BackendApprovalStatus> => {
    const result = await api.get<BackendApprovalStatus>(
      `/api/integrations/project-workflow/projects/${projectId}/approval-status${query({ subjectType, subjectId })}`, refresh ? { force: true } : undefined);
    if (!result.ok) {
      // Diagnostics go to the console (the app's own log); the screen gets the plain Persian text.
      console.warn('[approval-status]', result.error.status, result.error.code, { projectId, subjectType, subjectId });
      throw approvalStatusErrorOf(result.error.status, result.error.code);
    }
    return result.value;
  },
};

/** The approval centre: which of the projects it can see have an approval running (so only those are read in detail). */
export const pendingApprovalProjectsApi = {
  which: (projectIds: string[]) =>
    api.post<string[]>('/api/integrations/project-workflow/approval-center/pending-projects', { projectIds })
};

/** One line of the approval centre, complete: nothing else has to be asked to print it. */
export interface BackendApprovalCenterItem {
  instanceId: string; subjectType: string; subjectId: string; projectId: string; projectName: string; projectType: string; title: string;
  submittedByUserId: string | null; submittedByName: string | null; submittedAtUtc: string | null;
  currentStepOrder: number; totalSteps: number; currentStepName: string | null; currentApproverUserId: string | null; canDecide: boolean;
}
/** The list, and which kinds it could not describe yet (their projects / the actions still have to be read by the screen). */
export interface BackendApprovalCenterItems { items: BackendApprovalCenterItem[]; detailProjectIds: string[]; needsActions: boolean }

/** The whole approval centre in ONE request. */
export const approvalCenterItemsApi = {
  list: (refresh = false) => api.get<BackendApprovalCenterItems>('/api/integrations/project-workflow/approval-center/items', refresh ? { force: true } : undefined)
};
