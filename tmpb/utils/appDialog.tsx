import { portalRoot } from './portalRoot';
import React, { useEffect, useRef, useState } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { createPortal } from 'react-dom';

// The app's own alert / confirm / prompt, in place of the browser's: those look nothing like the
// app, follow the browser's language for their buttons, and block the page while open.
// One dialog shows at a time; others wait their turn.

type Request =
  | { kind: 'alert'; message: string; resolve: (v: void) => void }
  | { kind: 'confirm'; message: string; confirmLabel: string; danger: boolean; resolve: (v: boolean) => void }
  | { kind: 'prompt'; message: string; value: string; resolve: (v: string | null) => void }
  | { kind: 'choice'; title: string; message: string; options: string[]; resolve: (v: number | null) => void };

const queue: Request[] = [];
let root: Root | null = null;
let rerender: (() => void) | null = null;

function host(): void {
  if (root || typeof document === 'undefined') return;
  const el = document.createElement('div');
  el.setAttribute('data-app-dialog-host', '');
  portalRoot().appendChild(el);
  root = createRoot(el);
  root.render(<DialogHost />);
}

function push(request: Request): void {
  queue.push(request);
  host();
  rerender?.();
}

export function appAlert(message: string): Promise<void> {
  return new Promise((resolve) => push({ kind: 'alert', message, resolve }));
}

export function appConfirm(message: string, options: { confirmLabel?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise((resolve) => push({
    kind: 'confirm', message, resolve,
    confirmLabel: options.confirmLabel ?? 'تأیید',
    danger: options.danger ?? /حذف|غیرفعال|برداشته|جدا شود|پایان/.test(message),
  }));
}

/**
 * A titled question with several answers (the first is the main one). Resolves with the index of the chosen option, or null when the
 * person closed it without choosing (the close button, Escape or a click outside): the caller then does nothing.
 */
export function appChoice(title: string, message: string, options: string[]): Promise<number | null> {
  return new Promise((resolve) => push({ kind: 'choice', title, message, options, resolve }));
}

export function appPrompt(message: string, defaultValue = ''): Promise<string | null> {
  return new Promise((resolve) => push({ kind: 'prompt', message, value: defaultValue, resolve }));
}

const DialogHost: React.FC = () => {
  const [, setTick] = useState(0);
  useEffect(() => {
    rerender = () => setTick((t) => t + 1);
    return () => { rerender = null; };
  }, []);
  const current = queue[0];
  if (!current) return null;
  const dialog = current.kind === 'choice'
    ? <ChoiceDialog key={queue.length + current.message} request={current} />
    : <Dialog key={queue.length + current.message} request={current} />;
  // The «new project / action» form is a modal <dialog>: everything outside it is inert and drawn under it, so while it is open the
  // question is drawn inside it (the same place its own modals use), still in the scope the utility classes need.
  const insideForm = typeof document !== 'undefined' ? document.querySelector('[data-creation-modal-root]') : null;
  return insideForm ? createPortal(<div className="tw-scope">{dialog}</div>, insideForm) : dialog;
};

const ChoiceDialog: React.FC<{ request: Extract<Request, { kind: 'choice' }> }> = ({ request }) => {
  const firstRef = useRef<HTMLButtonElement>(null);
  const done = useRef(false);
  const finish = (index: number | null) => {
    if (done.current) return;
    done.current = true;
    queue.shift();
    request.resolve(index);
    rerender?.();
  };
  useEffect(() => {
    firstRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); finish(null); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div dir="rtl" style={{ position: 'fixed', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem', background: 'rgba(15,23,42,0.45)', zIndex: 100000 }} className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-slate-950/40 backdrop-blur-xs" onMouseDown={(e) => { if (e.target === e.currentTarget) finish(null); }}>
      <div role="dialog" aria-modal="true" aria-label={request.title} data-app-dialog="choice"
        style={{ width: '100%', maxWidth: '28rem', background: '#fff', color: '#1e293b', borderRadius: '1rem', border: '1px solid #e2e8f0', boxShadow: '0 20px 48px rgba(0,0,0,.25)', overflow: 'hidden' }}
        className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl">
        <div className="flex items-center justify-between gap-3 px-5 pt-4" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', padding: '1rem 1.25rem 0' }}>
          <h3 className="text-base font-extrabold text-slate-900 dark:text-slate-50" style={{ margin: 0, fontSize: '1rem', fontWeight: 800 }}>{request.title}</h3>
          <button type="button" onClick={() => finish(null)} aria-label="بستن" style={{ display: 'grid', placeItems: 'center', width: '2rem', height: '2rem', border: 'none', background: 'transparent', color: '#64748b', borderRadius: '0.5rem', cursor: 'pointer' }} className="grid place-items-center w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
            <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 20 }}>close</span>
          </button>
        </div>
        <div className="p-5 pt-3" style={{ padding: '0.75rem 1.25rem 1.25rem' }}>
          <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.9, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }} className="text-sm leading-7 text-slate-800 dark:text-slate-100 whitespace-pre-line">{request.message}</p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.5rem', padding: '0.75rem 1.25rem', borderTop: '1px solid #f1f5f9', background: '#f8fafc' }} className="flex items-center justify-end gap-2 px-5 py-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 rounded-b-2xl">
          {request.options.map((label, index) => (
            <button key={label} ref={index === 0 ? firstRef : undefined} type="button" onClick={() => finish(index)}
              style={index === 0
                ? { padding: '0.5rem 1rem', borderRadius: '0.75rem', border: 'none', background: '#4f46e5', color: '#fff', fontWeight: 700, fontSize: '0.875rem', cursor: 'pointer' }
                : { padding: '0.5rem 1rem', borderRadius: '0.75rem', border: 'none', background: 'transparent', color: '#475569', fontWeight: 700, fontSize: '0.875rem', cursor: 'pointer' }}
              className={index === 0
                ? 'px-4 py-2 rounded-xl text-sm font-bold text-white focus:outline-hidden focus:ring-2 cursor-pointer bg-indigo-600 hover:bg-indigo-700 focus:ring-indigo-400'
                : 'px-4 py-2 rounded-xl text-sm font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer'}>
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

const Dialog: React.FC<{ request: Request }> = ({ request }) => {
  const [value, setValue] = useState(request.kind === 'prompt' ? request.value : '');
  const okRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const finish = (ok: boolean) => {
    queue.shift();
    if (request.kind === 'alert') request.resolve();
    else if (request.kind === 'confirm') request.resolve(ok);
    else request.resolve(ok ? value : null);
    rerender?.();
  };

  useEffect(() => {
    (request.kind === 'prompt' ? inputRef.current : okRef.current)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const danger = request.kind === 'confirm' && request.danger;
  const okClass = danger
    ? 'bg-rose-600 hover:bg-rose-700 focus:ring-rose-400'
    : 'bg-indigo-600 hover:bg-indigo-700 focus:ring-indigo-400';
  return (
    <div dir="rtl" style={{ position: 'fixed', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem', background: 'rgba(15,23,42,0.45)', zIndex: 100000 }} className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-slate-950/40 backdrop-blur-xs" onMouseDown={(e) => { if (e.target === e.currentTarget && request.kind !== 'alert') finish(false); }}>
      <div role={request.kind === 'alert' ? 'alertdialog' : 'dialog'} aria-modal="true" aria-label={request.message} data-app-dialog={request.kind}
        style={{ width: '100%', maxWidth: '28rem', background: '#fff', color: '#1e293b', borderRadius: '1rem', border: '1px solid #e2e8f0', boxShadow: '0 20px 48px rgba(0,0,0,.25)', overflow: 'hidden' }}
        className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl">
        <form onSubmit={(e) => { e.preventDefault(); finish(true); }}>
          <div className="p-5 space-y-3" style={{ padding: '1.25rem' }}>
            <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.9, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }} className="text-sm leading-7 text-slate-800 dark:text-slate-100 whitespace-pre-line">{request.message}</p>
            {request.kind === 'prompt' && (
              <input ref={inputRef} value={value} onChange={(e) => setValue(e.target.value)} style={{ width: '100%', padding: '0.6rem 0.75rem', borderRadius: '0.75rem', border: '1px solid #e2e8f0', fontSize: '0.875rem' }}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-800 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-indigo-500/40" />
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.5rem', padding: '0.75rem 1.25rem', borderTop: '1px solid #f1f5f9', background: '#f8fafc' }} className="flex items-center justify-end gap-2 px-5 py-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 rounded-b-2xl">
            {request.kind !== 'alert' && (
              <button type="button" onClick={() => finish(false)} style={{ padding: '0.5rem 1rem', borderRadius: '0.75rem', border: 'none', background: 'transparent', color: '#475569', fontWeight: 700, fontSize: '0.875rem', cursor: 'pointer' }} className="px-4 py-2 rounded-xl text-sm font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">انصراف</button>
            )}
            <button ref={okRef} type="submit" style={{ padding: '0.5rem 1rem', borderRadius: '0.75rem', border: 'none', background: danger ? '#e11d48' : '#4f46e5', color: '#fff', fontWeight: 700, fontSize: '0.875rem', cursor: 'pointer' }} className={`px-4 py-2 rounded-xl text-sm font-bold text-white focus:outline-hidden focus:ring-2 cursor-pointer ${okClass}`}>
              {request.kind === 'confirm' ? request.confirmLabel : request.kind === 'prompt' ? 'ذخیره' : 'متوجه شدم'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
