import { useEffect, useState } from 'react';
import { isProjectAccessOff, projectAccessApi } from '../../services/backend/projectAccess';

/**
 * What the signed-in user may do inside one project, to show or hide actions. While it is not known yet (loading), or while
 * project roles are switched off on the backend, nothing is hidden: the backend refuses what is not allowed either way, so this
 * is never the security boundary.
 */
export function useProjectPermissions(projectId: string | undefined): { can: (permission: string) => boolean; ready: boolean; enabled: boolean } {
  const [held, setHeld] = useState<ReadonlySet<string> | null>(null);
  const [enabled, setEnabled] = useState(true);

  useEffect(() => {
    let alive = true;
    setHeld(null);
    if (!projectId) return () => { alive = false; };
    void projectAccessApi.mine(projectId).then(result => {
      if (!alive) return;
      if (result.ok) { setEnabled(true); setHeld(new Set(result.value ?? [])); }
      else setEnabled(!isProjectAccessOff(result.error));
    });
    return () => { alive = false; };
  }, [projectId]);

  return {
    can: permission => !enabled || held === null || held.has(permission),
    ready: held !== null || !enabled,
    enabled
  };
}
