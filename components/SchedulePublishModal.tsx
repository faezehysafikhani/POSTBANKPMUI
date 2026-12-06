import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { BackendSchedulePublication } from '../services/backend/planning';
import { toPersianDigits } from '../utils';

/**
 * «ارسال برنامه زمان‌بندی پروژه»: the confirmation before the saved schedule is published to the people responsible. Confirming is the
 * project manager's / owner's own confirmation of the operation - it is not an approval and starts no workflow.
 */
export const SchedulePublishModal = ({ publication, busy, onConfirm, onClose }: {
  publication: BackendSchedulePublication; busy: boolean; onConfirm: () => void; onClose: () => void;
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);
  const p = publication.pending;
  const rows: [string, number][] = [
    ['تعداد فعالیت‌های جدید', p.newActivities],
    ['تعداد فعالیت‌های ویرایش‌شده', p.editedActivities],
    ['تعداد فعالیت‌های حذف‌شده', p.removedActivities],
    ['تعداد مسئولین تغییرکرده', p.changedResponsibles],
    ['تعداد فعالیت‌های دارای مسئول', p.activitiesWithResponsible]
  ];
  return createPortal(
    <div className="modal-overlay" onClick={() => { if (!busy) onClose(); }}>
      <div className="modal-content" dir="rtl" role="dialog" aria-modal="true" style={{ maxWidth: '560px' }} onClick={e => e.stopPropagation()} data-testid="schedule-publish-modal">
        <div className="modal-header"><h3>ارسال برنامه زمان‌بندی پروژه</h3></div>
        <div className="modal-body">
          <p style={{ lineHeight: 1.9 }}>
            با ارسال برنامه زمان‌بندی، فعالیت‌های دارای مسئول در کارتابل وظایف مسئولین قرار می‌گیرند و تغییرات فعالیت‌های قبلاً ارسال‌شده نیز اعمال خواهند شد. آیا از ارسال برنامه زمان‌بندی اطمینان دارید؟
          </p>
          <table className="aps-table" style={{ width: '100%' }}>
            <tbody>{rows.map(([label, value]) => <tr key={label}><td>{label}</td><td style={{ fontWeight: 700 }}>{toPersianDigits(value)}</td></tr>)}</tbody>
          </table>
        </div>
        <div className="modal-footer">
          <button type="button" className="cancel-btn" onClick={onClose} disabled={busy}>انصراف</button>
          <button type="button" className="save-btn" onClick={onConfirm} disabled={busy} data-testid="schedule-publish-confirm">{busy ? 'در حال ارسال…' : 'تأیید و ارسال'}</button>
        </div>
      </div>
    </div>, document.body);
};
