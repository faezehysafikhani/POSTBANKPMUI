import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getActiveOperations, subscribeOperations } from './OperationService';
import { OperationLoadingScreen } from './OperationLoadingScreen';
import type { ActiveOperation } from './operationTypes';
import { refreshBranding, useBranding } from '../tmpb/utils/branding';

/** The product's own mark (what the header shows) when the administrator has not set a logo of their own. */
const PRODUCT_LOGO = '/post-bank-iran-logo.png';
const EXIT_MS = 200;

const subscribe = (listener: () => void) => subscribeOperations(() => listener());

/**
 * The full-screen processing screen. A modal <dialog>: the page under it cannot be clicked or reached with the keyboard (no repeated
 * submits), Escape does not close it, and nothing about the page is changed (no route change, no reload, the form keeps its values).
 * It shows while any operation is visible; the newest one gives the words. It fades out when the last one ends.
 */
export function GlobalOperationOverlay() {
  const operations = useSyncExternalStore(subscribe, getActiveOperations, getActiveOperations);
  const visible = operations.filter(op => op.visible);
  const current: ActiveOperation | undefined = visible[visible.length - 1];

  // Keep the last words on screen while it fades out.
  const [shown, setShown] = useState<ActiveOperation | null>(null);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (current) {
      setShown(current);
      setLeaving(false);
      return;
    }
    if (!shown) return;
    setLeaving(true);
    const timer = setTimeout(() => { setShown(null); setLeaving(false); }, EXIT_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, current?.title, current?.longRunning, current?.progress]);

  const branding = useBranding();
  const brandingAsked = useRef(false);
  useEffect(() => {
    // The administrator's logo is read once, the first time the screen is needed (not on every page load).
    if (shown && !brandingAsked.current && !branding.ready) {
      brandingAsked.current = true;
      void refreshBranding();
    }
  }, [shown, branding.ready]);

  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (shown && !element.open) {
      // The page's own element that had the focus gets it back when the screen closes.
      element.showModal();
    } else if (!shown && element.open) {
      element.close();
    }
  }, [shown]);

  return (
    <dialog
      ref={dialog}
      className={`gop-overlay${leaving ? ' gop-leaving' : ''}`}
      dir="rtl"
      lang="fa"
      aria-labelledby="gop-title"
      aria-describedby="gop-description"
      aria-busy="true"
      onCancel={event => { event.preventDefault(); event.stopPropagation(); }}
    >
      {shown && (
        <div role="status" aria-live="polite" className="gop-center" tabIndex={-1}>
          <OperationLoadingScreen
            logo={branding.hasCustomLogo ? branding.logo : PRODUCT_LOGO}
            systemName={branding.name}
            title={shown.title}
            description={shown.description}
            longRunning={shown.longRunning}
            progress={shown.progress}
            extraCount={Math.max(0, visible.length - 1)}
          />
        </div>
      )}
    </dialog>
  );
}
