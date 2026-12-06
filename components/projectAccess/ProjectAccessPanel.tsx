import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Notice, PrimaryButton, SecondaryButton } from '../../tmpb/components/admin/AdminUi';
import { isProjectAccessOff, projectAccessApi, type BackendProjectAccessMatrix } from '../../services/backend/projectAccess';
import { RolePermissionTable } from './RolePermissionTable';

const MANAGE = 'ProjectAccess.ManageProject';

/**
 * What each role (owner, manager, team member) may do in this one project. It starts from the organisation's default; a cell set
 * here differs from it (marked) and wins for this project. Shown only where project roles are switched on; changing it needs
 * the right to manage access in the project.
 */
export const ProjectAccessPanel: React.FC<{ projectId: string }> = ({ projectId }) => {
  const [matrix, setMatrix] = useState<BackendProjectAccessMatrix | null>(null);
  const [draft, setDraft] = useState<Record<string, Set<string>>>({});
  const [canManage, setCanManage] = useState(false);
  const [off, setOff] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const load = async () => {
    const [result, mine] = await Promise.all([projectAccessApi.project(projectId), projectAccessApi.mine(projectId)]);
    if (!result.ok) {
      if (isProjectAccessOff(result.error)) setOff(true);
      else setMessage({ type: 'error', text: result.error?.message || 'دریافت دسترسی نقش‌ها ممکن نشد.' });
      return;
    }
    setMatrix(result.value!);
    setCanManage(mine.ok && (mine.value ?? []).includes(MANAGE));
    setDraft(Object.fromEntries(result.value!.roles.map(role => [role.key, new Set(role.permissions.filter(cell => cell.granted).map(cell => cell.name))])));
  };
  useEffect(() => { setMatrix(null); setOff(false); setMessage(null); void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [projectId]);

  if (off) return null; // project roles are not switched on: nothing to show
  if (!matrix) return message ? <Notice type="error">{message.text}</Notice> : <div className="p-4 text-center"><Loader2 className="inline h-5 w-5 animate-spin" /></div>;

  const templateOf = (roleKey: string, permission: string) =>
    matrix.roles.find(role => role.key === roleKey)?.permissions.find(cell => cell.name === permission)?.templateGranted ?? false;
  const appliesTo = (roleKey: string) => (name: string) =>
    roleKey !== 'Responsible' || !!matrix.permissions.find(permission => permission.name === name)?.appliesToResponsible;
  const dirty = matrix.roles.filter(role => {
    const saved = new Set(role.permissions.filter(cell => cell.granted).map(cell => cell.name));
    const edited = draft[role.key] ?? saved;
    return edited.size !== saved.size || [...edited].some(name => !saved.has(name));
  });
  const overrides = matrix.roles.reduce((sum, role) => sum + role.overrideCount, 0);

  const toggle = (roleKey: string, permission: string, granted: boolean) =>
    setDraft(prev => {
      const next = new Set(prev[roleKey]);
      if (granted) next.add(permission); else next.delete(permission);
      return { ...prev, [roleKey]: next };
    });

  const run = async (work: () => Promise<{ ok: boolean; error?: { message: string } }>, done: string) => {
    setBusy(true);
    setMessage(null);
    const result = await work();
    if (!result.ok) { setBusy(false); setMessage({ type: 'error', text: result.error?.message || 'انجام نشد.' }); return; }
    await load();
    setBusy(false);
    setMessage({ type: 'success', text: done });
  };

  const save = () => run(async () => {
    for (const role of dirty) {
      const cells = matrix.permissions.filter(permission => appliesTo(role.key)(permission.name)).map(permission => ({ permissionName: permission.name, granted: draft[role.key]?.has(permission.name) ?? false }));
      // fetch-ok: save of the roles the user edited (a write, one per edited role)
      const result = await projectAccessApi.saveOverrides(projectId, role.key, cells);
      if (!result.ok) return result;
    }
    return { ok: true };
  }, 'دسترسی نقش‌ها در این پروژه ذخیره شد.');

  return (
    <section className="space-y-3" dir="rtl">
      <h4 className="text-base font-semibold">دسترسی نقش‌ها در این پروژه</h4>
      <p className="text-sm text-slate-600">
        پیش‌فرض از تنظیم سازمان می‌آید. هر خانه‌ای که اینجا فرق کند (با ● مشخص می‌شود) فقط برای همین پروژه اعمال می‌شود و بر پیش‌فرض مقدم است.
        مدیر سامانه همیشه به همه‌ی بخش‌ها دسترسی دارد.
        {!canManage && ' شما اجازه‌ی تغییر این بخش را ندارید.'}
      </p>
      {message && <Notice type={message.type} onClose={() => setMessage(null)}>{message.text}</Notice>}
      <RolePermissionTable
        permissions={matrix.permissions}
        readOnly={!canManage || busy}
        roles={matrix.roles.map(role => ({
          key: role.key,
          title: role.title,
          held: name => draft[role.key]?.has(name) ?? false,
          applies: appliesTo(role.key),
          differs: name => (draft[role.key]?.has(name) ?? false) !== templateOf(role.key, name),
        }))}
        onToggle={toggle}
      />
      {canManage && (
        <div className="flex justify-end gap-2">
          <SecondaryButton disabled={busy || overrides === 0} onClick={() => void run(() => projectAccessApi.resetProject(projectId), 'همه‌ی نقش‌ها به پیش‌فرض سازمان برگشتند.')}>
            برگشت به پیش‌فرض سازمان
          </SecondaryButton>
          <PrimaryButton disabled={busy || dirty.length === 0} onClick={() => void save()}>ذخیره</PrimaryButton>
        </div>
      )}
    </section>
  );
};
