import * as React from 'react';
import { dashboardApi, toDailyAgenda } from '../services/backend/dashboard';
import type { BackendDashboardCharts, BackendDashboardOverview, BackendDashboardSummary, DailyAgenda } from '../services/backend/dashboard';
import type { ApiResult } from '../services/api';
import type { ReadOptions } from '../services/readCache';

export interface DashboardRead<T> {
  /** The answer, or null until it has arrived. */
  data: T | null;
  loading: boolean;
  /** The backend's message when the read failed (a read that was only cancelled is not a failure). */
  error: string | null;
}

/**
 * One read of the dashboard, shared and cached by the read layer (services/readCache): asking again while it is on its way, or while
 * its answer is fresh, sends nothing; a write that can change it drops the answer, so coming back to the page asks again.
 */
function useDashboardRead<T>(read: (options: ReadOptions) => Promise<ApiResult<T>>, readVersion = 0): DashboardRead<T> {
  const [state, setState] = React.useState<DashboardRead<T>>({ data: null, loading: true, error: null });
  React.useEffect(() => {
    const controller = new AbortController();
    setState(current => ({ ...current, loading: true, error: null }));
    void read({ signal: controller.signal }).then(result => {
      if (controller.signal.aborted || result.error?.code === 'aborted') return;
      setState(result.ok && result.value
        ? { data: result.value, loading: false, error: null }
        : { data: null, loading: false, error: result.error?.message ?? 'Loading failed.' });
    });
    // Leaving the page cancels what is still on its way (when nobody else waits for it).
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readVersion]);
  return state;
}

/** The cards on top of the page AND the chart: one request for both (the backend counts the projects by status once). */
export const useDashboardOverview = (readVersion: number): DashboardRead<BackendDashboardOverview> => useDashboardRead(options => dashboardApi.overview(options), readVersion);

/** The cards on top of the page. */
export const useDashboardSummary = (): DashboardRead<BackendDashboardSummary> => useDashboardRead(options => dashboardApi.summary(options));

/** The chart's numbers. */
export const useDashboardCharts = (): DashboardRead<BackendDashboardCharts> => useDashboardRead(options => dashboardApi.charts(options));

/**
 * The panel beside the calendar: what runs on `day` (yyyy-MM-dd). Changing the day asks only for that day, and the request for the day
 * before is cancelled; an answer for any day but the current one is never returned, so quickly clicking through days can never show
 * an older day's list under the new day. While the new day's answer is on its way `data` is null (not the previous day's list).
 */
export function useDailyAgenda(day: string, readVersion: number): DashboardRead<DailyAgenda> {
  const [state, setState] = React.useState<{ day: string; readVersion: number; agenda: DailyAgenda | null; error: string | null }>({ day, readVersion, agenda: null, error: null });
  React.useEffect(() => {
    const controller = new AbortController();
    void dashboardApi.dailyAgenda(day, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted || result.error?.code === 'aborted') return;
      setState(result.ok && result.value
        ? { day, readVersion, agenda: toDailyAgenda(result.value), error: null }
        : { day, readVersion, agenda: null, error: result.error?.message ?? 'Loading failed.' });
    });
    return () => controller.abort();
  }, [day, readVersion]);

  const current = state.day === day && state.readVersion === readVersion;
  const agenda = current && state.agenda?.date === day ? state.agenda : null;
  const error = current ? state.error : null;
  return { data: agenda, loading: !agenda && !error, error };
}
