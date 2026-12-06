import React from 'react';
import type { ProgressUpdate } from '../../types';
import { toPersianDigits } from '../../utils';
import { ApprovalStatusButton } from './ApprovalStatusButton';
import type { ApprovalStatusContext } from './ApprovalStatusModal';

export type ReportState = 'none' | 'pending' | 'rejected' | 'approved';

/** The newest progress report of each activity, from the reports the project already carries (no request per row). */
export const latestReportsByActivity = (updates: ProgressUpdate[], projectId?: string): Map<string, ProgressUpdate> => {
  const latest = new Map<string, ProgressUpdate>();
  for (const u of updates) {
    if (!u.activityId || (projectId && u.projectId !== projectId)) continue;
    const seen = latest.get(u.activityId);
    if (!seen || u.submissionDate > seen.submissionDate) latest.set(u.activityId, u);
  }
  return latest;
};

export const reportStateOf = (report: ProgressUpdate | undefined | null): ReportState =>
  !report ? 'none' : report.status === 'Pending Approval' ? 'pending' : report.status === 'Rejected' ? 'rejected' : 'approved';

export const REPORT_STATE_FA: Record<ReportState, string> = { none: 'گزارشی ثبت نشده', pending: 'در انتظار تأیید', rejected: 'رد شده', approved: 'تأیید نهایی' };

const pct = (v?: number | null) => (v === undefined || v === null ? '—' : `${toPersianDigits(Math.round(v * 100) / 100)}٪`);

/** What the shared status window prints about one report besides its steps: the figures, the comment, the reason of a refusal. */
export const reportContext = (
  report: ProgressUpdate, info: { projectId: string; projectName?: string; activityName: string; responsibleName?: string | null }
): ApprovalStatusContext => ({
  projectId: info.projectId,
  subjectType: 'ActivityProgress',
  subjectId: report.id,
  subjectTitle: `تأیید پیشرفت واقعی فعالیت ${info.activityName}${info.projectName ? ` — پروژه ${info.projectName}` : ''}`,
  details: [
    ...(info.projectName ? [{ label: 'پروژه', value: info.projectName }] : []),
    { label: 'فعالیت', value: info.activityName },
    { label: 'مسئول فعالیت', value: info.responsibleName || '—' },
    { label: 'پیشرفت رسمی هنگام ارسال', value: pct(report.officialProgressAtSubmission) },
    { label: 'پیشرفت ارسال‌شده', value: pct(report.submittedProgress) },
    ...(report.submissionComment ? [{ label: 'توضیح ارسال‌کننده', value: report.submissionComment }] : []),
    ...(report.status === 'Rejected' && report.reviewComment ? [{ label: 'دلیل رد', value: report.reviewComment }] : [])
  ]
});

/**
 * The per-activity «وضعیت تأیید» button. Hidden when the activity has no report that entered the workflow (a progress applied directly
 * has no request to show). The window itself reads the real workflow only when it is opened.
 */
export const ProgressReportStatusButton = ({ report, projectId, projectName, activityName, responsibleName, buttonClassName = 'action-icon' }: {
  report: ProgressUpdate | undefined | null; projectId: string; projectName?: string; activityName: string; responsibleName?: string | null; buttonClassName?: string;
}) => {
  if (!report || !report.hasWorkflow) return null;
  const state = reportStateOf(report);
  return (
    <span className={`prs-status prs-${state}`} title={REPORT_STATE_FA[state]} style={{ display: 'inline-flex', alignItems: 'center' }}>
      <ApprovalStatusButton context={reportContext(report, { projectId, projectName, activityName, responsibleName })} className={buttonClassName} compact />
    </span>
  );
};
