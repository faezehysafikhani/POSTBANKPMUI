import React, { useState } from 'react';
import { projects as projectsApi, type BackendCharterRevision } from '../services/backend/projects';
import { appAlert } from '../tmpb/utils/appDialog';
import { CharterChangesModal, type CharterLookups } from './CharterChangesModal';
import { formatDateTime } from '../utils';
export { latestCharterNotice } from '../services/charterRevisions';

const LOOK: Record<string, { text: string; color: string; background: string; border: string; icon: string }> = {
  Pending: { text: 'تغییرات جدید منشور پروژه در انتظار تأیید است. تا زمان تأیید نهایی، آخرین نسخه تأییدشده منشور معتبر خواهد بود.', color: '#92400e', background: '#fffbeb', border: '#fde68a', icon: 'hourglass_top' },
  Rejected: { text: 'تغییرات پیشنهادی منشور پروژه رد شده است. می‌توانید دلیل رد را مشاهده کرده و پس از اصلاح، تغییرات را مجدداً ارسال کنید.', color: '#991b1b', background: '#fef2f2', border: '#fecaca', icon: 'cancel' },
  Applied: { text: 'تغییرات منشور پروژه با موفقیت تأیید و اعمال شد.', color: '#166534', background: '#f0fdf4', border: '#bbf7d0', icon: 'check_circle' },
  Failed: { text: 'تغییرات تأییدشده‌ی منشور اعمال نشد؛ آخرین نسخه‌ی تأییدشده معتبر است. تغییرات را دوباره ثبت کنید.', color: '#991b1b', background: '#fef2f2', border: '#fecaca', icon: 'error' }
};

/**
 * The charter tab's status of the latest amendment (waiting / refused / approved) with its two buttons: «وضعیت تأیید» (in the toolbar, the shared approval window of that version's workflow) and «مشاهده تغییرات پیشنهادی». Nothing here saves or sends.
 */
export const CharterChangeBanner = ({ projectId, projectName, revision, lookups, personName, onUseInForm }: {
  projectId: string; projectName: string; revision: BackendCharterRevision; lookups: CharterLookups;
  personName: (id: string | null) => string | undefined; onUseInForm?: (revision: BackendCharterRevision) => void;
}) => {
  const [open, setOpen] = useState(false);
  const look = LOOK[revision.status];
  if (!look) return null;
  return (
    <div role="status" data-testid="charter-change-banner" data-status={revision.status}
      style={{ margin: '0 0 1rem', padding: '0.7rem 1rem', borderRadius: '10px', display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap', background: look.background, border: `1px solid ${look.border}`, color: look.color }}>
      <span className="material-symbols-outlined" aria-hidden="true">{look.icon}</span>
      <div style={{ flex: '1 1 320px' }}>
        <div>{look.text}</div>
        {revision.status === 'Rejected' && revision.decisionComment && <div style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}><b>دلیل رد:</b> {revision.decisionComment}</div>}
        <div style={{ fontSize: '0.75rem', opacity: 0.85, marginTop: '0.15rem' }}>
          {revision.status === 'Pending' ? `ارسال: ${formatDateTime(revision.submittedAtUtc, 'fa')}` : revision.decidedAtUtc ? formatDateTime(revision.decidedAtUtc, 'fa') : ''}
        </div>
      </div>
      {revision.status !== 'Applied' && <button type="button" className="action-button" onClick={() => setOpen(true)} data-testid="charter-view-changes">مشاهده تغییرات پیشنهادی</button>}
      {open && <CharterChangesModal revision={revision} projectName={projectName} lookups={lookups} personName={personName}
        onUseInForm={revision.status === 'Rejected' && onUseInForm ? () => { setOpen(false); onUseInForm(revision); } : undefined} onClose={() => setOpen(false)} />}
    </div>);
};

/**
 * The approver's «مقایسه نسخه رسمی و پیشنهادی»: reads the project's versions only when clicked (one request), then shows the proposed version this
 * approval is about next to the official charter it was proposed on.
 */
export const CharterCompareButton = ({ projectId, projectName, revisionId, lookups, personName }: {
  projectId: string; projectName: string; revisionId: string; lookups: CharterLookups; personName: (id: string | null) => string | undefined;
}) => {
  const [revision, setRevision] = useState<BackendCharterRevision | null>(null);
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    try {
      const loaded = await projectsApi.charterRevisions(projectId);
      const found = loaded.ok ? loaded.value?.revisions.find(r => r.id === revisionId) : undefined;
      if (found) setRevision(found);
      else void appAlert(loaded.error?.message || 'نسخه‌ی پیشنهادی منشور پیدا نشد.');
    } finally { setBusy(false); }
  };
  return (<>
    <button type="button" className="action-icon" onClick={() => void open()} disabled={busy} title="مقایسه نسخه رسمی و پیشنهادی" aria-label="مقایسه نسخه رسمی و پیشنهادی" data-testid="charter-compare">
      <span className="material-symbols-outlined" aria-hidden="true">compare_arrows</span>
    </button>
    {revision && <CharterChangesModal revision={revision} projectName={projectName} lookups={lookups} personName={personName} onClose={() => setRevision(null)} />}
  </>);
};
