import React, { useState } from 'react';
import { ApprovalStatusModal, type ApprovalStatusContext } from './ApprovalStatusModal';

/**
 * «وضعیت تأیید»: opens the read-only approval window. Pass `context` only for a thing that really has a request (otherwise render
 * nothing). It never runs a save or send handler; the window reads its data only when opened.
 */
export const ApprovalStatusButton = ({ context, className = 'action-button', compact = false }: { context: ApprovalStatusContext | null; className?: string; compact?: boolean }) => {
  const [open, setOpen] = useState(false);
  if (!context) return null;
  return (<>
    <button type="button" className={className} onClick={() => setOpen(true)} title="مشاهده مراحل و وضعیت تأییدات" aria-label="وضعیت تأیید" data-toolbar-action="approval-status">
      <span className="material-symbols-outlined" aria-hidden="true">account_tree</span>{!compact && <span>وضعیت تأیید</span>}
    </button>
    {open && <ApprovalStatusModal context={context} onClose={() => setOpen(false)} />}
  </>);
};
