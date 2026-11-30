import React, { useEffect, useState } from 'react';
import { dismissToast, subscribeToasts } from '../tmpb/utils/toast';
import type { ToastItem, ToastKind } from '../tmpb/utils/toast';

const ICON: Record<ToastKind, string> = { ok: 'check_circle', error: 'error', warn: 'warning', info: 'info' };

/**
 * Shows the app's notices (tmpb/utils/toast.ts): the operation layer's success / failure notices and the settings screens' own.
 * Each closes by itself after its time, or with its close button. Failures are announced at once to screen readers, others politely.
 * It sits in the browser's top layer (a popover), so it stays visible above open dialogs.
 */
export function ToastHost() {
  const [items, setItems] = useState<ToastItem[]>([]);
  useEffect(() => subscribeToasts(setItems), []);

  const host = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = host.current as (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
    if (!element?.showPopover) return;
    try {
      // Shown again after each change, so it goes above whatever dialog opened last.
      if (element.matches(':popover-open')) element.hidePopover?.();
      if (items.length) element.showPopover();
    } catch { /* popover not supported: it still shows, under modal dialogs */ }
  }, [items]);

  return (
    <div ref={host} className="gop-toasts" dir="rtl" lang="fa" {...{ popover: 'manual' }}>
      <div aria-live="polite" aria-atomic="false" className="gop-toast-list">
        {items.filter(t => t.kind !== 'error').map(item => <Toast key={item.id} item={item} />)}
      </div>
      <div role="alert" aria-live="assertive" className="gop-toast-list">
        {items.filter(t => t.kind === 'error').map(item => <Toast key={item.id} item={item} />)}
      </div>
    </div>
  );
}

const Toast: React.FC<{ item: ToastItem }> = ({ item }) => {
  return (
    <div className={`gop-toast gop-toast-${item.kind}`}>
      <span className="material-symbols-outlined gop-toast-icon" aria-hidden="true">{ICON[item.kind]}</span>
      <span className="gop-toast-text">{item.text}</span>
      <button type="button" className="gop-toast-close" aria-label="بستن پیام" onClick={() => dismissToast(item.id)}>
        <span className="material-symbols-outlined" aria-hidden="true">close</span>
      </button>
    </div>
  );
};
