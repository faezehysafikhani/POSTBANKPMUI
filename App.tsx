import { CreationDialog } from './components/CreationDialog';
import { OutputButtons } from './components/OutputButtons';
import { SettingsProfilePage } from './pages/SettingsProfilePage';
import { ManagementDashboard } from './pages/ManagementDashboard';
import React, { useState, useContext, useEffect, useMemo } from 'react';
import { AuthProvider, useAuth } from './directory/AuthContext';
import { DirectoryProvider, useDirectory } from './directory/DirectoryContext';
import { ProjectsProvider, useProjects } from './directory/ProjectsContext';
import { ActionsProvider, useActions } from './directory/ActionsContext';
import { StrategyProvider, useStrategy } from './directory/StrategyContext';
import { GovernanceProvider, useGovernance } from './directory/GovernanceContext';
import { MenuCountsProvider, useMenuCounts } from './directory/MenuCountsContext';
import { GlobalOperationProvider } from './operations/GlobalOperationProvider';
import { invalidateReads } from './services/readCache';
import { usePageDataOperation } from './operations/usePageDataOperation';
import { notifySuccess, runOperation } from './operations/OperationService';
import { projectErrorText } from './services/backend/errors';
import type { ProjectOutcome } from './directory/ProjectsContext';
import { toUiUser, uiRoleOfSession } from './services/backend/mappers';
import { User, Project, ProjectType, ProjectRisk, ProjectStatusUpdate, ProjectDocument, ProjectActivity, KanbanTask, Calendar, ProjectApprovalStatus, ProjectApprovalRecord, EnrichedProject, ProgressUpdateStatus, ProgressUpdate, EnrichedTask, Strategy, AlignmentLevel, ProjectStrategyAlignment, KnowledgeDocumentType, SpecificHoliday, TaskPriority, KanbanStatus, UserRole, ActionItem, WorkStatus, PROJECT_WORK_STATUSES, KnowledgeDocument, Delegation } from './types';
import { enrichProjectWithProgress, pickCalendar, getISODateString, getISODateTimeString, calculateScheduleTreeAndProgress, toPersianDigits } from './utils';
import { projects as projectsApi } from './services/backend/projects';
import { LocalizationProvider, LocalizationContext, ThemeProvider } from './context';
import { LoginPage, MainMenu } from './pages/CorePages';
import { ProjectSettingsTabs, requestProjectSettingsTab } from './components/ProjectSettingsTabs';
import { requestSettingsTab } from './tmpb/utils/profileEvents';
import { clearReferenceSession } from './components/TmpbSettings';
import { TaskCenterPage, ApprovalCenterPage } from './pages/UserAndTaskPages';
import { EditCalendarPage, StrategyManagementHubPage, DefineStrategiesPage, AlignmentMatrixPage, ColorFormatPage, KnowledgeManagementPage } from './pages/AdvancedPages';
import { ActionDefinitionPage } from './pages/ActionPages';
import { CreateProjectPage, ProjectDetailsPage, ProjectPortfolioPage, DeleteProjectsPage, ProjectDashboardPage, ProjectSpecificDashboardPage, DashboardHubPage, ScheduleSnapshotPage, ActionDashboardPage } from './pages/ProjectPages';
import { ReportsDashboardPage } from './pages/ReportsPages';
import { Header, Footer, Sidebar } from './components/Core';
import { ApprovalCommentModal, InfoModal } from './components/Modals';
import { SessionLimitModal, SessionWatcher } from './components/SessionComponents';
// ------------------------------------------------------------------ page memory (survives a refresh of this tab)
const PAGE_KEY = 'pms_current_page';
/** Pages that read their own data (or need none): opening them does not read every project. */
const PAGES_WITH_OWN_DATA = new Set(['main', 'dashboard', 'portfolio', 'settings_profile', 'create_project', 'strategy_management', 'define_strategies', 'color_format', 'knowledge_management', 'edit_calendar']);
/** The pages that wait for the full project and action data with the processing screen. */
/** The project edit pages work on one project: they read the project list and, tab by tab, the parts of that one project (see ProjectDetailsPage). */
const PROJECT_EDIT_PAGES = new Set(['create_waterfall_details', 'create_agile_details']);
// Pages that still read every project and action before they show (none: the task centre and the approval centre ask the backend for their own list).
const FULL_DATA_PAGES = new Set<string>();
/**
 * What a page needs of the directory (the people, the organisation chart, the work calendars). A page not listed needs all of it.
 * The dashboard needs the work calendars only; the portfolio needs nothing: its rows carry their unit's path and the person's label.
 * (The contexts that put unit names on projects and actions ask for the directory themselves when they are asked to load.)
 */
const DIRECTORY_NEEDS: Record<string, 'calendars' | 'none'> = { dashboard: 'calendars', portfolio: 'none', task_center: 'none' };
/** Of those, the ones that use the approval chains / switches, and the ones that use the strategies or the knowledge library. */
const GOVERNANCE_PAGES = new Set(['settings_profile']);
const STRATEGY_PAGES = new Set(['strategy_management', 'define_strategies', 'knowledge_management', 'alignment_matrix']);
/** What of a page's context is kept: plain values, and the ids of the objects it was opened for. */
const ID_OF: Record<string, string> = { project: 'projectId', action: 'actionId', relatedProject: 'relatedProjectId', calendar: 'calendarId' };
const PLAIN_KEYS = ['from', 'type', 'initialTab', 'fromProject', 'projectId', 'actionId', 'relatedProjectId', 'calendarId'];

function storedContextOf(context: any): Record<string, unknown> | null {
    if (!context || typeof context !== 'object') return null;
    const kept: Record<string, unknown> = {};
    for (const key of PLAIN_KEYS) if (context[key] !== undefined && context[key] !== null && typeof context[key] !== 'object') kept[key] = context[key];
    for (const [key, idKey] of Object.entries(ID_OF)) if (context[key]?.id !== undefined && kept[idKey] === undefined) kept[idKey] = String(context[key].id);
    return Object.keys(kept).length ? kept : null;
}

function storePage(page: string, context: any) {
    try {
        if (page === 'login') return;
        // A saved schedule copy is not kept by id: after a refresh its project opens instead.
        if (page === 'view_snapshot' && context?.project) {
            sessionStorage.setItem(PAGE_KEY, JSON.stringify({ page: `create_${context.project.type}_details`, context: { projectId: String(context.project.id), type: context.project.type, from: 'portfolio' } }));
            return;
        }
        sessionStorage.setItem(PAGE_KEY, JSON.stringify({ page, context: storedContextOf(context) }));
    } catch { /* storage unavailable: a refresh then opens the dashboard */ }
}

function readStoredPage(): { page: string; context: Record<string, unknown> | null } | null {
    try {
        const saved = JSON.parse(sessionStorage.getItem(PAGE_KEY) || 'null');
        return saved && typeof saved.page === 'string' && saved.page !== 'view_snapshot' ? saved : null;
    } catch { return null; }
}

function clearStoredPage() {
    try { sessionStorage.removeItem(PAGE_KEY); } catch { /* storage unavailable */ }
}

/** Puts the objects back on a context that carries only their ids (once the data that holds them has been read). */
function resolveContext(context: any, projects: Project[], actions: ActionItem[], calendars: Calendar[]): any {
    if (!context || typeof context !== 'object') return context;
    const resolved = { ...context };
    if (context.projectId && !context.project) resolved.project = projects.find(p => String(p.id) === String(context.projectId));
    if (context.relatedProjectId && !context.relatedProject) resolved.relatedProject = projects.find(p => String(p.id) === String(context.relatedProjectId));
    if (context.actionId && !context.action) resolved.action = actions.find(a => String(a.id) === String(context.actionId));
    if (context.calendarId && !context.calendar) resolved.calendar = calendars.find(c => String(c.id) === String(context.calendarId));
    return resolved;
}

/** True while a page waits for the data its ids point to (it must not open empty, a form would start as a new item). */
function isContextPending(context: any, resolved: any, projectsLoaded: boolean, actionsLoaded: boolean): boolean {
    if (!context || typeof context !== 'object') return false;
    if ((context.projectId && !resolved.project) || (context.relatedProjectId && !resolved.relatedProject)) return !projectsLoaded;
    if (context.actionId && !resolved.action) return !actionsLoaded;
    return false;
}

/** Whether the project a page was opened for is on the list yet (a full read, the list, or that project read on its own). */
function editedProjectReady(context: any, state: { loaded: boolean; hasProject: (id: string) => boolean }): boolean {
    const id = context?.projectId ?? context?.project?.id;
    return state.loaded || (id ? state.hasProject(String(id)) : false);
}

const AppContent = () => {
    const { t, language } = useContext(LocalizationContext);
    // --- STATE MANAGEMENT ---
    // People, work calendars and the organisation chart belong to the backend: this screen only reads them and asks for changes.
    const auth = useAuth();
    const directory = useDirectory();
    const users = directory.users;
    const calendars = directory.calendars;
    const owningUnits = directory.unitPaths;
    const unitNodes = directory.unitNodes;
    // Projects belong to the backend too (charter, people, unit, calendar, dates, status, team, approval state).
    const projectsState = useProjects();
    const projects = projectsState.projects;
    const setProjects = projectsState.setProjects;
    // Actions and the requests to change their status belong to the backend (with their approval).
    const actionsState = useActions();
    const actions = actionsState.actions;
    // Strategies, the project-strategy alignment and the knowledge library belong to the backend.
    const strategyState = useStrategy();
    const strategies = strategyState.strategies;
    const alignments = strategyState.alignments;
    const knowledgeDocuments = strategyState.knowledgeDocuments;
    // Approval chains, who sees what, hand-overs of work and each project's own switches belong to the backend.
    const governance = useGovernance();
    const allowApprovedProgress = governance.allowApprovedProgress;
    const delegations = governance.delegations;
    // Progress reports on activities, status requests on agile tasks and on actions belong to the backend (with their approval).
    const progressUpdates = useMemo(() => [...projectsState.progressUpdates, ...actionsState.updates], [projectsState.progressUpdates, actionsState.updates]);
    // The work statuses are the backend's fixed set (it moves a project between them); they are not editable here.
    const projectStatuses: string[] = PROJECT_WORK_STATUSES;
    // The signed-in person as the directory shows them (with their unit), until the directory has loaded: just what the session says.
    // Their role on the screens comes from their effective permissions: roles, and what their position and post give.
    const currentUser: User | null = useMemo(() => {
        if (!auth.session) return null;
        const user = users.find(u => u.id === auth.session!.user.id) ?? toUiUser(auth.session.user);
        return { ...user, role: uiRoleOfSession(auth.session.user, auth.session.permissions) };
    }, [auth.session, users]);
    // The page (and what it was opened for) survives a refresh: it is kept for this browser tab, by id only, and the page reads its own data again.
    const [page, setPage] = useState(() => readStoredPage()?.page ?? 'dashboard');
    const [pageReadVersion, setPageReadVersion] = useState(0);
    const [pageContext, setPageContext] = useState<any>(() => readStoredPage()?.context ?? null);
    useEffect(() => { storePage(page, pageContext); }, [page, pageContext]);
    // Only screens that work on whole projects read the full project and action data; the others have calls of their own.
    useEffect(() => {
        if (!currentUser) return;
        // The people and the organisation chart are read only for pages that use them; the dashboard asks for the work calendars alone.
        const directoryNeed = DIRECTORY_NEEDS[page] ?? 'all';
        if (directoryNeed === 'calendars') directory.ensureCalendars();
        else if (directoryNeed === 'all') directory.ensureAll();
        if (PROJECT_EDIT_PAGES.has(page)) {
            // The project being edited, and which tabs it has: nothing else. Each tab reads its own data when it opens (ProjectDetailsPage).
            // It waits for the organisation chart, which names the project's unit.
            const projectId = pageContext?.projectId ?? pageContext?.project?.id;
            if (projectId && directory.ready) void projectsState.ensureProject(String(projectId));
            governance.ensureProjectSettings(projectId ? String(projectId) : '');
            return;
        }
        if (page === 'task_center') {
            // The task centre asks for its own list in ONE request (TaskCenterPage). The people, projects and actions a form or a history
            // window needs are read when that is opened, not for the list.
            return;
        }
        if (page === 'approval_center') {
            // The approval centre asks for its own list in ONE request (ApprovalCenterPage); only the kinds that list cannot describe yet
            // make it read a project's details or the actions, and it asks for those itself.
            return;
        }
        if (!PAGES_WITH_OWN_DATA.has(page)) {
            projectsState.ensureLoaded();
            actionsState.ensureLoaded();
            governance.ensureLoaded();
            // Strategies, alignments and the knowledge library are read only by the pages that show them (STRATEGY_PAGES).
            if (STRATEGY_PAGES.has(page)) strategyState.ensureLoaded();
            return;
        }
        // Pages with their own data that still use the shared settings or the strategy data.
        if (GOVERNANCE_PAGES.has(page)) governance.ensureLoaded();
        if (STRATEGY_PAGES.has(page)) strategyState.ensureLoaded();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [page, !!currentUser, directory.ready]);
    // The pages that read the full project and action data show the processing screen («در حال دریافت اطلاعات...») until it is all here.
    const pageNeedsFullData = !!currentUser && FULL_DATA_PAGES.has(page);
    const dataFailed = projectsState.error ?? actionsState.error;
    const dataReady = projectsState.loaded && !projectsState.loading && actionsState.loaded && !actionsState.loading && governance.loaded && !governance.loading;
    usePageDataOperation(`page.${page}`, pageNeedsFullData && !dataReady && !dataFailed, dataFailed);
    // What a page was opened for, as objects: a context that carries only ids (a refresh, or the portfolio's buttons) is resolved
    // from the data once it has been read.
    const resolvedContext = useMemo(() => resolveContext(pageContext, projects, actions, calendars), [pageContext, projects, actions, calendars]);
    const contextPending = isContextPending(pageContext, resolvedContext, editedProjectReady(pageContext, projectsState), actionsState.loaded);
    // What the page was opened for no longer exists (deleted, or no longer visible): back to the portfolio rather than an empty form.
    useEffect(() => {
        if (!pageContext || typeof pageContext !== 'object' || contextPending) return;
        const goneProject = (pageContext.projectId && !resolvedContext?.project) || (pageContext.relatedProjectId && !resolvedContext?.relatedProject);
        const goneAction = pageContext.actionId && !resolvedContext?.action;
        if (goneProject || goneAction) {
            setPage('portfolio');
            setPageContext(null);
        }
    }, [pageContext, resolvedContext, contextPending]);
    const [loginError, setLoginError] = useState<string | null>(null);
    const [infoModal, setInfoModal] = useState<{
        title: string;
        message: string;
    } | null>(null);
    const [approvalCommentModalState, setApprovalCommentModalState] = useState<{
        type: 'project' | 'progress';
        id: string;
        status: 'Approved' | 'Rejected';
        initialComment?: string;
    } | null>(null);
    // --- NOTIFICATION COUNTS ---
    const allProcessedActivities = useMemo(() => {
        const activityMap = new Map<string, ProjectActivity>();
        projects.forEach(p => {
            if (p.schedule && p.schedule.length > 0) {
                const projectCalendar = pickCalendar(calendars, p.calendarId);
                if (!projectCalendar)
                    return; // the calendars have not been loaded yet
                const { rootNode } = calculateScheduleTreeAndProgress(p, projectCalendar);
                const flattenActivities = (node: ProjectActivity) => {
                    if (node.id !== 'project-root') {
                        activityMap.set(node.id, node);
                    }
                    if (node.children) {
                        node.children.forEach(flattenActivities);
                    }
                };
                if (rootNode)
                    flattenActivities(rootNode);
            }
        });
        return activityMap;
    }, [projects, calendars]);
    // The red numbers on the menu come from the backend, each from its own small call (see MenuCountsContext): a refresh does not
    // read every project to count them.
    const menuCounts = useMenuCounts();
    const overdueProjectsCount = menuCounts.portfolio;
    const pendingApprovalsCount = menuCounts.approvals;
    const taskCenterNotificationCount = menuCounts.taskCenter;
    // After a change to projects, actions or their requests (save, approve, report ...) the numbers are asked for again.
    const seenLoaded = React.useRef({ projects: false, actions: false });
    useEffect(() => {
        const firstRead = (projectsState.loaded && !seenLoaded.current.projects) || (actionsState.loaded && !seenLoaded.current.actions);
        seenLoaded.current = { projects: projectsState.loaded, actions: actionsState.loaded };
        if (firstRead || (!projectsState.loaded && !actionsState.loaded)) return;
        menuCounts.refresh();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [projectsState.projects, projectsState.progressUpdates, actionsState.actions, actionsState.updates, projectsState.loaded, actionsState.loaded]);
    // The backend only sends the projects this user may see, so there is nothing to filter here.
    const visibleProjectsForCurrentUser = projects;
    // The backend's visibility rules decide which actions come back (see ActionsContext).
    const visibleActionsForCurrentUser = actions;
    // --- NAVIGATION ---
    const handleNavigate = (targetPage: string, context: any = null) => {
        // User management, the calendars, the base tables and the settings are tabs of «تنظیمات و پروفایل» now.
        if (targetPage === 'users') {
            requestSettingsTab('users');
            targetPage = 'settings_profile';
        }
        else if (targetPage === 'calendar_management' || targetPage === 'reference_tables') {
            requestSettingsTab('project');
            requestProjectSettingsTab(targetPage === 'calendar_management' ? 'calendar' : 'tables');
            targetPage = 'settings_profile';
        }
        else if (targetPage === 'settings') {
            targetPage = 'settings_profile';
        }
        if (targetPage === 'portfolio' || targetPage === 'dashboard') {
            if (targetPage === 'dashboard') invalidateReads('/api/project-management/dashboard/');
            setPageReadVersion(version => version + 1);
        } else if (targetPage === 'task_center') {
            // One list, one request: drop what was kept so the page asks again (and nothing else is read for it).
            invalidateReads('/project-management/task-center');
        } else if (FULL_DATA_PAGES.has(targetPage)) {
            // These inboxes are assembled from the shared project, action and workflow reads.
            invalidateReads('/api/portfolio/projects', '/api/portfolio?type=Action', '/for-projects', '/for-subjects', '/schedule/plans', '/api/workflow/approval-center');
            projectsState.ensureLoaded(true);
            actionsState.ensureLoaded(true);
            governance.ensureLoaded(true);
        } else if (targetPage === 'approval_center') {
            // One list, one request: drop what was kept so the page asks again.
            invalidateReads('/approval-center/items', '/api/workflow/approval-center');
        }
        setPage(targetPage);
        setPageContext(context);
    };
    // --- AUTHENTICATION ---
    const handleLogin = async (username: string, password: string, captchaAnswer?: string): Promise<void> => {
        const outcome = await auth.signIn(username, password, captchaAnswer);
        if (outcome.ok) {
            setLoginError(null);
            setPage('dashboard');
        }
        else {
            setLoginError(outcome.message ?? t('loginErrorInvalid'));
        }
    };
    const handleLogout = (): void => {
        clearStoredPage();
        clearReferenceSession();
        void auth.signOut();
        setPage('login');
    };
    // --- PROJECT & TASK HANDLERS ---
    /** The backend's error code wins over its (English) text where the screens have their own wording. */
    const projectFailureMessage = (outcome: ProjectOutcome): string => projectErrorText({ code: outcome.code ?? '', message: outcome.message || t('error') }, language, t('projectNameExists'));
    const handleSaveProject = async (project: Project, mode: 'draft' | 'sent') => {
        const outcome = await projectsState.saveProject(project, mode === 'sent');
        if (!outcome.ok) {
            setInfoModal({ title: t('error'), message: projectFailureMessage(outcome) });
            // The project was created but not sent (or not everything with it saved): it opens for editing, so trying again
            // updates and sends it instead of creating it a second time (which the backend refuses: project.name_exists).
            if (outcome.project)
                handleNavigate(`create_${outcome.project.type}_details`, { project: outcome.project, type: outcome.project.type });
            return;
        }
        // One success notice for the operation (the processing screen has already closed), in the wording that says what happened.
        if (mode === 'draft') {
            notifySuccess(t('projectSavedAsDraft'));
        }
        else if (outcome.project?.approvalStatus === 'Approved') {
            notifySuccess(language === 'fa' ? 'پروژه با موفقیت ایجاد و فعال گردید.' : 'Project has been successfully created and activated.');
        }
        else {
            notifySuccess(t('projectSubmittedForApproval'));
        }
        handleNavigate('portfolio');
    };
    const handleUpdateProject = async (project: Project, mode: 'draft' | 'sent', stayOnPage?: boolean) => {
        const outcome = await projectsState.updateProject(project, mode === 'sent');
        if (!outcome.ok) {
            setInfoModal({ title: t('error'), message: projectFailureMessage(outcome) });
            return;
        }
        // A change to an approved charter: the backend decides by the project's CURRENT approval chain - nothing changed, recorded at once, or with the approvers.
        if (mode !== 'sent' && outcome.charterUpdate === 'Unchanged') {
            notifySuccess('تغییری برای ذخیره وجود نداشت.');
        }
        else if (mode !== 'sent' && outcome.charterUpdate === 'PendingApproval') {
            setInfoModal({ title: t('updateProject'), message: 'تغییرات جدید منشور پروژه در انتظار تأیید است. تا زمان تأیید نهایی، آخرین نسخه تأییدشده منشور معتبر خواهد بود.' });
        }
        else if (mode === 'sent') {
            notifySuccess(outcome.project?.approvalStatus === 'Approved'
                ? (language === 'fa' ? 'پروژه با موفقیت فعال گردید.' : 'Project has been successfully activated.')
                : t('projectSubmittedForApproval'));
        }
        else {
            notifySuccess(t('projectUpdatedSuccess'));
        }
        if (!stayOnPage) {
            handleNavigate('portfolio');
        }
    };
    /**
     * The charter tab's own save (draft, or send for approval). Only the charter goes to the backend; the page stays where it is after a
     * draft (a new project then holds its real id and the page's context is updated so a reload opens that draft), and goes back to the
     * portfolio only after a send, as before.
     */
    const handleSaveCharter = async (project: Project, mode: 'draft' | 'sent'): Promise<{ ok: boolean; project?: Project; charterUpdate?: 'Unchanged' | 'Applied' | 'PendingApproval' }> => {
        const wasNew = !project.id;
        const before = projects.find(p => p.id === project.id);
        const outcome = await projectsState.saveCharter(project, mode === 'sent');
        if (outcome.project && (wasNew || !outcome.ok)) {
            // The project exists on the backend now (created, or created but not sent): the page keeps working on that one, never a second copy.
            setPageContext((prev: any) => ({ ...(prev ?? {}), type: outcome.project!.type, project: outcome.project, fromCreation: !!(prev?.fromCreation || wasNew) }));
        }
        if (!outcome.ok) {
            setInfoModal({ title: t('error'), message: projectFailureMessage(outcome) });
            return { ok: false, project: outcome.project };
        }
        if (mode === 'sent') {
            notifySuccess(outcome.project?.approvalStatus === 'Approved'
                ? (language === 'fa' ? 'پروژه با موفقیت فعال گردید.' : 'Project has been successfully activated.')
                : t('projectSubmittedForApproval'));
            handleNavigate('portfolio');
        }
        else if (outcome.charterUpdate === 'Unchanged') {
            notifySuccess('تغییری برای ذخیره وجود نداشت.');
        }
        else if (outcome.charterUpdate === 'PendingApproval') {
            setInfoModal({ title: t('updateProject'), message: 'تغییرات جدید منشور پروژه در انتظار تأیید است. تا زمان تأیید نهایی، آخرین نسخه تأییدشده منشور معتبر خواهد بود.' });
        }
        else {
            notifySuccess(wasNew ? t('projectSavedAsDraft') : t('projectUpdatedSuccess'));
        }
        return { ok: true, project: outcome.project, charterUpdate: outcome.charterUpdate };
    };
    /** The AI assistant hands back a whole project: its other parts stay as they were, what it added to the registers is saved on the backend. */
    const handleAssistantProjectUpdate = (updatedProject: Project) => {
        const before = projects.find(p => p.id === updatedProject.id);
        setProjects(prev => prev.map(p => p.id === updatedProject.id ? { ...updatedProject, risks: p.risks, stakeholders: p.stakeholders, statusUpdates: p.statusUpdates, delayReasons: p.delayReasons, documents: p.documents, schedule: p.schedule, kanbanTasks: p.kanbanTasks } : p));
        if (!before)
            return;
        // New activities / tasks the assistant added are created on the backend (which then calculates the schedule); the lists shown come back from it.
        const reportFailure = (outcome: {
            ok: boolean;
            message?: string;
        }) => {
            if (!outcome.ok)
                setInfoModal({ title: t('error'), message: outcome.message || t('error') });
        };
        const knownActivities = new Set((before.schedule ?? []).map(a => a.id));
        const newActivities = (updatedProject.schedule ?? []).filter(a => !knownActivities.has(a.id));
        if (updatedProject.type === 'waterfall' && newActivities.length) {
            void projectsState.saveActivities(before.id, newActivities, false).then(reportFailure);
        }
        const knownTasks = new Set((before.kanbanTasks ?? []).map(k => k.id));
        const newTasks = (updatedProject.kanbanTasks ?? []).filter(k => !knownTasks.has(k.id));
        if (updatedProject.type === 'agile' && newTasks.length) {
            void projectsState.saveKanbanTasks(before.id, newTasks, false).then(reportFailure);
        }
        const shown = enrichProjectWithProgress(updatedProject, calendars);
        void projectsState.syncRegisters(before.id, before, updatedProject, { planned: shown.plannedProgress, actual: shown.actualProgress }).then(outcome => {
            if (!outcome.ok)
                setInfoModal({ title: t('error'), message: outcome.message || t('error') });
        });
    };
    const handleDeleteProject = async (projectId: string) => {
        const outcome = await projectsState.deleteProject(projectId);
        if (!outcome.ok) {
            setInfoModal({ title: t('error'), message: outcome.message || t('error') });
        }
    };
    const handleDeleteAction = async (actionId: string) => {
        const outcome = await actionsState.deleteAction(actionId);
        if (!outcome.ok)
            setInfoModal({ title: t('error'), message: actionFailureMessage(outcome) });
    };
    /** The backend's words for an action it refused (for example an end date that is not after the start). */
    const actionFailureMessage = (outcome: {
        message?: string;
        code?: string;
    }) => outcome.code === 'action.end_not_after_start'
        ? (language === 'fa' ? 'تاریخ پایان اقدام باید بعد از تاریخ شروع آن باشد.' : 'The action must end after it starts.')
        : outcome.message || t('error');
    /** An action the AI assistant drafted: the calendar and unit it picked are replaced by ones that exist when they do not. */
    const handleAssistantAddAction = (drafted: ActionItem) => {
        const calendar = calendars.find(c => c.id === drafted.calendarId) ?? calendars.find(c => c.isDefault) ?? calendars[0];
        const unit = directory.unitIdByPath.has(drafted.owningUnit) ? drafted.owningUnit : directory.unitPaths[0] ?? drafted.owningUnit;
        void handleSaveAction({ ...drafted, id: '', calendarId: calendar?.id ?? drafted.calendarId, owningUnit: unit });
    };
    const handleSaveAction = async (actionToSave: ActionItem, context?: any) => {
        const isNew = !actionToSave.id;
        const outcome = await actionsState.saveAction(actionToSave);
        if (!outcome.ok) {
            setInfoModal({ title: t('error'), message: actionFailureMessage(outcome) });
            return;
        }
        setInfoModal(isNew
            ? { title: t('actionSaved'), message: t('actionSavedAndAssigned') }
            : { title: t('actionSaved'), message: t('actionSaved') });
        if (context?.fromProject) {
            const projectToReturnTo = projects.find(p => p.id === context.fromProject);
            if (projectToReturnTo) {
                const page = `create_${projectToReturnTo.type}_details`;
                handleNavigate(page, {
                    project: projectToReturnTo,
                    type: projectToReturnTo.type,
                    initialTab: 'actions'
                });
                return;
            }
        }
        if (context?.noNavigate) {
            return;
        }
        handleNavigate('main');
    };
    /** A team member reports how far an activity has got; the backend sends it for approval (or confirms it at once when nothing is configured). */
    const handleAddProgressUpdate = async (projectId: string, activityId: string, progress: number, submissionComment: string, documentName?: string) => {
        const outcome = await projectsState.submitActivityProgress(projectId, activityId, progress, submissionComment, documentName);
        setInfoModal(outcome.ok
            ? { title: t('submitForApproval'), message: t('progressUpdated') }
            : { title: t('error'), message: outcome.message || t('error') });
    };
    /** Asks for an agile task to move to another column; the backend sends the request for approval (or moves it at once when nothing is configured). */
    const handleAddKanbanStatusUpdate = async (projectId: string, taskId: string, newStatus: KanbanStatus, comment: string) => {
        const outcome = await projectsState.requestTaskStatus(projectId, taskId, newStatus, comment);
        setInfoModal(outcome.ok
            ? { title: t('submitForApproval'), message: t('progressUpdated') }
            : { title: t('error'), message: outcome.message || t('error') });
    };
    /** Asks for an action to take another status; the backend sends the request for approval (or applies it at once when nothing is configured). */
    const handleAddActionStatusUpdate = async (actionId: string, newStatus: WorkStatus, _currentStatus: WorkStatus, comment: string) => {
        const outcome = await actionsState.requestStatus(actionId, newStatus, comment);
        setInfoModal(outcome.ok
            ? {
                title: t('submitForApproval'),
                message: outcome.appliedAtOnce
                    ? (language === 'fa'
                        ? 'برای این اقدام مرحله تاییدی تعریف نشده است؛ وضعیت جدید بدون تایید اعمال شد. در تنظیمات گردش کار پروژه، زنجیره «اقدامات» را تعریف کنید.'
                        : 'No approval chain applies to this action, so the new status was applied without approval. Define the "Actions" chain in the project workflow settings.')
                    : t('progressUpdated')
            }
            : { title: t('error'), message: outcome.message || t('error') });
    };
    /** The person responsible for a risk's response reports where the work stands; the backend sends it for verification (or applies it at once). */
    const handleUpdateRiskResponseStatus = async (projectId: string, riskId: string, status: string, comment?: string) => {
        const outcome = await projectsState.submitRiskResponse(projectId, riskId, status as WorkStatus, comment ?? '');
        setInfoModal(outcome.ok
            ? {
                title: language === 'fa' ? 'ثبت اقدام پاسخ ریسک' : 'Risk Response Action',
                message: language === 'fa' ? 'وضعیت اقدام با موفقیت ارسال شد.' : 'Response action status submitted successfully.'
            }
            : { title: t('error'), message: outcome.message || t('error') });
    };
    // Every approval - a project's, a progress report, a status request - is decided in the backend's workflow: it records the decision, moves to
    // the next step or finishes, and checks that the signed-in person is the one who may decide.
    const decideApprovalComment = (comment: string, statusOverride?: 'Approved' | 'Rejected', options?: {
        approvedProgress?: number;
        isPartialRejection?: boolean;
    }): Promise<unknown> | void => {
        if (!approvalCommentModalState)
            return;
        const { type, id, status: defaultStatus } = approvalCommentModalState;
        const status = statusOverride || defaultStatus;
        // After a decision the inbox is read again, so the decided item leaves the approval list at once.
        const refreshInbox = () => void governance.refreshInbox();
        if (type === 'project') {
            return projectsState.decide('project', id, id, status === 'Approved', comment).then(outcome => setInfoModal(outcome.ok
                ? { title: t('updateStatus'), message: t('projectApprovalReviewed') }
                : { title: t('error'), message: outcome.message || t('error') })).finally(refreshInbox);
            return;
        }
        const update = progressUpdates.find(up => up.id === id);
        if (!update)
            return;
        // Reports on activities and requests on agile tasks; a rejection that still carries a confirmed figure is applied by the backend as well.
        if (update.activityId || update.taskId) {
            // A refused report of an activity never changes its official progress (no partial refusal); only an agile task's request may carry one.
            const partial = status === 'Rejected' && !!options?.isPartialRejection && options.approvedProgress !== undefined && !update.activityId;
            return projectsState.decideUpdate(update.projectId!, update.id, status === 'Approved', comment, update.activityId && partial ? options!.approvedProgress : undefined, update.taskId && partial ? (options!.approvedProgress === 100 ? 'Done' : 'Doing') : undefined).then(outcome => setInfoModal(outcome.ok
                ? { title: t('updateStatus'), message: partial && update.activityId
                        ? (language === 'fa'
                            ? `پیشرفت اعلامی رد شد اما درصد پیشرفت تاییدی (${toPersianDigits(options!.approvedProgress!)}٪) ثبت گردید و ملاک تمام محاسبات قرار گرفت.`
                            : `Submitted progress was rejected, but confirmed progress (${options!.approvedProgress}%) was saved and used for calculations.`)
                        : t('reviewComplete') }
                : { title: t('error'), message: outcome.message || t('error') })).finally(refreshInbox);
            return;
        }
        // A request to change an action's status.
        if (update.actionId) {
            return actionsState.decide(update.id, status === 'Approved', comment).then(outcome => setInfoModal(outcome.ok
                ? { title: t('updateStatus'), message: t('reviewComplete') }
                : { title: t('error'), message: outcome.message || t('error') })).finally(refreshInbox);
        }
    };
    /** The window stays open with «در حال تأیید…» until the backend has recorded the decision, then closes. */
    const handleSaveApprovalComment = async (comment: string, statusOverride?: 'Approved' | 'Rejected', options?: {
        approvedProgress?: number;
        isPartialRejection?: boolean;
    }) => {
        try {
            await decideApprovalComment(comment, statusOverride, options);
        }
        finally {
            setApprovalCommentModalState(null);
        }
    };
    ;
    // --- CALENDAR & ADVANCED HANDLERS ---
    const handleSaveCalendar = async (calendar: Calendar, confirmed = false) => {
        // «تصمیم ۴»: changing a calendar moves the computed plan of every project on it; their saved baselines stay as they are.
        // The warning is shown on the page itself (not a browser dialog) and the save waits for an explicit «ذخیره».
        if (calendar.id && !confirmed) {
            const usage = await projectsApi.calendarUsage(String(calendar.id));
            if (!usage.ok) {
                return { ok: false, needsConfirm: true, message: language === 'fa'
                    ? 'بررسی پروژه‌هایی که از این تقویم استفاده می‌کنند انجام نشد. ممکن است برنامه‌ی زمان‌بندی پروژه‌های تأییدشده تغییر کند. ذخیره شود؟'
                    : 'Could not check which projects use this calendar. Approved projects\' schedules may change. Save anyway?' };
            }
            const approved = usage.value?.approvedProjects ?? 0;
            if (approved > 0) {
                return { ok: false, needsConfirm: true, message: language === 'fa'
                    ? `این تقویم در ${toPersianDigits(approved)} پروژه‌ی تأییدشده استفاده می‌شود. با ذخیره‌ی تغییرات، برنامه‌ی زمان‌بندی محاسبه‌شده‌ی این پروژه‌ها تغییر می‌کند (خط‌های مبنای ذخیره‌شده تغییر نمی‌کنند). ذخیره شود؟`
                    : `${approved} approved project(s) use this calendar. Saving changes their computed schedules (saved baselines do not change). Save?` };
            }
        }
        return directory.saveCalendar(calendar);
    };
    const handleDeleteCalendar = (id: string) => directory.deleteCalendar(id);
    /** The backend refuses a strategy tree whose top-level weights do not add up to 100 (and says so). */
    const handleSaveStrategies = async (strategiesToSave: Strategy[]) => {
        const outcome = await strategyState.saveStrategies(strategiesToSave);
        if (!outcome.ok) {
            setInfoModal({
                title: t('error'),
                message: outcome.code === 'strategy.weights_not_100' ? t('weightError') : outcome.message || t('error')
            });
        }
        return outcome;
    };
    const handleSaveAlignments = async (alignmentsToSave: ProjectStrategyAlignment[], projectIds: string[]) => {
        const outcome = await strategyState.saveAlignments(alignmentsToSave, projectIds);
        if (!outcome.ok)
            setInfoModal({ title: t('error'), message: outcome.message || t('error') });
        return outcome;
    };
    const handleSaveKnowledgeDoc = async (file: File, description: string, type: KnowledgeDocumentType) => {
        const outcome = await strategyState.uploadKnowledge(file, description, type);
        if (!outcome.ok)
            setInfoModal({ title: t('error'), message: outcome.message || t('error') });
        return outcome;
    };
    const handleDeleteKnowledgeDoc = async (id: string) => {
        const outcome = await strategyState.deleteKnowledge(id);
        if (!outcome.ok)
            setInfoModal({ title: t('error'), message: outcome.message || t('error') });
    };
    const handleDownloadKnowledgeDoc = async (doc: KnowledgeDocument) => {
        const outcome = await strategyState.downloadKnowledge(doc);
        if (!outcome.ok)
            setInfoModal({ title: t('error'), message: outcome.message || t('error') });
    };
    // What a hand-over works on is read when the hand-over is made (the task centre does not read it), so these read the latest, not the render's copy.
    const latestData = React.useRef({ projects, actions });
    latestData.current = { projects, actions };
    /** Hands an activity / agile task to another person: the responsible is a field of the item on the backend. */
    const reassignItem = async (type: 'waterfall' | 'agile', itemId: string, projectId: string | undefined, userId: string) => {
        const project = latestData.current.projects.find(p => p.id === projectId);
        if (!project)
            return;
        const outcome = type === 'waterfall'
            ? await (async () => {
                const activity = project.schedule?.find(a => a.id === itemId);
                return activity ? projectsState.updateActivity(project.id, { ...activity, assignedToId: userId }) : { ok: true };
            })()
            : await (async () => {
                const task = project.kanbanTasks?.find(k => k.id === itemId);
                return task ? projectsState.saveKanbanTask(project.id, { ...task, assignedToId: userId }) : { ok: true };
            })();
        if (!outcome.ok)
            setInfoModal({ title: t('error'), message: outcome.message || t('error') });
    };
    /** Hands an action to another person: the responsible is a field of the action on the backend. */
    const reassignAction = async (actionId: string, userId: string) => {
        const action = latestData.current.actions.find(a => a.id === actionId);
        if (!action)
            return;
        const outcome = await actionsState.saveAction({ ...action, responsibleUserId: userId });
        if (!outcome.ok)
            setInfoModal({ title: t('error'), message: outcome.message || t('error') });
    };
    /** The assignee of an item belongs to its own area, so the screen that shows it sets it; the backend keeps the record of the hand-over. */
    const assignTo = async (type: 'waterfall' | 'agile' | 'action', itemId: string, projectId: string | undefined, userId: string) => {
        if (type === 'action')
            await reassignAction(itemId, userId);
        else
            await reassignItem(type, itemId, projectId, userId);
    };
    // A hand-over is two steps (record it, then give the item to the new person): one processing screen and one notice for both.
    const handleDelegateTask = async (type: 'waterfall' | 'agile' | 'action', itemId: string | number, projectId: string | undefined, delegateeId: string) => {
        const outcome = await runOperation({ kind: 'submit', title: language === 'fa' ? 'در حال واگذاری کار...' : 'Delegating...', successMessage: t('taskDelegatedSuccess'), errorNotice: false, ownsNotices: true }, async () => {
            const made = await governance.delegate(type, String(itemId), projectId, delegateeId);
            if (!made.ok) return made;
            await assignTo(type, String(itemId), projectId, delegateeId);
            return { ok: true };
        });
        if (!outcome.ok && outcome.status !== 'cancelled')
            setInfoModal({ title: t('error'), message: outcome.message || t('error') });
    };
    const handleDeactivateDelegation = async (delegationId: string) => {
        const delegation = delegations.find(d => d.id === delegationId);
        if (!delegation)
            return;
        // The backend ends this hand-over and everything handed on after it, and says who the item goes back to.
        const outcome = await runOperation({ kind: 'update', title: language === 'fa' ? 'در حال لغو واگذاری...' : 'Ending the delegation...', successMessage: t('delegationDeactivatedSuccess'), errorNotice: false, ownsNotices: true }, async () => {
            const ended = await governance.endDelegation(delegationId);
            if (!ended.ok) return ended;
            if (ended.restoreToUserId)
                await assignTo(delegation.type, delegation.itemId, delegation.projectId, ended.restoreToUserId);
            return { ok: true };
        });
        if (!outcome.ok && outcome.status !== 'cancelled')
            setInfoModal({ title: t('error'), message: outcome.message || t('error') });
    };
    // --- RENDER LOGIC ---
    const renderPage = (formActions?: React.ReactNode, outputs?: React.ReactNode) => {
        // Inside the creation dialog the window button (close) and the print / PDF buttons arrive separately; a page that has no toolbar keeps both in its header.
        const headerActions = outputs ? <>{formActions}{outputs}</> : formActions;
        // The pages see what they were opened for as objects, resolved from ids where needed.
        const pageContext = resolvedContext;
        if (auth.restoring) {
            return <div className="content-container" style={{ textAlign: 'center', padding: '3rem' }}>...</div>;
        }
        if (!currentUser) {
            return (<>
                    <LoginPage onLogin={handleLogin} error={loginError} notice={auth.endMessage} captcha={auth.captcha} onRefreshCaptcha={() => void auth.refreshCaptcha()}/>
                    {auth.sessionLimit && (<SessionLimitModal limit={auth.sessionLimit} onChoose={async (choice) => {
                        const outcome = await auth.completeSignIn(choice);
                        if (outcome.ok) {
                            setLoginError(null);
                            setPage('dashboard');
                        }
                        return outcome;
                    }} onCancel={auth.cancelSessionLimit}/>)}
                </>);
        }
        if (contextPending) {
            return <div className="content-container" style={{ textAlign: 'center', padding: '3rem' }}>...</div>;
        }
        switch (page) {
            case 'main':
                return <MainMenu onNavigate={handleNavigate} currentUser={currentUser} overdueProjectsCount={overdueProjectsCount} pendingApprovalsCount={pendingApprovalsCount} taskCenterNotificationCount={taskCenterNotificationCount}/>;
            case 'settings_profile':
                return <SettingsProfilePage userId={auth.session?.user.id ?? ''} onLogout={handleLogout}
                    projectSettings={currentUser.role === 'Admin' || auth.can('ProjectAccess.ManageTemplates') ? (
                        <ProjectSettingsTabs
                            workflow={{ onNavigate: handleNavigate, currentUser, users }}
                            calendars={calendars} onDeleteCalendar={handleDeleteCalendar}
                            projectStatuses={projectStatuses} onNavigate={handleNavigate}
                            onlyAccess={currentUser.role !== 'Admin'}/>
                    ) : undefined}/>;
            case 'create_project':
                return <CreateProjectPage onNavigate={handleNavigate}/>;
            case 'create_waterfall_details':
            case 'create_agile_details':
                return <ProjectDetailsPage formActions={outputs ? formActions : undefined} outputActions={outputs ?? formActions} onSaveCharter={handleSaveCharter} projectType={pageContext.type} users={users} currentUser={currentUser} onNavigate={handleNavigate} onSaveProject={handleSaveProject} onUpdateProject={handleUpdateProject} onCheckProject={projectsState.checkProject} existingProject={pageContext.project} fromPage={pageContext.from} initialTab={pageContext.initialTab} calendars={calendars} setInfoModal={setInfoModal} progressUpdates={progressUpdates} onAddKanbanStatusUpdate={handleAddKanbanStatusUpdate} actions={actions} owningUnits={owningUnits} projectStatuses={projectStatuses} onSaveAction={handleSaveAction} projects={projects}/>;
            case 'portfolio':
                return <ProjectPortfolioPage readVersion={pageReadVersion} currentUser={currentUser} onNavigate={handleNavigate} onDeleteProject={handleDeleteProject} onDeleteAction={handleDeleteAction}/>;
            case 'delete_projects':
                return <DeleteProjectsPage projects={projects} onDeleteProject={handleDeleteProject} onNavigate={handleNavigate}/>;
            case 'task_center':
                return <TaskCenterPage projects={projects} actions={actions} users={users} currentUser={currentUser} progressUpdates={progressUpdates} onNavigate={handleNavigate} delegations={delegations} onDelegateTask={handleDelegateTask} onDeactivateDelegation={handleDeactivateDelegation}/>;
            case 'approval_center':
                return <ApprovalCenterPage progressUpdates={progressUpdates} projects={projects} actions={actions} users={users} currentUser={currentUser} setApprovalCommentModalState={setApprovalCommentModalState} onNavigate={handleNavigate} allProcessedActivities={allProcessedActivities} setProjects={setProjects}/>;
            case 'edit_calendar':
                return <EditCalendarPage onNavigate={handleNavigate} onSave={handleSaveCalendar} existingCalendar={pageContext?.calendar}/>;
            case 'strategy_management':
                return <StrategyManagementHubPage onNavigate={handleNavigate}/>;
            case 'define_strategies':
                return <DefineStrategiesPage strategies={strategies} onSaveStrategies={handleSaveStrategies} onNavigate={handleNavigate} setInfoModal={setInfoModal}/>;
            case 'alignment_matrix':
                return <AlignmentMatrixPage projects={projects} strategies={strategies} alignments={alignments} percentages={strategyState.alignmentPercentages} onSaveAlignments={handleSaveAlignments} onNavigate={handleNavigate}/>;
            case 'color_format':
                return <ColorFormatPage onNavigate={handleNavigate}/>;
            case 'dashboard':
                return <ManagementDashboard readVersion={pageReadVersion} calendars={calendars} user={currentUser} onNavigate={handleNavigate}/>;
            case 'dashboard_hub':
            case 'action_dashboard':
                return <ProjectDashboardPage projects={visibleProjectsForCurrentUser} actions={visibleActionsForCurrentUser} users={users} calendars={calendars} onNavigate={handleNavigate} owningUnits={owningUnits} projectStatuses={projectStatuses}/>;
            case 'reports_dashboard':
                return <ReportsDashboardPage projects={visibleProjectsForCurrentUser} actions={visibleActionsForCurrentUser} users={users} calendars={calendars} onNavigate={handleNavigate} owningUnits={owningUnits} projectStatuses={projectStatuses}/>;
            case 'project_dashboard_details':
                return <ProjectSpecificDashboardPage users={users} calendars={calendars} onNavigate={handleNavigate} progressUpdates={progressUpdates} actions={actions} pageContext={pageContext} currentUser={currentUser}/>;
            case 'knowledge_management':
                return <KnowledgeManagementPage onNavigate={handleNavigate} knowledgeDocuments={knowledgeDocuments} onSave={handleSaveKnowledgeDoc} onDelete={handleDeleteKnowledgeDoc} onDownload={handleDownloadKnowledgeDoc}/>;
            case 'define_action':
                return <ActionDefinitionPage formActions={headerActions} onNavigate={handleNavigate} onSaveAction={handleSaveAction} users={users} calendars={calendars} projects={projects} existingAction={pageContext?.action} pageContext={pageContext} setInfoModal={setInfoModal} owningUnits={owningUnits} currentUser={currentUser}/>;
            case 'view_snapshot':
                return <ScheduleSnapshotPage pageContext={pageContext} onNavigate={handleNavigate} users={users}/>;
            default:
                return <div>Page not found</div>;
        }
    };
    // A creation (no existing item, not even by id) opens as a dialog over the portfolio. A project this dialog has just saved as a draft keeps
    // the dialog (fromCreation): turning it into the full page would rebuild the form and lose what is still only on screen (a team picked, say).
    const creationKind = page === 'define_action' && !pageContext?.action && !pageContext?.actionId ? 'action'
        : page === 'create_waterfall_details' && (pageContext?.fromCreation || (!pageContext?.project && !pageContext?.projectId)) ? 'waterfall'
        : page === 'create_agile_details' && (pageContext?.fromCreation || (!pageContext?.project && !pageContext?.projectId)) ? 'agile' : null;
    const FORM_PAGES = ['create_waterfall_details', 'create_agile_details', 'define_action', 'project_dashboard_details'];
    const closeCreation = () => {
        const sourceProject = pageContext?.fromProject && projects.find(project => project.id === pageContext.fromProject);
        if (sourceProject) handleNavigate(`create_${sourceProject.type}_details`, { project: sourceProject, type: sourceProject.type, initialTab: 'actions', from: 'portfolio' });
        else handleNavigate(pageContext?.from || 'portfolio');
    };
    const pageOutput = currentUser && FORM_PAGES.includes(page) ? (
        <OutputButtons compact={page !== 'project_dashboard_details'} fileBase={page === 'define_action' ? 'action-form' : 'project-form'}
            target={() => document.querySelector<HTMLElement>('.main-content > .content-container') ?? document.querySelector<HTMLElement>('.main-content')}
            title={() => document.querySelector('.main-content .page-header h2')?.textContent?.trim() || 'فرم'}
            kind={() => { const tab = document.querySelector('.main-content .tabs-nav .tab-item.active')?.textContent?.trim(); return tab ? `بخش: ${tab}` : ''; }} />
    ) : undefined;

    return (<div className={`app-container ${language}${!currentUser ? ' login-layout' : ''}${page === 'settings_profile' ? ' settings-preview-layout' : ''}${page === 'dashboard' ? ' management-layout' : ''}`}>
            {currentUser && <Header user={currentUser} onLogout={handleLogout} onNavigate={handleNavigate}/>}
            <div className="app-body">
                {currentUser && (<Sidebar currentPage={page} onNavigate={handleNavigate} currentUser={currentUser} overdueProjectsCount={overdueProjectsCount} pendingApprovalsCount={pendingApprovalsCount} taskCenterNotificationCount={taskCenterNotificationCount} onLogout={handleLogout}/>)}
                <main className="main-content">
                    {currentUser && creationKind ? <>
                        <ProjectPortfolioPage readVersion={pageReadVersion} currentUser={currentUser} onNavigate={handleNavigate} onDeleteProject={handleDeleteProject} onDeleteAction={handleDeleteAction}/>
                        <CreationDialog kind={creationKind} onClose={closeCreation}>
                            {(formActions, outputs) => <>
                                {renderPage(formActions, outputs)}
                            {infoModal && <InfoModal title={infoModal.title} message={infoModal.message} onClose={() => setInfoModal(null)}/>}
                            </>}
                        </CreationDialog>
                    </> : <>
                        {page === 'project_dashboard_details' && pageOutput && <div className="page-output-bar">{pageOutput}</div>}
                        {renderPage(page === 'project_dashboard_details' ? undefined : pageOutput)}
                    </>}
                </main>
            </div>
            <Footer />
            {currentUser && <SessionWatcher />}
            {null}
            {infoModal && <InfoModal title={infoModal.title} message={infoModal.message} onClose={() => setInfoModal(null)}/>}
            {approvalCommentModalState && (<ApprovalCommentModal title={`${language === 'fa' ? 'ثبت نظر و علت' : 'Review & Reason'} (${approvalCommentModalState.status === 'Approved' ? (language === 'fa' ? 'تایید' : 'Approve') : (language === 'fa' ? 'عدم تایید' : 'Reject')}) - ${approvalCommentModalState.type === 'project' ? (language === 'fa' ? 'منشور پروژه' : 'Project charter') : (language === 'fa' ? 'پیشرفت' : 'Progress')}`} initialComment={approvalCommentModalState.initialComment} submittedProgress={progressUpdates.find(u => u.id === approvalCommentModalState.id)?.submittedProgress} allowApprovedProgress={allowApprovedProgress && !progressUpdates.find(u => u.id === approvalCommentModalState.id)?.activityId} reasonRequired={!!progressUpdates.find(u => u.id === approvalCommentModalState.id)?.activityId} status={approvalCommentModalState.status} onSave={handleSaveApprovalComment} onClose={() => setApprovalCommentModalState(null)}/>)}
        </div>);
};
export const App = () => {
    return (<LocalizationProvider>
            <ThemeProvider>
                <GlobalOperationProvider>
                <AuthProvider>
                    <MenuCountsProvider>
                    <DirectoryProvider>
                        <ProjectsProvider>
                            <GovernanceProvider>
                                <ActionsProvider>
                                    <StrategyProvider>
                                        <AppContent />
                                    </StrategyProvider>
                                </ActionsProvider>
                            </GovernanceProvider>
                        </ProjectsProvider>
                    </DirectoryProvider>
                    </MenuCountsProvider>
                </AuthProvider>
                </GlobalOperationProvider>
            </ThemeProvider>
        </LocalizationProvider>);
};
