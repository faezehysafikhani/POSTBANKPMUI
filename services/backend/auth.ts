import { api, clearForcedSignOut, refreshSession, takeSessionEndReason, tokenStore } from '../api';

export interface BackendUser {
  id: string;
  tenantId: string;
  email: string | null;
  displayName: string;
  isActive: boolean;
  lastLoginAtUtc: string | null;
  roles: string[];
  username: string | null;
  phoneNumber: string | null;
  firstName: string | null;
  lastName: string | null;
  isSystem: boolean;
}

export interface Session {
  user: BackendUser;
  permissions: string[];
}

export interface Captcha {
  captchaId: string;
  imageDataUrl: string;
}

/** A session of the signed-in user, as the backend lists it (used when a sign-in reaches the concurrent-session limit). */
export interface BackendSession {
  id: string;
  deviceLabel: string | null;
  userAgent: string | null;
  lastIp: string | null;
  createdAtUtc: string;
  lastActivityAtUtc: string;
  isCurrent: boolean;
}

/** The sign-in stopped at the limit of open sessions: the user chooses which to close (the ticket lasts two minutes, once). */
export interface SessionLimit {
  ticket: string;
  maxConcurrent: number;
  mustClose: number;
  sessions: BackendSession[];
}

export type LoginOutcome =
  | { kind: 'ok'; session: Session }
  | { kind: 'captcha'; message: string }       // the next attempt must include a solved CAPTCHA
  | { kind: 'limit'; limit: SessionLimit }     // too many open sessions: close some, then complete the sign-in
  | { kind: 'failed'; message: string };

interface AuthBody {
  accessToken: string;
  refreshToken?: string | null;
  user: BackendUser;
  sessionLimit?: SessionLimit | null;
}

export async function requestCaptcha(): Promise<Captcha | null> {
  const result = await api.post<Captcha>('/api/identity/auth/captcha');
  return result.ok && result.value ? result.value : null;
}

async function openSession(body: AuthBody): Promise<LoginOutcome> {
  if (body.sessionLimit) return { kind: 'limit', limit: body.sessionLimit };
  tokenStore.set(body.accessToken, body.refreshToken);
  clearForcedSignOut();
  const session = await loadSession();
  return session ? { kind: 'ok', session } : { kind: 'failed', message: 'اطلاعات کاربر دریافت نشد.' };
}

export async function login(identifier: string, password: string, captcha?: { id: string; answer: string }): Promise<LoginOutcome> {
  const result = await api.post<AuthBody>('/api/identity/auth/login', {
    identifier,
    password,
    captchaId: captcha?.id,
    captchaAnswer: captcha?.answer,
    // The session this browser still holds (body mode): replaced, never counted against the limit.
    refreshToken: tokenStore.refresh ?? undefined
  });

  if (!result.ok || !result.value) {
    const error = result.error;
    return {
      // A failed attempt (unauthorized.captcha_required), or a CAPTCHA that is due but missing or wrong
      // (captcha.required / captcha.invalid, e.g. after a reload): either way a new image must be shown.
      kind: error?.code === 'unauthorized.captcha_required' || error?.code?.startsWith('captcha.') ? 'captcha' : 'failed',
      message: error?.message || 'ورود انجام نشد.'
    };
  }
  return openSession(result.value);
}

/** Step 2 of a sign-in that stopped at the session limit: close the chosen sessions (or the oldest) and sign in. */
export async function completeLogin(ticket: string, choice: { closeSessionIds?: string[]; closeOldest?: boolean }): Promise<LoginOutcome> {
  const result = await api.post<AuthBody>('/api/identity/auth/login/complete', {
    ticket,
    closeSessionIds: choice.closeSessionIds,
    closeOldest: choice.closeOldest ?? false
  });
  if (!result.ok || !result.value) return { kind: 'failed', message: result.error?.message || 'ورود انجام نشد.' };
  return openSession(result.value);
}

/**
 * The signed-in user and what they may do, or null when there is no (valid) session. The access token is short-lived and
 * only lives in the page, so after a reload it is first renewed through the backend's refresh cookie.
 */
/**
 * One request at a time for a read that is not cached (the session calls bypass the read cache on purpose): callers that ask while it
 * is on its way share it, so a component mounted twice (React does it in development) or two screens asking at once send one request.
 * The answer is not kept. `keyOf` separates askers that must not share (a different token).
 */
function sharedWhileRunning<T>(run: () => Promise<T>, keyOf: () => string = () => ''): () => Promise<T> {
  let flight: { key: string; promise: Promise<T> } | null = null;
  return () => {
    const key = keyOf();
    if (flight && flight.key === key) return flight.promise;
    const mine = { key, promise: undefined as unknown as Promise<T> };
    mine.promise = run().finally(() => { if (flight === mine) flight = null; });
    flight = mine;
    return mine.promise;
  };
}

const readSession = sharedWhileRunning(async (): Promise<Session | null> => {
  if (!tokenStore.access && !(await refreshSession())) return null;
  const result = await api.get<{ user: BackendUser; permissions: string[] }>('/api/identity/auth/me');
  return result.ok && result.value ? { user: result.value.user, permissions: result.value.permissions } : null;
}, () => tokenStore.access ?? '');

export const loadSession = (): Promise<Session | null> => readSession();

export async function logout(): Promise<void> {
  const hadSession = !!tokenStore.access;
  // The backend ends the session and removes the cookie; the token is dropped here either way.
  const refreshToken = tokenStore.refresh;
  if (hadSession) await api.post('/api/identity/auth/logout', refreshToken ? { refreshToken } : undefined);
  tokenStore.clear();
}

/** The live state of this session in seconds (it never counts as activity itself), for the "still there?" warning. */
export interface SessionStatus {
  idleTimeoutSeconds: number;
  idleRemainingSeconds: number;
  absoluteRemainingSeconds: number;
  idleWarningSeconds: number;
}

const readSessionStatus = sharedWhileRunning(async (): Promise<SessionStatus | null> => {
  const result = await api.get<SessionStatus>('/api/identity/auth/sessions/current');
  return result.ok && result.value ? result.value : null;
}, () => tokenStore.access ?? '');

export const sessionStatus = (): Promise<SessionStatus | null> => readSessionStatus();

/** "Stay signed in": real activity, which restarts the idle clock. */
export async function keepSessionAlive(): Promise<boolean> {
  return (await api.post('/api/identity/auth/sessions/current/activity')).ok;
}

/** Why the last session ended (the backend's code), for the message on the sign-in page; forgotten once a new session opens. */
export const endReason = takeSessionEndReason;

export function endReasonText(code: string | null): string | null {
  switch (code) {
    case 'session.idle_expired': return 'به دلیل عدم فعالیت، نشست شما پایان یافت. دوباره وارد شوید.';
    case 'session.absolute_expired': return 'مدت مجاز نشست به پایان رسید. دوباره وارد شوید.';
    case 'session.revoked':
    case 'session.administrator': return 'نشست شما بسته شد. دوباره وارد شوید.';
    case 'session.concurrent_limit': return 'نشست شما برای باز شدن نشست دیگری بسته شد. دوباره وارد شوید.';
    case 'session.credentials_changed': return 'اطلاعات ورود شما تغییر کرد. دوباره وارد شوید.';
    case 'session.account_disabled': return 'حساب شما غیرفعال شده است.';
    case 'session.reuse_detected': return 'نشست به دلایل امنیتی بسته شد. دوباره وارد شوید.';
    default: return null;
  }
}
