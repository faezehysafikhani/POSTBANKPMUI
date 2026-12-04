import React, { useEffect, useState } from 'react';
import { GitPullRequest, Eye, CalendarDays, Table2, ShieldCheck } from 'lucide-react';
import { PillTabs, type TabItem } from '../tmpb/components/admin/AdminUi';
import { SettingsPage as ProjectSettingsPage } from '../pages/CorePages';
import { CalendarManagementPage, ReferenceTablesPage } from '../pages/AdvancedPages';
import type { Calendar } from '../types';
import { ProjectRoleTemplatesPanel } from './projectAccess/ProjectRoleTemplatesPanel';
import { useDirectory } from '../directory/DirectoryContext';

export type ProjectSettingsTab = 'workflow' | 'visibility' | 'access' | 'calendar' | 'tables';

// The calendar editor is a page of its own; coming back from it must land on the calendar tab again.
let pendingTab: ProjectSettingsTab | null = null;
export const requestProjectSettingsTab = (tab: ProjectSettingsTab) => { pendingTab = tab; };

type WorkflowProps = React.ComponentProps<typeof ProjectSettingsPage>;

type Props = {
  workflow: WorkflowProps;
  calendars: Calendar[];
  onDeleteCalendar: React.ComponentProps<typeof CalendarManagementPage>["onDelete"];
  projectStatuses: string[];
  onNavigate: (page: string, context?: any) => void;
  /** Someone who only manages the project role templates (not an administrator) sees just that tab. */
  onlyAccess?: boolean;
};

const TABS: TabItem<ProjectSettingsTab>[] = [
  { id: 'workflow', label: 'گردش کار و تاییدات', icon: GitPullRequest },
  { id: 'visibility', label: 'سطح مشاهده', icon: Eye },
  { id: 'access', label: 'دسترسی نقش‌های پروژه', icon: ShieldCheck },
  { id: 'calendar', label: 'تقویم کاری', icon: CalendarDays },
  { id: 'tables', label: 'جداول پایه', icon: Table2 },
];

/** The project-management product's own settings, as sub-tabs of the settings page's «تنظیمات مدیریت پروژه» tab. */
export function ProjectSettingsTabs({ workflow, calendars, onDeleteCalendar, projectStatuses, onNavigate, onlyAccess = false }: Props) {
  const [tab, setTab] = useState<ProjectSettingsTab>(() => {
    const requested = pendingTab;
    pendingTab = null;
    return onlyAccess ? 'access' : requested ?? 'workflow';
  });
  useEffect(() => { pendingTab = null; }, []);
  // People are read once at sign-in; accounts created since (in the administration screens) must be pickable as approvers.
  const { reload: reloadDirectory } = useDirectory();
  useEffect(() => { void reloadDirectory(); }, [reloadDirectory]);

  return (
    <div className="space-y-4" dir="rtl">
      <PillTabs tabs={onlyAccess ? TABS.filter(t => t.id === 'access') : TABS} active={tab} onChange={setTab} />
      {/* The old pages carry their own title and a back button; inside a tab only their content is wanted. */}
      <style>{`.pm-embedded .back-button{display:none}`}</style>
      <div className="pm-embedded">
        {tab === 'workflow' && <ProjectSettingsPage {...workflow} only="workflow" />}
        {tab === 'visibility' && <ProjectSettingsPage {...workflow} only="visibility" />}
        {tab === 'access' && <ProjectRoleTemplatesPanel />}
        {tab === 'calendar' && <CalendarManagementPage calendars={calendars} onNavigate={onNavigate} onDelete={onDeleteCalendar} />}
        {tab === 'tables' && <ReferenceTablesPage projectStatuses={projectStatuses} onNavigate={onNavigate} />}
      </div>
    </div>
  );
}
