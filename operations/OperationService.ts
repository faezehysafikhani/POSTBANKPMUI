/**
 * The one place that runs user operations (save, delete, approve, import ...). It keeps the list of running operations for the
 * processing screen, decides when that screen appears and disappears, tells success from failure by the backend's own result,
 * and shows the result's notice once. It holds no React state: any code (a context, a page, a plain function) can call it.
 *
 * Several operations may run at once: the screen stays while any of them is visible, so one ending never hides another.
 * Every path (success, failure, cancel, a thrown error) releases the operation and its timers.
 */
import type {
  ActiveOperation, OperationContext, OperationOptions, OperationOutcome, OperationResult
} from './operationTypes';
import {
  CANCELLED_TEXT, DEFAULT_DESCRIPTION, FORBIDDEN_TEXT, GENERIC_ERROR_TEXT, NETWORK_TEXT, OPERATION_TEXT, SERVER_ERROR_TEXT,
  SESSION_TEXT, TIMEOUT_TEXT, UNCERTAIN_TEXT
} from './operationMessages';
import { showToast } from '../tmpb/utils/toast';

type Listener = (active: ActiveOperation[]) => void;

const DEFAULT_DELAY_MS = 250;
const DEFAULT_LONG_RUNNING_MS = 8000;

let active: ActiveOperation[] = [];
let nextId = 1;
const listeners = new Set<Listener>();
/** The operations still running, by key: asking again for one of them joins it instead of sending it twice. */
const runningKeys = new Map<string, Promise<OperationOutcome<any>>>();
/** How many running operations speak for the operations inside them (see OperationOptions.ownsNotices). */
let noticeOwners = 0;

function emit() {
  const snapshot = active;
  listeners.forEach(listener => listener(snapshot));
}

function patch(id: number, change: Partial<ActiveOperation>) {
  let changed = false;
  active = active.map(op => {
    if (op.id !== id) return op;
    changed = true;
    return { ...op, ...change };
  });
  if (changed) emit();
}

/** The processing screen listens here (see GlobalOperationOverlay). Returns the unsubscribe. */
export function subscribeOperations(listener: Listener): () => void {
  listeners.add(listener);
  listener(active);
  return () => { listeners.delete(listener); };
}

export function getActiveOperations(): ActiveOperation[] {
  return active;
}

/** Codes the API layer gives when no answer came back (services/api.ts). */
const NO_ANSWER = new Set(['network', 'timeout', 'invalid_response']);

/**
 * The words for a failure. The backend's own message wins when it said why (a validation rule, a business rule); the general
 * cases (no connection, timeout, session over, no permission, server fault) get clear wording instead of a status line.
 */
export function describeFailure(result: { code?: string; message?: string }, changesData = true): { text: string; uncertain: boolean } {
  const code = result.code ?? '';
  const message = (result.message ?? '').trim();
  if (code === 'cancelled') return { text: CANCELLED_TEXT, uncertain: false };
  if (NO_ANSWER.has(code)) {
    // A change whose answer never arrived may have been made: say so, and do not invite a blind retry.
    if (changesData) return { text: UNCERTAIN_TEXT, uncertain: true };
    return { text: code === 'timeout' ? TIMEOUT_TEXT : NETWORK_TEXT, uncertain: false };
  }
  if (code === 'http.401' || code.startsWith('session.')) return { text: SESSION_TEXT, uncertain: false };
  const generic = !message || /^\d{3}\b/.test(message) || code.startsWith('http.');
  // A bare status line ("500 Internal Server Error") says nothing to the user: the code or the status text tells which case it is.
  if ((code === 'http.403' || /^403\b/.test(message)) && generic) return { text: FORBIDDEN_TEXT, uncertain: false };
  if ((/^http\.5\d\d$/.test(code) || /^5\d\d\b/.test(message)) && generic) return { text: SERVER_ERROR_TEXT, uncertain: false };
  return { text: message || GENERIC_ERROR_TEXT, uncertain: false };
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException ? error.name === 'AbortError' : (error as { name?: string })?.name === 'AbortError';
}

function errorResult(error: unknown): OperationResult {
  if (isAbort(error)) return { ok: false, code: 'cancelled' };
  if ((error as { name?: string })?.name === 'TimeoutError') return { ok: false, code: 'timeout' };
  if (error instanceof TypeError) return { ok: false, code: 'network', message: error.message };
  return { ok: false, code: 'exception', message: error instanceof Error ? error.message : String(error) };
}

/**
 * Runs one operation: the request goes out at once; the processing screen appears after the delay (if still running); the task's
 * result decides success (`ok`, as the backend answered) - never the time it took or a bare HTTP status; the notice is shown once.
 */
export function runOperation<R extends OperationResult>(
  options: OperationOptions<R>,
  task: (context: OperationContext) => Promise<R>
): Promise<OperationOutcome<R>> {
  const key = options.key;
  // The same operation is already on its way (a double click, a repeated submit): it is not sent twice - the second caller
  // gets the first one's real result (and no second notice).
  const running = key ? runningKeys.get(key) : undefined;
  if (running) return running.then(outcome => ({ ...outcome, notified: true }) as OperationOutcome<R>);
  const started = execute(options, task);
  if (key) {
    runningKeys.set(key, started);
    void started.finally(() => { if (runningKeys.get(key) === started) runningKeys.delete(key); });
  }
  return started;
}

async function execute<R extends OperationResult>(
  options: OperationOptions<R>,
  task: (context: OperationContext) => Promise<R>
): Promise<OperationOutcome<R>> {

  const id = nextId++;
  const defaults = OPERATION_TEXT[options.kind];
  const showScreen = options.overlay !== false;
  const controller = new AbortController();
  // An operation run inside one that owns the notices stays quiet on success.
  const quiet = noticeOwners > 0;
  if (options.ownsNotices) noticeOwners++;

  active = [...active, {
    id,
    title: options.title ?? defaults.title,
    description: options.description ?? DEFAULT_DESCRIPTION,
    visible: false,
    longRunning: false,
    progress: null,
    startedAt: Date.now()
  }];
  emit();

  const timers: ReturnType<typeof setTimeout>[] = [];
  if (showScreen) {
    timers.push(setTimeout(() => patch(id, { visible: true }), Math.max(0, options.delayMs ?? DEFAULT_DELAY_MS)));
    timers.push(setTimeout(() => patch(id, { longRunning: true }), Math.max(0, options.longRunningMs ?? DEFAULT_LONG_RUNNING_MS)));
  }

  const context: OperationContext = {
    report: percent => patch(id, { progress: percent === null ? null : Math.max(0, Math.min(100, Math.round(percent))) }),
    signal: controller.signal
  };

  let result: OperationResult;
  try {
    result = await task(context);
    if (!result || typeof result.ok !== 'boolean') {
      // A task that does not say how it went cannot be called a success.
      result = { ok: false, code: 'invalid_result', message: GENERIC_ERROR_TEXT };
    }
  } catch (error) {
    result = errorResult(error);
  } finally {
    // Released on every path: the operation leaves the screen and nothing of it keeps running.
    timers.forEach(clearTimeout);
    active = active.filter(op => op.id !== id);
    if (options.ownsNotices) noticeOwners--;
    emit();
  }

  const changesData = options.changesData !== false;
  if (result.ok) {
    let text: string | null = null;
    if (typeof options.successMessage === 'function') text = options.successMessage(result as R);
    else if (options.successMessage !== false) text = options.successMessage ?? defaults.success;
    if (text && !quiet) showToast(text, 'ok');
    return { ...(result as R), status: 'success', notified: !!text && !quiet };
  }

  const cancelled = result.code === 'cancelled';
  const failure = describeFailure(result, changesData);
  const notify = options.errorNotice !== false;
  if (notify) showToast(failure.text, cancelled ? 'info' : failure.uncertain ? 'warn' : 'error', failure.uncertain ? 12000 : 8000);
  return {
    ...(result as R),
    // The screen that handles the failure itself shows these words (they replace a bare "network error").
    message: failure.text,
    status: cancelled ? 'cancelled' : 'error',
    notified: notify,
    uncertain: failure.uncertain
  };
}

/** A success notice for a result a screen words itself (one notice per operation: pass successMessage: false to runOperation). */
export function notifySuccess(text: string) {
  showToast(text, 'ok');
}

/**
 * Wraps the write functions of an object (a context's operations) once, so every caller - present and future - gets the
 * processing screen and the notices without doing anything. Functions not listed are returned unchanged (reads, autosaves).
 */
export function withOperations<T extends object>(
  operations: T,
  table: { [K in keyof T]?: (...args: any[]) => OperationOptions<any> }
): T {
  const wrapped: Record<string, unknown> = { ...(operations as Record<string, unknown>) };
  for (const name of Object.keys(table) as (keyof T & string)[]) {
    const original = (operations as Record<string, unknown>)[name];
    const describe = table[name];
    if (typeof original !== 'function' || !describe) continue;
    wrapped[name] = (...args: unknown[]) => {
      const options = describe(...args);
      return runOperation({ key: options.key ?? operationKey(name, args), ...options }, () => (original as (...a: unknown[]) => Promise<OperationResult>)(...args));
    };
  }
  return wrapped as T;
}

/** The same function on the same item while it still runs is the same operation (ids, not whole objects, decide). */
function operationKey(name: string, args: unknown[]): string {
  const parts = args.map(arg => {
    if (arg === null || arg === undefined) return '';
    if (typeof arg !== 'object') return String(arg);
    if (typeof File !== 'undefined' && arg instanceof File) return `file:${arg.name}:${arg.size}`;
    const id = (arg as { id?: unknown }).id;
    return id !== undefined && id !== null && id !== '' ? `id:${String(id)}` : 'new';
  });
  return `${name}(${parts.join('|')})`;
}
