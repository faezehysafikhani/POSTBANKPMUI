import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Notice, PrimaryButton } from '../../tmpb/components/admin/AdminUi';
import { isProjectAccessOff, projectAccessApi, type BackendTemplates } from '../../services/backend/projectAccess';
import { RolePermissionTable } from './RolePermissionTable';

/**
 * The organisation's default for what each project role may do inside a project. A project can differ from it (its own tab in the
 * project's settings), and the project's own setting wins. Changing a default changes every project that has not set its own.
 */
export const ProjectRoleTemplatesPanel: React.FC = () => {
  const [data, setData] = useState<BackendTemplates | null>(null);
  const [draft, setDraft] = useState<Record<string, Set<string>>>({});
  const [off, setOff] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const load = async () => {
    const result = await projectAccessApi.templates();
    if (!result.ok) {
      if (isProjectAccessOff(result.error)) setOff(true);
      else setMessage({ type: 'error', text: result.error?.message || 'دریافت دسترسی‌های پیش‌فرض ممکن نشد.' });
      return;
    }
    setData(result.value!);
    setDraft(Object.fromEntries(result.value!.roles.map(role => [role.key, new Set(role.permissionNames)])));
  };
  useEffect(() => { void load(); }, []);

  if (off) return <Notice type="info">دسترسی نقش‌های پروژه در این سامانه فعال نشده است.</Notice>;
  if (!data) return message ? <Notice type="error">{message.text}</Notice> : <div className="p-6 text-center"><Loader2 className="inline h-5 w-5 animate-spin" /></div>;

  const changed = data.roles.filter(role => {
    const saved = new Set(role.permissionNames);
    const edited = draft[role.key] ?? saved;
    return edited.size !== saved.size || [...edited].some(name => !saved.has(name));
  });

  // The "responsible for the activity" role has cells only for the permissions that apply to one activity.
  const appliesTo = (roleKey: string) => (name: string) =>
    roleKey !== 'Responsible' || !!data.permissions.find(permission => permission.name === name)?.appliesToResponsible;

  const toggle = (roleKey: string, permission: string, granted: boolean) =>
    setDraft(prev => {
      const next = new Set(prev[roleKey]);
      if (granted) next.add(permission); else next.delete(permission);
      return { ...prev, [roleKey]: next };
    });

  const save = async () => {
    setSaving(true);
    setMessage(null);
    for (const role of changed) {
      // fetch-ok: save of the templates the user edited (a write, one per edited role)
      const result = await projectAccessApi.saveTemplate(role.key, [...(draft[role.key] ?? [])]);
      if (!result.ok) {
        setSaving(false);
        setMessage({ type: 'error', text: result.error?.message || 'ذخیره انجام نشد.' });
        return;
      }
    }
    await load();
    setSaving(false);
    setMessage({ type: 'success', text: 'دسترسی پیش‌فرض نقش‌ها ذخیره شد.' });
  };

  return (
    <div className="space-y-4" dir="rtl">
      <p className="text-sm text-slate-600">
        این جدول مشخص می‌کند هر نقش در پروژه‌ها چه کاری می‌تواند بکند. «مسئول فعالیت» نقشی نیست که به کسی داده شود: هر کس مسئول یک فعالیت یا
        وظیفه باشد، فقط در همان یک مورد این دسترسی‌ها را دارد (خانه‌ی خط‌تیره یعنی آن دسترسی برای یک مورد معنا ندارد). هر پروژه می‌تواند در تنظیمات خودش با این پیش‌فرض فرق داشته باشد
        و تنظیم خود پروژه مقدم است. هر کس چند نقش داشته باشد، مجموع دسترسی‌های نقش‌هایش را دارد.
      </p>
      {message && <Notice type={message.type} onClose={() => setMessage(null)}>{message.text}</Notice>}
      <RolePermissionTable
        permissions={data.permissions}
        roles={data.roles.map(role => ({
          key: role.key,
          title: role.title,
          held: name => draft[role.key]?.has(name) ?? false,
          applies: appliesTo(role.key),
        }))}
        onToggle={toggle}
      />
      <div className="flex justify-end">
        <PrimaryButton disabled={saving || changed.length === 0} onClick={() => void save()}>
          {saving ? 'در حال ذخیره…' : 'ذخیره'}
        </PrimaryButton>
      </div>
    </div>
  );
};
