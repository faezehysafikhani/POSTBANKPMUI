/**
 * The global operation layer: what an operation is, how it may be configured and what it ends with.
 * An "operation" is something the user asked for that changes data on the backend (save, delete, approve, import ...).
 * Ordinary reads, searches, filters and background refreshes are not operations and never show the processing screen.
 */

/** Where an operation is in its life: it ends in exactly one of success / error / cancelled. */
export type OperationStatus = 'idle' | 'processing' | 'success' | 'error' | 'cancelled';

/** The kind of work, which picks the default wording (see operationMessages.ts). */
export type OperationKind =
  | 'create' | 'save' | 'update' | 'delete' | 'approve' | 'reject' | 'status' | 'submit'
  | 'calculate' | 'import' | 'export' | 'upload' | 'bulk' | 'load';

/** What every backend call in this app already resolves to (see ProjectOutcome / Outcome in directory/). */
export interface OperationResult {
  ok: boolean;
  message?: string;
  code?: string;
}

export interface OperationOptions<R extends OperationResult = OperationResult> {
  kind: OperationKind;
  /** The heading on the processing screen; the kind's default when not given. */
  title?: string;
  /** The line under the heading; the kind's default when not given. */
  description?: string;
  /** The success notice. A function receives the backend's result (null: no notice); false: none at all. */
  successMessage?: string | false | ((result: R) => string | null);
  /** Show the full-screen processing screen (default true). False: the operation is still tracked, nothing is shown. */
  overlay?: boolean;
  /** Wait this long before showing the screen, so very quick operations do not flicker (default 250 ms). The request is sent at once. */
  delayMs?: number;
  /** After this long the screen says the work is taking longer than usual (default 8 s). */
  longRunningMs?: number;
  /**
   * Show an error notice when the operation fails (default true). Screens that already present the failure themselves (an error
   * dialog that keeps the form open for a retry) pass false; the failure's wording is still made clear for them (see describeFailure).
   */
  errorNotice?: boolean;
  /** An operation with the same key that is still running is not started again (double clicks, repeated submits). */
  key?: string;
  /**
   * True (default) for operations that change data: when their result cannot be known (the connection dropped, the time ran out),
   * the user is told so and asked to check before trying again, instead of being told it failed.
   */
  changesData?: boolean;
  /**
   * This operation is made of other operations (a hand-over that also reassigns the item, a list applied one by one): while it
   * runs, the success notices of the operations inside it are not shown - the user gets this operation's one notice.
   */
  ownsNotices?: boolean;
}

/** What `run` resolves to: the task's own result, plus how it ended and whether the user has already been told. */
export type OperationOutcome<R extends OperationResult> = R & {
  status: Exclude<OperationStatus, 'idle' | 'processing'>;
  /** On failure: the words for the user (the backend's reason, or a clear one for a lost connection, a timeout ...). */
  message?: string;
  code?: string;
  /** True when the operation layer already showed the result's notice (a screen must not show it again). */
  notified: boolean;
  /** True when the backend may or may not have done the work (connection lost, timeout). */
  uncertain?: boolean;
};

/** Given to a task: report real progress (0-100) when the backend sends it, or learn that the user cancelled. */
export interface OperationContext {
  report: (percent: number | null) => void;
  signal: AbortSignal;
}

/** One running operation, as the processing screen shows it. */
export interface ActiveOperation {
  id: number;
  title: string;
  description: string;
  /** Visible after its delay; an operation that ends before that is never shown. */
  visible: boolean;
  longRunning: boolean;
  /** Real progress from the backend, null when there is none (no made-up percentage is ever shown). */
  progress: number | null;
  startedAt: number;
}
