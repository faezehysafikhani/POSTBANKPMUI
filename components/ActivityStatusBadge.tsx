import React from 'react';
import type { BackendActivityState } from '../services/backend/planning';

/**
 * The look of each status of an activity in the schedule. The status itself is decided by the backend (from what really happened);
 * this only maps the name the backend sends to words, a colour and an icon. A name it does not know is shown as it came.
 */
const LOOKS: Record<string, { label: string; color: string; background: string; border: string; icon: string }> = {
    Draft: { label: 'ذخیره پیش‌نویس', color: '#475569', background: '#f1f5f9', border: '#cbd5e1', icon: 'edit_note' },
    Assigned: { label: 'ارسال‌شده برای مسئول', color: '#1d4ed8', background: '#eff6ff', border: '#bfdbfe', icon: 'send' },
    PendingApproval: { label: 'در انتظار تأیید', color: '#b45309', background: '#fffbeb', border: '#fde68a', icon: 'hourglass_top' },
    Approved: { label: 'تأیید شده', color: '#15803d', background: '#f0fdf4', border: '#bbf7d0', icon: 'check_circle' },
    Rejected: { label: 'رد شده', color: '#b91c1c', background: '#fef2f2', border: '#fecaca', icon: 'cancel' },
};

export const activityStatusLabel = (status: string | null | undefined): string => (status && LOOKS[status]?.label) || status || '';

export const ActivityStatusBadge: React.FC<{ status: string | null | undefined; title?: string; testId?: string }> = ({ status, title, testId }) => {
    if (!status) return null;
    const look = LOOKS[status] ?? { label: status, color: '#475569', background: '#f1f5f9', border: '#cbd5e1', icon: 'help' };
    return (
        <span
            data-testid={testId ?? 'activity-status'}
            data-status={status}
            title={title ?? look.label}
            style={{
                display: 'inline-flex', alignItems: 'center', gap: '0.25rem', padding: '0.05rem 0.5rem', borderRadius: '999px',
                fontSize: '0.75rem', lineHeight: 1.5, whiteSpace: 'nowrap', color: look.color, background: look.background, border: `1px solid ${look.border}`,
            }}
        >
            <span className="material-symbols-outlined" style={{ fontSize: '0.95rem' }} aria-hidden="true">{look.icon}</span>
            {look.label}
        </span>
    );
};

/** A small marker beside the status: the draft differs from what was sent; the status and the progress stay as they are. */
export const UnsentChangesMarker: React.FC = () => (
    <span
        data-testid="activity-unsent-changes"
        title="این فعالیت پس از آخرین ارسال تغییر کرده است؛ تا ارسال دوباره، مسئول با اطلاعات قبلی کار می‌کند."
        style={{ marginInlineStart: '0.3rem', fontSize: '0.7rem', color: '#b45309', background: '#fffbeb', border: '1px dashed #f59e0b', borderRadius: '6px', padding: '0 0.3rem', whiteSpace: 'nowrap' }}
    >
        تغییرات ارسال‌نشده
    </span>
);

/** What a grouping activity shows instead of a status of its own: how its tasks stand. */
export const ChildrenSummary: React.FC<{ state: BackendActivityState }> = ({ state }) => {
    const c = state.children;
    if (!c || c.total === 0) return null;
    const parts = [
        c.approved ? `${c.approved} تأیید شده` : '', c.pendingApproval ? `${c.pendingApproval} در انتظار تأیید` : '', c.rejected ? `${c.rejected} رد شده` : '',
        c.assigned ? `${c.assigned} ارسال‌شده` : '', c.draft ? `${c.draft} پیش‌نویس` : '',
    ].filter(Boolean);
    return <span data-testid="activity-children-summary" title={parts.join('، ')} style={{ fontSize: '0.72rem', color: '#64748b', whiteSpace: 'nowrap' }}>{parts.slice(0, 2).join('، ')}{parts.length > 2 ? '…' : ''}</span>;
};
