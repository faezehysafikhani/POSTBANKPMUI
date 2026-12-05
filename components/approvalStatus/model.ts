import type { BackendApprovalRequest, BackendApprovalStatus } from '../../services/backend/approvalStatus';

/** What the approval-status window shows, derived only from the recorded request: nothing is invented. */
export type StepState = 'approved' | 'rejected' | 'current' | 'waiting' | 'cancelled';
export type RequestStatus = BackendApprovalRequest['status'];

export const STATUS_FA: Record<RequestStatus, string> = {
  InProgress: 'در جریان تأیید', Approved: 'تأیید نهایی شده', Rejected: 'رد شده', Withdrawn: 'لغو شده'
};
export const STEP_STATE_FA: Record<StepState, string> = {
  approved: 'تأیید شده', rejected: 'رد شده', current: 'در انتظار اقدام', waiting: 'در انتظار نوبت', cancelled: 'لغو شده'
};
export const STEP_STATE_ICON: Record<StepState, string> = {
  approved: 'check_circle', rejected: 'cancel', current: 'hourglass_top', waiting: 'schedule', cancelled: 'block'
};

export interface HistoryEvent { key: string; kind: 'submitted' | 'approved' | 'rejected' | 'final' | 'cancelled'; title: string; actor: string | null; at: string | null; note: string | null }

/** The request the window opens on: the newest (an older one, e.g. before a rejection, is only reachable on purpose). */
export function pickRequest(status: BackendApprovalStatus | null, instanceId?: string | null): BackendApprovalRequest | null {
  if (!status || status.requests.length === 0) return null;
  return status.requests.find(r => r.instanceId === instanceId) ?? status.requests[0];
}

/** "Step N of M": the approver steps only; null once nothing is waiting any more. */
export function currentStepLabel(request: BackendApprovalRequest): { order: number; total: number } | null {
  return request.status === 'InProgress' ? { order: request.currentStepOrder, total: request.totalSteps } : null;
}

/** Only events that were recorded: the submission, every decision (with delegation), and the final outcome of this very request. */
export function buildHistory(request: BackendApprovalRequest): HistoryEvent[] {
  const titleOf = (order: number) => request.steps.find(s => s.order === order)?.title ?? `مرحله ${order}`;
  const events: HistoryEvent[] = [];
  if (request.submittedAtUtc) events.push({ key: 'submitted', kind: 'submitted', title: 'ارسال برای تأیید', actor: request.submittedByName, at: request.submittedAtUtc, note: null });
  const decisions = [...request.decisions].sort((a, b) => a.decidedAtUtc.localeCompare(b.decidedAtUtc));
  decisions.forEach((d, i) => events.push({
    key: `decision-${i}`, kind: d.result,
    title: `${d.result === 'approved' ? 'تأیید' : 'رد'} مرحله «${titleOf(d.stepOrder)}»`,
    actor: d.onBehalfOfName ? `${d.actorName ?? '—'} (به نمایندگی از ${d.onBehalfOfName})` : d.actorName,
    at: d.decidedAtUtc, note: d.comment
  }));
  const last = decisions[decisions.length - 1];
  if (request.status === 'Approved' && last) events.push({ key: 'final', kind: 'final', title: 'تأیید نهایی', actor: null, at: last.decidedAtUtc, note: null });
  if (request.status === 'Withdrawn') events.push({ key: 'cancelled', kind: 'cancelled', title: 'لغو درخواست', actor: null, at: null, note: null });
  return events;
}
