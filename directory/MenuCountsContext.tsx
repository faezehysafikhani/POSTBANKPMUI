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
  /** Asks the backend for the numbers again (after something that may change them). */
  refresh: () => void;
}

const MenuCountsContext = React.createContext<MenuCounts>({ approvals: 0, portfolio: 0, taskCenter: 0, refresh: () => {} });

/**
 * The red numbers on the menu. Each comes from its own small backend call, asked for as soon as a page (re)loads with a session and
 * again on refresh(); none of them needs the project data, so they never wait for or trigger the big project reads. A call that fails
 * keeps the last number it had.
 */
export const MenuCountsProvider = ({ children }: { children: React.ReactNode }) => {
  const { session } = useAuth();
  const [approvals, setApprovals] = React.useState(0);
  const [portfolio, setPortfolio] = React.useState(0);
  const [taskCenter, setTaskCenter] = React.useState(0);

  const refresh = React.useCallback(() => {
    if (!session) return;
    // Three separate requests: each number appears as soon as its own answer arrives.
    void menuCountsApi.approvals().then(r => { if (r.ok && r.value) setApprovals(r.value.count); });
    void menuCountsApi.portfolio().then(r => { if (r.ok && r.value) setPortfolio(r.value.overdueProjects); });
    void menuCountsApi.taskCenter().then(r => { if (r.ok && r.value) setTaskCenter(r.value.count); });
  }, [session]);

  React.useEffect(() => {
    if (session) refresh();
    else {
      setApprovals(0);
      setPortfolio(0);
      setTaskCenter(0);
    }
  }, [session, refresh]);

  const value = React.useMemo(() => ({ approvals, portfolio, taskCenter, refresh }), [approvals, portfolio, taskCenter, refresh]);
  return React.createElement(MenuCountsContext.Provider, { value }, children);
};

export const useMenuCounts = () => React.useContext(MenuCountsContext);
