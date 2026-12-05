import * as React from 'react';
import { portfolioApi, toPortfolioAction, toPortfolioProject } from '../services/backend/portfolio';
import { runOperation } from '../operations/OperationService';
import type { BackendPortfolioOverview, PortfolioAction, PortfolioProject } from '../services/backend/portfolio';

export interface PortfolioOverview {
  loading: boolean;
  error: string | null;
  projects: PortfolioProject[];
  actions: PortfolioAction[];
  /** Reads the page again (after a delete, for example). */
  reload: () => Promise<void>;
}

/**
 * One request at a time: callers that ask while a request is already on its way share it. React mounts a page twice in development
 * (StrictMode), which used to send the request twice; the same guard also covers a page shown twice at once.
 */
type Overview = Awaited<ReturnType<typeof portfolioApi.overview>>;
/**
 * The request runs as an operation, so the processing screen («در حال دریافت اطلاعات...») covers the page until the answer is
 * here. The operation's key makes a second caller join the request already on its way.
 */
function sharedOverview(key: string): Promise<Overview> {
  return runOperation(
    { kind: 'load', key, successMessage: false, changesData: false },
    async () => {
      const result = await portfolioApi.overview();
      return { ok: result.ok, code: result.error?.code, message: result.error?.message, result };
    }
  ).then(outcome => outcome.result ?? { ok: false, error: { status: 0, code: outcome.code ?? 'failed', message: outcome.message ?? '' } });
}

/**
 * The portfolio page's data: one call (`GET /api/portfolio/overview`) when the page opens, with only the fields it shows. It does not
 * read the projects' registers, plans or contracts, and not the users or the unit tree either: each row carries its unit's path and
 * its manager's / responsible's label.
 */
export function usePortfolioOverview(readVersion: number): PortfolioOverview {
  const [raw, setRaw] = React.useState<BackendPortfolioOverview>({ projects: [], actions: [] });
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const instance = React.useId();
  const request = React.useRef(0);
  const read = React.useCallback(async (key: string) => {
    const current = ++request.current;
    setLoading(true);
    const result = await sharedOverview(key);
    if (current !== request.current) return;
    if (result.ok && result.value) {
      setRaw(result.value);
      setError(null);
    } else {
      setError(result.error?.message ?? 'Loading the portfolio failed.');
    }
    setLoading(false);
  }, []);

  const reload = React.useCallback(() => read(`portfolio.overview.${instance}.reload.${request.current}`), [instance, read]);
  React.useEffect(() => {
    void read(`portfolio.overview.${instance}.${readVersion}`);
    return () => { request.current++; };
  }, [instance, read, readVersion]);

  const projects = React.useMemo(() => raw.projects.map(toPortfolioProject), [raw]);
  const actions = React.useMemo(() => raw.actions.map(toPortfolioAction), [raw]);

  return { loading, error, projects, actions, reload };
}
