import React, { useEffect, useMemo, useState } from 'react';
import { useProjects } from '../directory/ProjectsContext';
import type { BackendActivity, BackendPlan, BackendScheduleRevision } from '../services/backend/planning';
import type { User } from '../types';

const LEVELS = ['کم', 'متوسط', 'زیاد'];
const LINKS = ['پایان به شروع', 'شروع به شروع', 'پایان به پایان', 'شروع به پایان'];
const FIELD_LABELS: Record<string, string> = {
  name: 'عنوان', description: 'توضیحات', parentId: 'والد', responsibleUserId: 'مسئول', approverUserId: 'تأییدکننده', durationDays: 'مدت (روز)',
  manHours: 'نفر-ساعت', weight: 'وزن', isMilestone: 'نقطه عطف', cost: 'هزینه', importance: 'اهمیت', complexity: 'پیچیدگی', position: 'ترتیب',
};
const FIELD_OF: Record<string, keyof BackendActivity> = {
  name: 'name', description: 'description', parentId: 'parentActivityId', responsibleUserId: 'responsibleUserId', approverUserId: 'approverUserId',
  durationDays: 'durationDays', manHours: 'manHours', weight: 'weight', isMilestone: 'isMilestone', cost: 'cost', importance: 'importance',
  complexity: 'complexity', position: 'position',
};

interface Props {
  revisionId: string;
  projectId: string;
  users: User[];
  onClose: () => void;
  /** Present for an approver: the workflow instance to decide. Without it the proposal is only shown. */
  instanceId?: string;
  onDecided?: () => void;
}

/**
 * A proposed schedule change set shown as a difference against the approved schedule (which a pending proposal never touches): what was
 * added, changed (old -> new) and removed, and the dependencies. The whole proposal is approved or refused as one unit.
 */
export const ScheduleChangeReviewModal = ({ revisionId, projectId, users, onClose, instanceId, onDecided }: Props) => {
  const registers = useProjects();
  const [revision, setRevision] = useState<BackendScheduleRevision | null>(null);
  const [plan, setPlan] = useState<BackendPlan | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [r, p] = await Promise.all([registers.loadScheduleRevision(revisionId), registers.loadSchedulePlan(projectId)]);
      if (!alive) return;
      if (!r.ok || !r.revision) return setFailure(r.message || 'تغییرات پیشنهادی بارگذاری نشد.');
      setRevision(r.revision);
      if (p.ok && p.plan) setPlan(p.plan);
    })();
    return () => { alive = false; };
  }, [revisionId, projectId]);

  const byId = useMemo(() => new Map((plan?.activities ?? []).map(a => [a.id, a])), [plan]);
  const newNames = useMemo(() => new Map((revision?.changes.activities ?? []).filter(a => a.clientId).map(a => [a.clientId!, String(a.fields?.name ?? '')])), [revision]);
  const nameOf = (ref: string | null | undefined) => (ref ? byId.get(ref)?.name ?? newNames.get(ref) ?? '—' : '—');
  const userName = (id: unknown) => { const u = users.find(x => String(x.id) === String(id)); return u ? (u.name || u.username) : '—'; };
  const show = (field: string, value: unknown): string => {
    if (value === null || value === undefined || value === '') return '—';
    if (field === 'parentId') return nameOf(value as string);
    if (field === 'responsibleUserId' || field === 'approverUserId') return userName(value);
    if (field === 'importance' || field === 'complexity') return LEVELS[Number(value)] ?? String(value);
    if (field === 'isMilestone') return value ? 'بله' : 'خیر';
    return String(value);
  };

  const decide = async (approve: boolean) => {
    if (!instanceId) return;
    setBusy(true);
    const outcome = await registers.decideScheduleChange(projectId, instanceId, approve, comment || undefined);
    setBusy(false);
    if (!outcome.ok) return setFailure(outcome.message || 'ثبت تصمیم انجام نشد.');
    onDecided?.();
    onClose();
  };

  const added = (revision?.changes.activities ?? []).filter(a => !a.id);
  const changed = (revision?.changes.activities ?? []).filter(a => a.id);
  const removed = revision?.changes.deletedActivityIds ?? [];
  const links = revision?.changes.dependencies ?? [];

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="modal-content" style={{ maxWidth: '900px', width: '95%', maxHeight: '90vh', overflow: 'auto' }} onClick={e => e.stopPropagation()} dir="rtl">
        <h3>تغییرات پیشنهادی زمان‌بندی پروژه</h3>
        {failure && <p role="alert" style={{ color: '#991b1b' }}>{failure}</p>}
        {!revision && !failure && <p>در حال بارگذاری…</p>}
        {revision && (
          <>
            <p>{`${revision.addedCount} فعالیت افزوده، ${revision.changedCount} فعالیت تغییرکرده، ${revision.removedCount} فعالیت حذف‌شده. این تغییرات یک‌جا تأیید یا رد می‌شوند.`}</p>
            {added.length > 0 && (
              <section><h4>افزوده‌شده</h4>
                <table className="data-table"><thead><tr><th>عنوان</th><th>والد</th><th>مدت</th><th>وزن</th><th>مسئول</th></tr></thead><tbody>
                  {added.map(a => (<tr key={a.clientId}><td>{show('name', a.fields?.name)}</td><td>{show('parentId', a.fields?.parentId)}</td><td>{show('durationDays', a.fields?.durationDays)}</td><td>{show('weight', a.fields?.weight)}</td><td>{show('responsibleUserId', a.fields?.responsibleUserId)}</td></tr>))}
                </tbody></table></section>)}
            {changed.length > 0 && (
              <section><h4>تغییرکرده</h4>
                <table className="data-table"><thead><tr><th>فعالیت</th><th>فیلد</th><th>قبل</th><th>بعد</th></tr></thead><tbody>
                  {changed.flatMap(a => Object.entries(a.fields ?? {}).map(([field, value]) => {
                    const before = byId.get(a.id!)?.[FIELD_OF[field]];
                    return (<tr key={`${a.id}-${field}`}><td>{nameOf(a.id)}</td><td>{FIELD_LABELS[field] ?? field}</td><td>{show(field, before)}</td><td>{show(field, value)}</td></tr>);
                  }))}
                </tbody></table></section>)}
            {removed.length > 0 && (
              <section><h4>حذف‌شده</h4><ul>{removed.map(id => <li key={id}>{nameOf(id)}</li>)}</ul></section>)}
            {links.length > 0 && (
              <section><h4>وابستگی‌ها</h4>
                <table className="data-table"><thead><tr><th>فعالیت</th><th>پیش‌نیاز جدید</th><th>نوع</th><th>تأخیر</th></tr></thead><tbody>
                  {links.map(l => (<tr key={l.successorId}><td>{nameOf(l.successorId)}</td><td>{l.predecessorId ? nameOf(l.predecessorId) : 'حذف پیش‌نیاز'}</td><td>{l.predecessorId ? LINKS[l.type] : '—'}</td><td>{l.predecessorId ? l.lagDays : '—'}</td></tr>))}
                </tbody></table></section>)}
            {instanceId && (
              <section>
                <label htmlFor="schedule-review-comment">توضیح (اختیاری؛ برای رد، دلیل را بنویسید)</label>
                <textarea id="schedule-review-comment" value={comment} onChange={e => setComment(e.target.value)} rows={3} style={{ width: '100%' }} />
              </section>)}
          </>
        )}
        <div className="modal-actions" style={{ display: 'flex', gap: '0.5rem', marginTop: '1rem' }}>
          {instanceId && revision && <button className="approve-btn" disabled={busy} onClick={() => void decide(true)}>تأیید</button>}
          {instanceId && revision && <button className="reject-btn" disabled={busy} onClick={() => void decide(false)}>رد</button>}
          <button className="action-button" onClick={onClose}>بستن</button>
        </div>
      </div>
    </div>
  );
};
