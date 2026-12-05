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

export const approvalStatusApi = {
  /** `refresh` skips any shared/kept answer (the "refresh" button); the first read of an opened window may share one already on its way. */
  get: async (projectId: string, subjectType: string, subjectId: string, refresh = false): Promise<BackendApprovalStatus> => {
    const result = await api.get<BackendApprovalStatus>(
      `/api/integrations/project-workflow/projects/${projectId}/approval-status${query({ subjectType, subjectId })}`, refresh ? { force: true } : undefined);
    if (!result.ok) throw new Error(result.error.status === 404 ? 'این مورد برای این پروژه یافت نشد.' : result.error.message);
    return result.value;
  },
};
