import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { BackendCharterRevision } from '../services/backend/projects';
import { formatDate, formatDateTime, toPersianDigits } from '../utils';

export interface CharterLookups {
  userName: (id: string) => string | undefined;
  unitName: (id: string) => string | undefined;
  calendarName: (id: string) => string | undefined;
}

/** The Persian name of each field of the charter, in the order the form prints them. */
const FIELDS: [string, string][] = [
  ['name', 'نام پروژه'], ['code', 'کد پروژه'], ['managerUserId', 'مدیر پروژه'], ['ownerUserId', 'مالک پروژه'],
  ['organizationUnitId', 'واحد سازمانی'], ['workCalendarId', 'تقویم کاری'], ['startDate', 'تاریخ شروع'], ['endDate', 'تاریخ پایان'],
  ['cost', 'بودجه / هزینه پروژه'], ['goal', 'هدف پروژه'], ['requirements', 'نیازمندی‌ها'], ['constraints', 'محدودیت‌ها'],
  ['assumptions', 'مفروضات'], ['description', 'توضیحات'], ['charter', 'متن منشور']
];
const LABEL = new Map(FIELDS);
const ORDER = new Map(FIELDS.map(([key], index) => [key, index]));

export const STATUS_TEXT: Record<string, string> = {
  Pending: 'تغییرات در انتظار تأیید', Applied: 'تأیید و اعمال شده', Rejected: 'تغییرات رد شده', Withdrawn: 'لغو شده', Failed: 'اعمال نشد'
};

/** A value as the person reads it: names for ids, Shamsi dates, grouped digits for the cost. */
export const charterValueText = (field: string, value: string | null, lookups: CharterLookups): string => {
  if (value === null || value === '') return '—';
  switch (field) {
    case 'managerUserId': case 'ownerUserId': return lookups.userName(value) ?? '—';
    case 'organizationUnitId': return lookups.unitName(value) ?? '—';
    case 'workCalendarId': return lookups.calendarName(value) ?? '—';
    case 'startDate': case 'endDate': return formatDate(value, 'fa');
    case 'cost': return toPersianDigits(Number(value).toLocaleString('en-US'));
    default: return value;
  }
};

/**
 * «مشاهده تغییرات پیشنهادی»: only the fields that differ, as field / the official (approved) value / the proposed value. Read-only; what is
 * not changed is not printed. For a refused version it can hand the proposed values back to the form to correct and send again.
 */
export const CharterChangesModal = ({ revision, projectName, lookups, personName, onUseInForm, onClose }: {
  revision: BackendCharterRevision; projectName: string; lookups: CharterLookups; personName: (id: string | null) => string | undefined;
  onUseInForm?: () => void; onClose: () => void;
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const changes = [...revision.changes].sort((a, b) => (ORDER.get(a.field) ?? 99) - (ORDER.get(b.field) ?? 99));
  return createPortal(
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" dir="rtl" role="dialog" aria-modal="true" style={{ maxWidth: '760px' }} onClick={e => e.stopPropagation()} data-testid="charter-changes-modal">
        <div className="modal-header">
          <div>
            <h3>تغییرات پیشنهادی منشور پروژه {projectName}</h3>
            <p style={{ margin: 0, color: 'var(--text-secondary, #64748b)', fontSize: '0.85rem' }}>
              نسخه {toPersianDigits(revision.versionNumber)} — {STATUS_TEXT[revision.status] ?? revision.status} — ارسال: {formatDateTime(revision.submittedAtUtc, 'fa')}
              {personName(revision.submittedByUserId) ? ` توسط ${personName(revision.submittedByUserId)}` : ''}
            </p>
          </div>
          <button type="button" className="modal-close-button" onClick={onClose} aria-label="بستن"><span className="material-symbols-outlined">close</span></button>
        </div>
        <div className="modal-body">
          {revision.status === 'Rejected' && (
            <div role="alert" style={{ margin: '0 0 1rem', padding: '0.6rem 0.9rem', borderRadius: '10px', background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b' }}>
              <b>دلیل رد:</b> {revision.decisionComment || '—'}
              <div style={{ fontSize: '0.8rem', marginTop: '0.2rem' }}>
                {personName(revision.decidedByUserId) ? `ردکننده: ${personName(revision.decidedByUserId)} — ` : ''}
                {revision.decisionStepOrder ? `مرحله ${toPersianDigits(revision.decisionStepOrder)} — ` : ''}
                {revision.decidedAtUtc ? formatDateTime(revision.decidedAtUtc, 'fa') : ''}
              </div>
            </div>)}
          {changes.length === 0
            ? <p>تفاوتی با نسخه‌ی رسمی منشور وجود ندارد.</p>
            : (
              <table className="tab-table" data-testid="charter-changes-table">
                <thead><tr><th>عنوان فیلد</th><th>مقدار قبلی تأییدشده</th><th>مقدار جدید پیشنهادی</th></tr></thead>
                <tbody>
                  {changes.map(change => (
                    <tr key={change.field} data-changed="true">
                      <td><b>{LABEL.get(change.field) ?? change.field}</b></td>
                      <td style={{ background: '#fef2f2', whiteSpace: 'pre-wrap' }}>{charterValueText(change.field, change.oldValue, lookups)}</td>
                      <td style={{ background: '#f0fdf4', whiteSpace: 'pre-wrap' }}>{charterValueText(change.field, change.newValue, lookups)}</td>
                    </tr>))}
                </tbody>
              </table>)}
        </div>
        <div className="modal-footer">
          {onUseInForm && <button type="button" className="action-button" onClick={onUseInForm} data-testid="charter-use-in-form">بارگذاری در فرم برای اصلاح و ارسال مجدد</button>}
          <button type="button" className="cancel-btn" onClick={onClose}>بستن</button>
        </div>
      </div>
    </div>, document.body);
};
