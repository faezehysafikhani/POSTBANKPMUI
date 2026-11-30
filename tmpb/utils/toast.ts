// Small in-app message ("toast") shown by operations/ToastHost.tsx; replaces blocking alerts.
export type ToastKind = 'info' | 'ok' | 'error' | 'warn';
export interface ToastItem { id: number; text: string; kind: ToastKind }

type Listener = (items: ToastItem[]) => void;
let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<Listener>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();

function emit() {
  listeners.forEach((l) => l(items));
}

export function subscribeToasts(listener: Listener): () => void {
  listeners.add(listener);
  listener(items);
  return () => { listeners.delete(listener); };
}

export function dismissToast(id: number): void {
  const timer = timers.get(id);
  if (timer) clearTimeout(timer);
  timers.delete(id);
  const before = items.length;
  items = items.filter((t) => t.id !== id);
  if (items.length !== before) emit();
}

function schedule(id: number, ms: number) {
  const old = timers.get(id);
  if (old) clearTimeout(old);
  timers.set(id, setTimeout(() => dismissToast(id), ms));
}

export function showToast(text: string, kind: ToastKind = 'info', ms = 7000): void {
  // The same message already on screen is not shown twice (several saves in a row): its time is renewed instead.
  const same = items.find((t) => t.text === text && t.kind === kind);
  if (same) {
    schedule(same.id, ms);
    return;
  }
  const id = nextId++;
  items = [...items, { id, text, kind }];
  emit();
  schedule(id, ms);
}
