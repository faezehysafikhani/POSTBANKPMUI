import React, { useMemo } from 'react';
import { moduleTitle } from '../../tmpb/utils/permissions';
import type { BackendProjectPermissionInfo } from '../../services/backend/projectAccess';

export interface RoleColumn {
  key: string;
  title: string;
  /** Whether the permission is held by the role (as edited). */
  held: (permission: string) => boolean;
  /** False where the role has no cell for the permission (shown as a dash). */
  applies?: (permission: string) => boolean;
  /** Set when the cell differs from the organisation's default (shown as a marker). */
  differs?: (permission: string) => boolean;
}

/**
 * Permissions (grouped by module) down the side, the roles across, one checkbox per cell. Used for the organisation's default
 * templates and for one project's own settings, so both look and behave alike.
 */
export const RolePermissionTable: React.FC<{
  permissions: BackendProjectPermissionInfo[];
  roles: RoleColumn[];
  readOnly?: boolean;
  onToggle: (roleKey: string, permission: string, granted: boolean) => void;
}> = ({ permissions, roles, readOnly, onToggle }) => {
  const groups = useMemo(() => {
    const byModule = new Map<string, BackendProjectPermissionInfo[]>();
    for (const permission of permissions) byModule.set(permission.module, [...(byModule.get(permission.module) ?? []), permission]);
    return [...byModule.entries()];
  }, [permissions]);

  return (
    <div className="overflow-x-auto" dir="rtl">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-slate-600">
            <th className="py-2 px-3 text-right font-semibold">دسترسی</th>
            {roles.map(role => <th key={role.key} className="py-2 px-3 text-center font-semibold whitespace-nowrap">{role.title}</th>)}
          </tr>
        </thead>
        <tbody>
          {groups.map(([module, items]) => (
            <React.Fragment key={module}>
              <tr className="bg-slate-50"><td colSpan={roles.length + 1} className="py-1.5 px-3 font-semibold text-slate-700">{moduleTitle(module)}</td></tr>
              {items.map(permission => (
                <tr key={permission.name} className="border-b border-slate-100">
                  <td className="py-1.5 px-3 text-slate-700">{permission.description}</td>
                  {roles.map(role => {
                    const differs = role.differs?.(permission.name) ?? false;
                    if (role.applies && !role.applies(permission.name)) {
                      return <td key={role.key} className="py-1.5 px-3 text-center text-slate-300" title="این نقش برای این مورد خانه‌ای ندارد">—</td>;
                    }
                    return (
                      <td key={role.key} className="py-1.5 px-3 text-center">
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-emerald-600"
                          checked={role.held(permission.name)}
                          disabled={readOnly}
                          title={differs ? 'در این پروژه با پیش‌فرض سازمان فرق دارد' : undefined}
                          onChange={event => onToggle(role.key, permission.name, event.target.checked)}
                        />
                        {differs && <span className="mr-1 text-amber-600" aria-label="متفاوت از پیش‌فرض">●</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </React.Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
};
