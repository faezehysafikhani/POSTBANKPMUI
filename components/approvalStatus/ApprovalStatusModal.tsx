import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { approvalStatusApi, type BackendApprovalRequest, type BackendApprovalStatus } from '../../services/backend/approvalStatus';
import { formatDateTime, toPersianDigits } from '../../utils';
import { buildHistory, currentStepLabel, pickRequest, STATUS_FA, STEP_STATE_FA, STEP_STATE_ICON, type StepState } from './model';
import './approvalStatus.css';

export interface ApprovalStatusContext {
  projectId: string;
  /** The workflow subject kind and the real id of the thing under approval (the project itself for the charter, the revision for the schedule). */
  subjectType: string;
  subjectId: string;
  /** Shown in the title: «وضعیت تأیید: <subject>». */
  subjectTitle: string;
  /** Extra facts about the thing under approval (label, value), shown first in the summary - e.g. the progress figures of a report. */
  details?: { label: string; value: string }[];
}

const when = (value: string | null | undefined) => (value ? formatDateTime(value, 'fa') : '—');

export const WorkflowSteps = ({ request }: { request: BackendApprovalRequest }) => (
  <ol className="aps-steps" aria-label="مراحل گردش کار">
    {request.steps.map((step, i) => (
      <li key={step.order} className={`aps-step aps-${step.state}`}>
        <span className="aps-step-dot"><span className="material-symbols-outlined" aria-hidden="true">{STEP_STATE_ICON[step.state as StepState]}</span></span>
        <span className="aps-step-title">{step.title}</span>
        <span className="aps-step-state">{STEP_STATE_FA[step.state as StepState]}</span>
        {i < request.steps.length - 1 && <span className="aps-step-line" aria-hidden="true" />}
      </li>
    ))}
  </ol>
);

export const WorkflowApproversTable = ({ request }: { request: BackendApprovalRequest }) => (
  <div className="aps-table-wrap">
    <table className="aps-table">
      <thead><tr><th>#</th><th>عنوان مرحله</th><th>تأییدکننده</th><th>وضعیت</th><th>زمان دریافت</th><th>زمان اقدام</th><th>توضیح / دلیل</th></tr></thead>
      <tbody>
        {request.steps.map(step => {
          const decision = [...request.decisions].reverse().find(d => d.stepOrder === step.order);
          return (
            <tr key={step.order}>
              <td>{toPersianDigits(step.order)}</td>
              <td>{step.title}</td>
              <td>{decision?.onBehalfOfName ? `${decision.actorName ?? '—'} (به نمایندگی از ${decision.onBehalfOfName})` : (decision?.actorName ?? step.approverName ?? '—')}</td>
              <td><span className={`aps-badge aps-${step.state}`}><span className="material-symbols-outlined" aria-hidden="true">{STEP_STATE_ICON[step.state as StepState]}</span>{STEP_STATE_FA[step.state as StepState]}</span></td>
              <td>{when(step.receivedAtUtc)}</td>
              <td>{when(decision?.decidedAtUtc)}</td>
              <td>{decision?.comment || '—'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  </div>
);

export const WorkflowHistoryTimeline = ({ request }: { request: BackendApprovalRequest }) => {
  const events = buildHistory(request);
  if (events.length === 0) return <p className="aps-empty">رویدادی ثبت نشده است.</p>;
  return (
    <ul className="aps-timeline">
      {events.map(event => (
        <li key={event.key} className={`aps-event aps-ev-${event.kind}`}>
          <span className="aps-event-dot" aria-hidden="true" />
          <div>
            <strong>{event.title}</strong>
            <div className="aps-event-meta">{[event.actor, event.at ? when(event.at) : null].filter(Boolean).join(' · ')}</div>
            {event.note && <div className="aps-event-note">{event.note}</div>}
          </div>
        </li>
      ))}
    </ul>
  );
};

/**
 * View-only window on a thing's approval request. The data is read when the window opens (and on "refresh"), in one call; a late answer
 * of an earlier context is ignored. Nothing here saves, sends, approves or rejects.
 */
export const ApprovalStatusModal = ({ context, onClose }: { context: ApprovalStatusContext; onClose: () => void }) => {
  const [data, setData] = useState<BackendApprovalStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retryable, setRetryable] = useState(true);
  const [loading, setLoading] = useState(true);
  const [chosen, setChosen] = useState<string | null>(null);
  const ticket = useRef(0);
  const { projectId, subjectType, subjectId } = context;

  const load = useCallback(async (refresh = false) => {
    const mine = ++ticket.current;
    setLoading(true); setError(null);
    try {
      const result = await approvalStatusApi.get(projectId, subjectType, subjectId, refresh);
      if (mine !== ticket.current) return;
      setData(result);
    } catch (e: any) {
      if (mine !== ticket.current) return;
      setData(null); setError(e?.message || 'دریافت وضعیت تأیید انجام نشد.'); setRetryable(e?.retryable !== false);
    } finally {
      if (mine === ticket.current) setLoading(false);
    }
  }, [projectId, subjectType, subjectId]);

  useEffect(() => { setData(null); setChosen(null); void load(); return () => { ticket.current++; }; }, [load]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const request = pickRequest(data, chosen);
  const step = request ? currentStepLabel(request) : null;
  return createPortal(
    <div className="modal-overlay aps-overlay" onClick={onClose}>
      <div className="modal-content aps-modal" dir="rtl" role="dialog" aria-modal="true" onClick={e => e.stopPropagation()} data-testid="approval-status-modal">
        <div className="modal-header">
          <div>
            <h3>وضعیت تأیید: {context.subjectTitle}</h3>
            <p className="aps-sub">مشاهده جزئیات گردش کار، مراحل و وضعیت تأییدکنندگان</p>
          </div>
          <button type="button" className="modal-close-button" onClick={onClose} aria-label="بستن"><span className="material-symbols-outlined">close</span></button>
        </div>
        <div className="modal-body aps-body">
          {loading && !data && <p className="aps-empty" role="status">در حال بارگذاری…</p>}
          {error && <div className="aps-error" role="alert">{error} {retryable && <button type="button" className="action-button" onClick={() => void load(true)}>تلاش مجدد</button>}</div>}
          {!loading && !error && !request && <p className="aps-empty">برای این مورد درخواست تأییدی ثبت نشده است.</p>}
          {request && (<>
            {data && data.requests.length > 1 && (
              <label className="aps-pick">درخواست:{' '}
                <select value={request.instanceId} onChange={e => setChosen(e.target.value)}>
                  {data.requests.map((r, i) => <option key={r.instanceId} value={r.instanceId}>{i === 0 ? 'درخواست جاری' : `درخواست قبلی ${toPersianDigits(i)}`} — {STATUS_FA[r.status]}</option>)}
                </select>
              </label>)}
            <section className="aps-summary" aria-label="خلاصه">
              <div><span>عنوان</span><b>{context.subjectTitle}</b></div>
              {context.details?.map(d => <div key={d.label}><span>{d.label}</span><b>{d.value}</b></div>)}
              <div><span>نوع گردش کار</span><b>{request.workflowScope === 'Project' ? 'اختصاصی پروژه' : 'عمومی'}</b></div>
              <div><span>وضعیت کلی</span><b className={`aps-status aps-st-${request.status}`}>{STATUS_FA[request.status]}</b></div>
              <div><span>ارسال‌کننده</span><b>{request.submittedByName ?? '—'}</b></div>
              <div><span>تاریخ ارسال</span><b>{when(request.submittedAtUtc)}</b></div>
              {step && <div><span>مرحله جاری</span><b>{toPersianDigits(step.order)} از {toPersianDigits(step.total)}</b></div>}
            </section>
            <h4>مراحل گردش کار</h4>
            <WorkflowSteps request={request} />
            <h4>تأییدکنندگان و وضعیت آن‌ها</h4>
            <WorkflowApproversTable request={request} />
            <h4>تاریخچه گردش کار</h4>
            <WorkflowHistoryTimeline request={request} />
          </>)}
        </div>
        <div className="modal-footer">
          <button type="button" className="action-button" onClick={() => void load(true)} disabled={loading}>به‌روزرسانی وضعیت</button>
          <button type="button" className="cancel-btn" onClick={onClose}>بستن</button>
        </div>
      </div>
    </div>, document.body);
};
