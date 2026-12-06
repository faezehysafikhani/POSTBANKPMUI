import * as React from 'react';
import { useAuth } from './AuthContext';
import { menuCountsApi } from '../services/backend/menuCounts';

export interface MenuCounts {
  /** What is waiting for the signed-in user's approval. */
  approvals: number;
  /** Approved projects the user may see that are overdue. */
  portfolio: number;
  /** The user's new or overdue work items. */
  taskCenter: number;
  /** The task centre's own answer carries the number: put it on the menu without asking for it again. */
  setTaskCenter: (count: number) => void;
  /** The task centre page says it supplies the number itself while it is open; returns the function that gives that up. */
  claimTaskCenter: () => () => void;
  /** Asks the backend for the numbers again (after something that may change them). */
  refresh: () => void;
}

const MenuCountsContext = React.createContext<MenuCounts>({ approvals: 0, portfolio: 0, taskCenter: 0, setTaskCenter: () => {}, claimTaskCenter: () => () => {}, refresh: () => {} });

/**
 * The red numbers on the menu. Each comes from its own small backend call, asked for when a session starts and
 * again, coalesced, on refresh(); none of them needs the project data, so they never wait for or trigger the big project reads. A call that fails
 * keeps the last number it had.
 */
export const MenuCountsProvider = ({ children }: { children: React.ReactNode }) => {
  const { session } = useAuth();
  const [approvals, setApprovals] = React.useState(0);
  const [portfolio, setPortfolio] = React.useState(0);
  const [taskCenter, setTaskCenter] = React.useState(0);

  // Many things ask for a refresh at once (every change of the project and action lists); they are answered by one round of requests.
  // The reads themselves are shared and cached (see services/readCache), and a write that can change a number drops its cached
  // answer, so asking again is cheap when nothing changed and exact when something did.
  const timer = React.useRef<ReturnType<typeof setTimeout>>();
  const generation = React.useRef(0);
  const taskCenterClaims = React.useRef(0);
  const refresh = React.useCallback(() => {
    if (!session) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const mine = ++generation.current;
      // Three separate requests: each number appears as soon as its own answer arrives. An answer that a newer round has overtaken is dropped.
      void menuCountsApi.approvals().then(r => { if (mine === generation.current && r.ok && r.value) setApprovals(r.value.count); });
      void menuCountsApi.portfolio().then(r => { if (mine === generation.current && r.ok && r.value) setPortfolio(r.value.overdueProjects); });
      if (taskCenterClaims.current === 0) void menuCountsApi.taskCenter().then(r => { if (mine === generation.current && r.ok && r.value) setTaskCenter(r.value.count); });
    }, 250);
  }, [session]);

  React.useEffect(() => {
    if (session) refresh();
    else {
      if (timer.current) clearTimeout(timer.current);
      generation.current++;
      setApprovals(0);
      setPortfolio(0);
      setTaskCenter(0);
    }
  }, [session, refresh]);

  const claimTaskCenter = React.useCallback(() => { taskCenterClaims.current++; return () => { taskCenterClaims.current--; }; }, []);
  const setTaskCenterCount = React.useCallback((count: number) => setTaskCenter(count), []);
  const value = React.useMemo(() => ({ approvals, portfolio, taskCenter, setTaskCenter: setTaskCenterCount, claimTaskCenter, refresh }), [approvals, portfolio, taskCenter, setTaskCenterCount, claimTaskCenter, refresh]);
  return React.createElement(MenuCountsContext.Provider, { value }, children);
};

export const useMenuCounts = () => React.useContext(MenuCountsContext);
