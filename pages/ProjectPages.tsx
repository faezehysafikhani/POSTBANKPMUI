import { followBackend } from '../services/charterState';
import { useProjectPermissions } from '../components/projectAccess/useProjectPermissions';
import { appAlert, appChoice, appConfirm } from '../tmpb/utils/appDialog';
import { ProjectToolbar } from '../components/ProjectToolbar';
import { ApprovalStatusButton } from '../components/approvalStatus/ApprovalStatusButton';
import type { ToolbarAction } from '../components/ProjectToolbar';
import { PortfolioCreateActions } from '../components/PortfolioCreateActions';
import React, { useState, useContext, useEffect, useMemo, useCallback, MouseEvent, ReactElement, Fragment, useRef, ChangeEvent } from 'react';
import { motion, AnimatePresence, animate } from 'framer-motion';
import { LocalizationContext } from '../context';
import { User, Project, ProjectType, KanbanTask, Calendar, ProjectApprovalStatus, EnrichedProject, Strategy, AlignmentLevel, ProjectStrategyAlignment, KanbanStatus, UserRole, TranslationKey, ProgressUpdate, ActionItem, WorkStatus, ProjectActivity, ProjectRisk, ProjectStakeholder, ProjectStatusUpdate, ProjectDelayReason, ProjectDocument, PlannedProgressType, ScheduleSnapshot, WorkflowEntityType, ProjectApprovalRecord, ProjectContract, ProjectInvoice } from '../types';
import { useAuth } from '../directory/AuthContext';
import { useProjects } from '../directory/ProjectsContext';
import type { ProjectSection, ProjectOutcome } from '../directory/ProjectsContext';
import { useActions } from '../directory/ActionsContext';
import { useDirectory } from '../directory/DirectoryContext';
import { useMenuCounts } from '../directory/MenuCountsContext';
import { usePortfolioOverview } from '../directory/usePortfolioOverview';
import type { PortfolioAction, PortfolioProject } from '../services/backend/portfolio';
import { useGovernance } from '../directory/GovernanceContext';
import type { RegisterKind } from '../services/backend/registers';
import { getRuntimeUnitTree } from '../services/backend/runtimeDirectory';
import { projectErrorText } from '../services/backend/errors';
import { toUiWeighting } from '../services/backend/planningMappers';
import { invalidateReads } from '../services/readCache';
import { pickCalendar, getISODateString, getISODateTimeString, enrichProjectWithProgress, calculateScheduleTreeAndProgress, formatDate, toPersianDigits, getUnitLevel1And2, exportDashboardToLandscapePdf, isActiveProject } from '../utils';
import { OrgChartModal, ProjectHistoryModal, ActionHistoryModal, RiskModal, StakeholderModal, StatusUpdateModal, DelayReasonModal, DocumentModal } from '../components/Modals';
import type { SaveMode } from '../components/Modals';
import { ProjectTeamTab, ProjectRisksTab, ProjectStakeholdersTab, ProjectStatusTab, ProjectDelayReasonsTab, ProjectDocumentsTab, ProjectScheduleTab, ProjectKanbanTab, ProjectActionsTab, ProjectSettingsTab, ProjectSprintsTab, ProjectContractsTab, ProjectInvoicesTab } from '../components/ProjectTabs';
import { ProjectCharterForm } from '../components/Forms';
import { CharterChangeBanner } from '../components/CharterChangeBanner';
import { latestCharterNotice, projectFieldsOfProposed } from '../services/charterRevisions';
import { projects as projectsApi } from '../services/backend/projects';
import type { BackendCharterRevision } from '../services/backend/projects';
import type { SettingsDraft } from '../components/ProjectSettingsTab';
import { isProjectOperational, isTabLocked, LOCKED_TAB_MESSAGE } from '../services/projectReadiness';
import { PerformanceIndicator, ProgressBar } from '../components/Indicators';
import { ProjectCountCard, PieDoughnutChart, HorizontalBarChart, GaugeChart, CostStatCard, SwitchableChartCard } from '../components/Charts';
import { SCurveChartInline, AgileProgressChartInline } from '../components/DashboardCharts';
// --- CreateProjectPage ---
export const CreateProjectPage = ({ onNavigate }: {
    onNavigate: (page: string, context?: any) => void;
}): ReactElement => {
    const { t, language } = useContext(LocalizationContext);
    const backIcon = language === 'fa' ? 'arrow_forward' : 'arrow_back';
    const projectTypes = useMemo(() => [
        { id: 'waterfall', name: t('waterfallProject'), icon: 'account_tree' },
        { id: 'agile', name: t('agileProject'), icon: 'sync_alt' },
    ], [t]);
    return (React.createElement("div", { className: "content-container" }, React.createElement("div", { className: "page-header" }, React.createElement("h2", null, t('createNewProject'))), React.createElement("div", { className: "form-section" }, React.createElement("h3", null, t('chooseProjectType')), React.createElement("div", { className: "project-type-selector" }, projectTypes.map(type => (React.createElement("a", {
        href: "#",
        key: type.id,
        className: "project-type-option",
        role: "button",
        "aria-label": type.name,
        onClick: (e: MouseEvent) => {
            e.preventDefault();
            onNavigate(`create_${type.id}_details`, { type: type.id as ProjectType });
        }
    } as React.HTMLAttributes<HTMLAnchorElement>, React.createElement("span", { className: "material-symbols-outlined" }, type.icon), React.createElement("span", null, type.name))))))));
};
// --- ProjectDetailsPage ---
/** What each tab of a project reads when it opens (see ProjectsContext.ensureProjectSection). */
const TAB_SECTIONS: Record<string, ProjectSection[]> = {
    team: ['team'],
    schedule: ['planning'],
    sprints: ['planning'],
    settings: ['planning'],
    risks: ['risks'],
    stakeholders: ['stakeholders'],
    status: ['status', 'planning'],
    delays: ['delays'],
    docs: ['documents']
    // contracts and invoices: read by the effect below that refreshes the contract figures when those tabs open
};

/** The fields the charter tab edits and saves (the ones the backend's charter save takes, plus the status and sprint count that go with it). */
const CHARTER_FIELDS = ['name', 'code', 'projectManagerId', 'ownerId', 'owningUnit', 'calendarId', 'startDate', 'endDate', 'cost', 'goal', 'requirements', 'constraintsAndAssumptions', 'description', 'status', 'sprintCount', 'approver1Id'] as const;
const charterOf = (project: Partial<Project>): Partial<Project> => Object.fromEntries(CHARTER_FIELDS.map(key => [key, (project as any)[key]])) as Partial<Project>;
/** Dirty means a value really differs from the last saved (or initial) one: empty, null and undefined are the same "nothing". */
const sameCharter = (a: Partial<Project>, b: Partial<Project>): boolean => CHARTER_FIELDS.every(key => String((a as any)[key] ?? '') === String((b as any)[key] ?? ''));
const teamKey = (ids?: ReadonlyArray<string | number>): string => JSON.stringify([...(ids ?? [])].map(String).sort());

export const ProjectDetailsPage = ({ formActions, projectType, users, onNavigate, onSaveProject, onUpdateProject, onCheckProject, existingProject, calendars, setInfoModal, progressUpdates, onAddKanbanStatusUpdate, actions, owningUnits, projectStatuses, fromPage, initialTab, currentUser, onSaveAction, projects = [], onSaveCharter, outputActions }: {
    formActions?: React.ReactNode,
    /** Print / PDF of the form: shown in the toolbar under the tabs. */
    outputActions?: React.ReactNode,
    /** The charter tab's own save: only the charter goes to the backend (see App.handleSaveCharter). */
    onSaveCharter?: (project: Project, mode: 'draft' | 'sent') => Promise<{ ok: boolean; project?: Project; charterUpdate?: 'Unchanged' | 'Applied' | 'PendingApproval' }>,
    projectType: ProjectType;
    users: User[];
    onNavigate: (page: string, context?: any) => void;
    onSaveProject: (project: Project, mode: 'draft' | 'sent') => Promise<void>;
    onUpdateProject: (project: Project, mode: 'draft' | 'sent', stayOnPage?: boolean) => Promise<void>;
    onCheckProject?: (project: Project) => Promise<{
        ok: boolean;
        code?: string;
        message?: string;
    }>;
    existingProject?: Project | null;
    calendars: Calendar[];
    setInfoModal: (modal: {
        title: string;
        message: string;
    } | null) => void;
    progressUpdates: ProgressUpdate[];
    onAddKanbanStatusUpdate?: (projectId: string, taskId: string, newStatus: KanbanStatus, comment: string) => void;
    actions: ActionItem[];
    owningUnits: string[];
    projectStatuses: string[];
    fromPage?: string;
    initialTab?: string;
    currentUser?: User | null;
    onSaveAction?: (action: ActionItem) => void;
    projects?: Project[];
}): ReactElement => {
    const { t, language } = useContext(LocalizationContext);
    const isEditing = !!existingProject;
    const [activeTab, setActiveTab] = useState(initialTab || 'charter');
    const [projectData, setProjectData] = useState<Partial<Project>>(existingProject || {
        type: projectType,
        teamMemberIds: [],
        risks: [],
        statusUpdates: [],
        delayReasons: [],
        documents: [],
        schedule: [],
        kanbanTasks: [],
        sprintCount: 3,
        approvalHistory: [],
        approvalStatus: 'Draft',
        status: 'Planning',
        weightingType: 'manual',
        plannedProgressType: 'continuous',
        scheduleSnapshots: [],
        calendarId: (calendars.find(c => c.isDefault) || calendars[0])?.id,
        startDate: getISODateString(),
        endDate: getISODateString(),
        ownerId: currentUser?.id || 1
    });
    // Modal States
    const [isRiskModalOpen, setIsRiskModalOpen] = useState(false);
    const [editingRisk, setEditingRisk] = useState<ProjectRisk | Omit<ProjectRisk, 'id'> | null>(null);
    const [isStakeholderModalOpen, setIsStakeholderModalOpen] = useState(false);
    const [editingStakeholder, setEditingStakeholder] = useState<ProjectStakeholder | Omit<ProjectStakeholder, 'id'> | null>(null);
    const [isStatusModalOpen, setIsStatusModalOpen] = useState(false);
    const [editingStatus, setEditingStatus] = useState<Partial<ProjectStatusUpdate> | null>(null);
    const [isDocModalOpen, setIsDocModalOpen] = useState(false);
    const [isDelayModalOpen, setIsDelayModalOpen] = useState(false);
    const [editingDelay, setEditingDelay] = useState<Partial<ProjectDelayReason> | null>(null);
    const [isContractModalOpen, setIsContractModalOpen] = useState(false);
    const [editingContract, setEditingContract] = useState<ProjectContract | null>(null);
    const [isInvoiceModalOpen, setIsInvoiceModalOpen] = useState(false);
    const [editingInvoice, setEditingInvoice] = useState<ProjectInvoice | null>(null);
    useEffect(() => {
        if (!existingProject)
            return;
        // (While this page is itself saving the charter, a project that appears is the draft it is creating - not another one being opened.)
        if (!saveInProgress.current && existingProject.id !== appliedId.current && existingProject.id !== projectDataRef.current.id) {
            // Another project was opened: the page starts from it.
            appliedId.current = existingProject.id;
            setProjectData(existingProject);
            baseline.current = { charter: charterOf(existingProject), team: teamKey(existingProject.teamMemberIds) };
            return;
        }
        // The same project (a fresh copy of it after a save, or the draft this page just created): the page's own edits - the charter being
        // typed, a team picked but not saved yet - stay as they are; only what the backend decides about the approval is taken.
        appliedId.current = existingProject.id;
        setProjectData(prev => ({ ...prev, approvalStatus: existingProject.approvalStatus, approvalComment: existingProject.approvalComment, approvalHistory: existingProject.approvalHistory }));
    }, [existingProject]);
    useEffect(() => {
        if (initialTab) {
            setActiveTab(initialTab);
        }
    }, [initialTab]);
    const projectCalendar = useMemo(() => pickCalendar(calendars, projectData.calendarId)!, [calendars, projectData.calendarId]);
    const setProjectDataField = useCallback((field: keyof Project, value: any) => {
        setProjectData(prev => ({ ...prev, [field]: value }));
    }, []);
    const saveInProgress = useRef(false);
    const [savingCharter, setSavingCharter] = useState(false);
    // The versions of the charter proposed after its first approval (one request when the charter tab is open): the banner, the status button and
    // the comparison read them. The official charter is the project's own; a proposal never replaces it before its final approval.
    const [charterRevisions, setCharterRevisions] = useState<BackendCharterRevision[]>([]);
    const directoryForCharter = useDirectory();
    const loadCharterRevisions = useCallback(async () => {
        if (!projectData.id || projectData.approvalStatus !== 'Approved') {
            setCharterRevisions([]);
            return;
        }
        const loaded = await projectsApi.charterRevisions(projectData.id);
        if (loaded.ok && loaded.value)
            setCharterRevisions(loaded.value.revisions);
    }, [projectData.id, projectData.approvalStatus]);
    useEffect(() => { if (activeTab === 'charter') void loadCharterRevisions(); }, [activeTab, loadCharterRevisions]);
    const charterNotice = latestCharterNotice(charterRevisions);
    const charterChangePending = charterNotice?.status === 'Pending';
    const [savingTeam, setSavingTeam] = useState(false);
    const fa0 = language === 'fa';
    const { can: canDo } = useAuth();
    // What each tab last saved (or started with). A tab is "dirty" only when its own values differ from that: loading a project, opening the
    // form or filling in defaults is not a change, and saving one tab never moves another tab's baseline.
    const baseline = useRef<{ charter: Partial<Project>; team: string } | null>(null);
    if (baseline.current === null)
        baseline.current = { charter: charterOf(projectData), team: teamKey(projectData.teamMemberIds) };
    const charterDirty = !sameCharter(projectData, baseline.current.charter);
    const teamDirty = teamKey(projectData.teamMemberIds) !== baseline.current.team;
    const projectDataRef = useRef(projectData);
    projectDataRef.current = projectData;
    const teamDirtyRef = useRef(false);
    teamDirtyRef.current = teamDirty;
    const appliedId = useRef<string | undefined>(existingProject?.id);
    const scheduleSaveRef = useRef<(() => Promise<boolean> | boolean) | null>(null);
    // The schedule tab keeps its edits in a working copy until its save is pressed: the page only needs to know whether there are any.
    const [scheduleDirty, setScheduleDirty] = useState(false);
    const [savingSchedule, setSavingSchedule] = useState(false);
    const schedulePublishRef = useRef<(() => Promise<boolean> | boolean) | null>(null);
    const [publishingSchedule, setPublishingSchedule] = useState(false);
    // The schedule change set (pending, else the last refused) that has a real approval request; the status button needs its id.
    const scheduleDirtyRef = useRef(false);
    scheduleDirtyRef.current = scheduleDirty;
    useEffect(() => {
        if (!scheduleDirty)
            return;
        // Closing or refreshing the browser tab with unsaved schedule edits asks first.
        const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [scheduleDirty]);
    const settingsSaveRef = useRef<(() => Promise<void> | void) | null>(null);
    const [savingSettings, setSavingSettings] = useState(false);
    // One definition, the backend's: the project's first charter is approved (see services/projectReadiness).
    const operational = isProjectOperational(projectData);
    // The project's settings edited on screen and not saved (kept here so changing tab, or the charter getting its id, loses nothing).
    // Only the settings tab's own save sends them; nothing else does.
    const [settingsDraft, setSettingsDraft] = useState<SettingsDraft | null>(null);
    useEffect(() => {
        if (!settingsDraft)
            return;
        const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [settingsDraft]);

    /** The project exists on the backend now (created, or created but not sent): the page keeps working on that one and holds its real id. */
    const adoptSaved = (saved: Project, sent: Partial<Project>) => {
        setProjectData(prev => ({ ...prev, id: saved.id, code: saved.code || prev.code, approvalStatus: saved.approvalStatus ?? prev.approvalStatus }));
        if (baseline.current)
            baseline.current = { ...baseline.current, charter: charterOf({ ...sent, code: saved.code || sent.code }) };
    };

    /**
     * The charter tab's own save. A draft stores ONLY the charter (a new project gets its real id here and nothing else is saved or
     * started); "sent" also sends the charter for approval. The team, registers, plan, contracts ... have their own saves.
     */
    const saveCharter = async (mode: 'draft' | 'sent'): Promise<boolean> => {
        if (saveInProgress.current || !onSaveCharter)
            return false;
        if (!projectData.name?.trim()) {
            setInfoModal({ title: t('error'), message: fa0 ? 'نام پروژه را وارد کنید.' : 'Enter the project name.' });
            setActiveTab('charter');
            return false;
        }
        saveInProgress.current = true;
        setSavingCharter(true);
        try {
            if (mode === 'sent' && onCheckProject) {
                const checked = await onCheckProject(projectData as Project);
                if (!checked.ok) {
                    setInfoModal({ title: t('error'), message: projectErrorText({ code: checked.code ?? '', message: checked.message ?? '' }, language, t('projectNameExists')) });
                    setActiveTab('charter');
                    return false;
                }
            }
            const project = { id: '', ...projectData } as Project;
            if (mode === 'sent')
                project.submissionDate = getISODateTimeString();
            if (!projectData.id && mode === 'draft')
                project.approvalStatus = 'Draft';
            const result = await onSaveCharter(project, mode);
            if (result.project?.id) {
                adoptSaved(result.project, project);
                // A change to an approved charter that went to the approvers: the form shows the OFFICIAL charter again (the proposal is
                // read from the banner), so what is on screen is never mistaken for what is in force.
                if (result.charterUpdate === 'PendingApproval') {
                    setProjectData(prev => ({ ...prev, ...charterOf(result.project!) }));
                    if (baseline.current)
                        baseline.current = { ...baseline.current, charter: charterOf(result.project) };
                }
            }
            if (result.ok && result.project?.approvalStatus === 'Approved')
                void loadCharterRevisions();
            return result.ok;
        }
        catch {
            setInfoModal({ title: t('error'), message: fa0 ? 'ثبت پروژه انجام نشد. دوباره تلاش کنید.' : 'Could not save the project. Please try again.' });
            return false;
        }
        finally {
            saveInProgress.current = false;
            setSavingCharter(false);
        }
    };
    const sendCharter = async () => {
        // Sending the charter goes back to the portfolio: a team picked here but not saved would be lost without a word.
        if (teamDirty && !(await appConfirm(fa0 ? 'تیم پروژه هنوز ذخیره نشده و با ارسال منشور از دست می‌رود. ادامه می‌دهید؟' : 'The team has not been saved and would be lost. Continue?')))
            return;
        // The approval runs on the settings the backend HOLDS. Settings edited here but not saved are not those: say so, never save them silently.
        if (settingsDraft) {
            const choice = await appChoice(fa0 ? 'تنظیمات ذخیره‌نشده' : 'Unsaved settings',
                fa0 ? 'تنظیمات پروژه (از جمله گردش کار تأیید منشور) هنوز ذخیره نشده است. اگر الان ارسال کنید، منشور براساس تنظیمات ذخیره‌شده‌ی قبلی (گردش کار موجود) به تأیید می‌رود و تنظیمات ذخیره‌نشده‌ی شما اعمال نمی‌شود.'
                    : 'The project settings (including the charter approval chain) are not saved yet. If you send now, the charter goes to approval on the settings that are stored, not on your unsaved ones.',
                fa0 ? ['رفتن به تنظیمات', 'ارسال با تنظیمات ذخیره‌شده'] : ['Go to settings', 'Send with the saved settings']);
            if (choice !== 1) {
                if (choice === 0)
                    setActiveTab('settings');
                return;
            }
        }
        await saveCharter('sent');
    };
    /** The team tab's own save: only the team goes to the backend, and only for a project that exists. */
    const saveTeamOnly = async () => {
        if (saveInProgress.current)
            return;
        if (!projectData.id) {
            setInfoModal({ title: t('error'), message: fa0 ? 'برای ذخیره‌ی تیم، ابتدا منشور پروژه را به‌صورت پیش‌نویس ذخیره کنید. انتخاب‌های شما تا آن زمان در همین صفحه می‌ماند.' : 'Save the charter as a draft first; your selection stays on this page meanwhile.' });
            return;
        }
        saveInProgress.current = true;
        setSavingTeam(true);
        try {
            const ids = (projectData.teamMemberIds ?? []).map(String);
            const outcome = await registers.saveTeam(projectData.id, ids);
            if (!outcome.ok) {
                setInfoModal({ title: t('error'), message: outcome.message || t('error') });
                return;
            }
            if (baseline.current)
                baseline.current = { ...baseline.current, team: teamKey(ids) };
        }
        finally {
            saveInProgress.current = false;
            setSavingTeam(false);
        }
    };
    // The charter is the only tab that warns before it is left (the other tabs save themselves as they are used).
    const switchTab = async (target: string) => {
        if (target === activeTab || saveInProgress.current)
            return;
        if (activeTab === 'charter' && charterDirty) {
            const approved = projectData.approvalStatus === 'Approved';
            // Only a charter that is still a draft (or was rejected) can be stored as a draft: saving an approved one can restart its approval,
            // and the project's own permission (or the global right to create a project) must allow the save.
            const mayDraft = !approved && !isPendingApproval && !!onSaveCharter && (projectData.id ? mayIn('Projects.Edit') : canDo('Projects.Create'));
            const message = mayDraft
                ? 'تغییرات منشور پروژه هنوز ذخیره نشده است. آیا می‌خواهید تغییرات به‌صورت پیش‌نویس ذخیره شوند؟'
                : 'تغییرات منشور پروژه هنوز ذخیره نشده است و این منشور را نمی‌توان به‌صورت پیش‌نویس ذخیره کرد (تأییدشده است یا اجازه‌ی ذخیره ندارید). با «ادامه بدون ذخیره» این تغییرات کنار گذاشته می‌شوند.';
            const choice = await appChoice('تغییرات ذخیره‌نشده', message, mayDraft ? ['ذخیره پیش‌نویس', 'ادامه بدون ذخیره'] : ['ادامه بدون ذخیره']);
            if (choice === null)
                return; // closed without choosing: stay, keep what was typed, send nothing
            if (mayDraft && choice === 0) {
                if (!(await saveCharter('draft')))
                    return; // refused or failed: stay on the charter with everything that was typed
            }
            else {
                // Continue without saving: the charter goes back to what was last saved (the other tabs are not touched).
                setProjectData(prev => ({ ...prev, ...baseline.current!.charter }));
            }
        }
        if (activeTab === 'schedule' && scheduleDirtyRef.current) {
            const choice = await appChoice('تغییرات ذخیره‌نشده',
                'تغییرات زمان‌بندی پروژه هنوز ذخیره نشده است. با «ذخیره و ادامه» همه‌ی تغییرات یک‌جا ذخیره می‌شود (و اگر برای پروژه گردش کار زمان‌بندی تعریف شده باشد، برای تأیید ارسال می‌شود). با «ادامه بدون ذخیره» این تغییرات کنار گذاشته می‌شوند.',
                ['ذخیره و ادامه', 'ادامه بدون ذخیره']);
            if (choice === null)
                return; // closed without choosing: stay, keep the edits, send nothing
            if (choice === 0 && !(await scheduleSaveRef.current?.()))
                return; // refused or failed: stay on the schedule with the edits
            // Continue without saving: the tab closes and its working copy is dropped.
        }
        setActiveTab(target);
    };
    // --- Modal Handlers ---
    // The registers live on the backend: each handler sends the change there and the project is refreshed with what it now holds.
    // Approval (who decides next, the history, approved / rejected) is the backend's workflow; nothing about it is computed here.
    const registers = useProjects();
    const fa = language === 'fa';
    // The money figures of a project's contracts (what they are worth, what was invoiced) are read from the backend when one of those tabs opens.
    useEffect(() => {
        if ((activeTab === 'contracts' || activeTab === 'invoices') && existingProject?.id && operational)
            void registers.refreshContracts(existingProject.id);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeTab, existingProject?.id, operational]);
    // The page keeps its own copy of the project while it is being edited; the registers are not part of that edit, so they always follow
    // what the backend last returned.
    const liveProject = registers.projects.find(p => p.id === existingProject?.id);
    useEffect(() => {
        if (!liveProject)
            return;
        // The team the backend holds is shown unless the person has changed it here and not saved it yet.
        if (!teamDirtyRef.current && liveProject.teamMemberIds && baseline.current)
            baseline.current = { ...baseline.current, team: teamKey(liveProject.teamMemberIds) };
        // The sprint count is also a charter field: the backend's number is shown unless the person has typed another one here and not
        // saved it (that stays, and stays "unsaved"); when it is shown it becomes the saved value, so reading it is never a change.
        const sprintsEdited = !!baseline.current && !followBackend(projectDataRef.current.sprintCount, baseline.current.charter.sprintCount);
        if (!sprintsEdited && baseline.current)
            baseline.current = { ...baseline.current, charter: { ...baseline.current.charter, sprintCount: liveProject.sprintCount } };
        setProjectData(prev => ({
            ...prev,
            ...(!teamDirtyRef.current && liveProject.teamMemberIds ? { teamMemberIds: liveProject.teamMemberIds } : {}),
            risks: liveProject.risks,
            stakeholders: liveProject.stakeholders,
            statusUpdates: liveProject.statusUpdates,
            delayReasons: liveProject.delayReasons,
            documents: liveProject.documents,
            riskDefinitions: liveProject.riskDefinitions,
            riskMatrixColors: liveProject.riskMatrixColors,
            stakeholderStrategies: liveProject.stakeholderStrategies,
            schedule: liveProject.schedule,
            kanbanTasks: liveProject.kanbanTasks,
            ...(sprintsEdited ? {} : { sprintCount: liveProject.sprintCount }),
            weightingType: liveProject.weightingType,
            plannedProgressType: liveProject.plannedProgressType,
            timeWeightFactor: liveProject.timeWeightFactor,
            costWeightFactor: liveProject.costWeightFactor,
            complexityWeightFactor: liveProject.complexityWeightFactor,
            scheduleSnapshots: liveProject.scheduleSnapshots,
            progressFigures: liveProject.progressFigures,
            scheduleInfo: liveProject.scheduleInfo,
            contracts: liveProject.contracts,
            invoices: liveProject.invoices,
            contractsSummary: liveProject.contractsSummary
        }));
    }, [liveProject?.schedule, liveProject?.kanbanTasks, liveProject?.sprintCount, liveProject?.weightingType, liveProject?.plannedProgressType,
        liveProject?.timeWeightFactor, liveProject?.costWeightFactor, liveProject?.complexityWeightFactor, liveProject?.scheduleSnapshots,
        liveProject?.progressFigures, liveProject?.scheduleInfo, liveProject?.risks, liveProject?.stakeholders, liveProject?.statusUpdates, liveProject?.delayReasons, liveProject?.documents,
        liveProject?.riskDefinitions, liveProject?.riskMatrixColors, liveProject?.stakeholderStrategies,
        liveProject?.contracts, liveProject?.invoices, liveProject?.contractsSummary, liveProject?.teamMemberIds]);
    // Each tab reads what it shows when it opens (and only then): the charter needs nothing beyond the project itself.
    // Parts already read are not read again; the status tab needs the plan too (its reports carry the progress figures).
    const actionsState = useActions();
    const needsInboxRef = React.useRef(false);
    useEffect(() => {
        if (needsInboxRef.current) {
            needsInboxRef.current = false;
            governance.ensureInbox();
        }
    });
    useEffect(() => {
        const id = existingProject?.id;
        // A locked section (the first charter is not approved yet) reads nothing: no data request for it is made.
        if (!id || isTabLocked(activeTab, operational))
            return;
        const sections: ProjectSection[] = TAB_SECTIONS[activeTab] ?? [];
        sections.forEach(section => void registers.ensureProjectSection(id, section));
        if (activeTab === 'actions')
            actionsState.ensureLoaded();
        // The saved copies of the schedule (baselines) belong to the schedule tab of a waterfall project.
        if (activeTab === 'schedule' && existingProject.type === 'waterfall')
            void registers.loadSnapshots(id);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeTab, existingProject?.id, operational]);
    /** Runs a register change; a refusal is shown as the backend worded it. Returns whether it went through. */
    const runChange = async (change: (projectId: string) => Promise<{
        ok: boolean;
        message?: string;
    }>): Promise<boolean> => {
        if (!projectData.id) {
            setInfoModal({
                title: t('error'),
                message: fa ? 'برای ثبت این مورد، ابتدا پروژه را (به‌صورت پیش‌نویس) ذخیره کنید.' : 'Save the project (as a draft) before adding this.'
            });
            return false;
        }
        const outcome = await change(projectData.id);
        if (!outcome.ok)
            setInfoModal({ title: t('error'), message: outcome.message || (fa ? 'انجام نشد.' : 'The change could not be made.') });
        return outcome.ok;
    };
    const decide = (kind: RegisterKind) => (itemId: string, approve: boolean, comment?: string) => runChange(projectId => registers.decide(kind, projectId, itemId, approve, comment));
    // Risks
    const handleSaveRisk = async (riskData: ProjectRisk | Omit<ProjectRisk, 'id'>, mode: SaveMode = 'sent') => {
        if (await runChange(projectId => registers.saveRisk(projectId, riskData, mode))) {
            setIsRiskModalOpen(false);
            setEditingRisk(null);
        }
    };
    const handleEditRisk = (risk: ProjectRisk) => {
        setEditingRisk(risk);
        setIsRiskModalOpen(true);
    };
    const handleDeleteRisk = async (riskId: string) => {
        if (await appConfirm(t('confirmRiskDelete')))
            void runChange(projectId => registers.deleteRisk(projectId, riskId));
    };
    // A saved draft is sent for approval from its row.
    const handleSubmitRisk = (id: string) => void runChange(projectId => registers.submitRisk(projectId, id));
    const handleSubmitStakeholder = (id: string) => void runChange(projectId => registers.submitStakeholder(projectId, id));
    const handleSubmitStatus = (id: string) => void runChange(projectId => registers.submitStatusUpdate(projectId, id));
    const handleSubmitDelay = (id: string) => void runChange(projectId => registers.submitDelayReason(projectId, id));
    const handleSubmitDocument = (id: string) => void runChange(projectId => registers.submitDocument(projectId, id));
    const handleNewDocumentVersion = (id: string, file: File) => void runChange(projectId => registers.uploadDocumentVersion(projectId, id, file));
    const handleApproveRisk = (riskId: string, comment?: string) => void decide('risk')(riskId, true, comment);
    const handleRejectRisk = (riskId: string, comment?: string) => void decide('risk')(riskId, false, comment);
    /** Applies a whole list of risks (the AI suggestions): what is new is created, what is missing is deleted. */
    const handleReplaceRisks = async (next: ProjectRisk[]) => {
        const current = projectData.risks || [];
        for (const risk of next.filter(r => !current.some(c => c.id === r.id))) {
            const { id: _unsaved, ...fresh } = risk;
            if (!(await runChange(projectId => registers.saveRisk(projectId, fresh))))
                return;
        }
        for (const risk of current.filter(c => !next.some(r => r.id === c.id))) {
            if (!(await runChange(projectId => registers.deleteRisk(projectId, risk.id))))
                return;
        }
    };
    // Stakeholders
    const handleSaveStakeholder = async (stakeholderData: ProjectStakeholder | Omit<ProjectStakeholder, 'id'>, mode: SaveMode = 'sent') => {
        if (await runChange(projectId => registers.saveStakeholder(projectId, stakeholderData, mode))) {
            setIsStakeholderModalOpen(false);
            setEditingStakeholder(null);
        }
    };
    const handleEditStakeholder = (stakeholder: ProjectStakeholder) => {
        setEditingStakeholder(stakeholder);
        setIsStakeholderModalOpen(true);
    };
    const handleDeleteStakeholder = async (stakeholderId: string) => {
        if (await appConfirm(fa ? 'آیا از حذف این ذینفع اطمینان دارید؟' : 'Are you sure you want to delete this stakeholder?')) {
            void runChange(projectId => registers.deleteStakeholder(projectId, stakeholderId));
        }
    };
    const handleApproveStakeholder = (stakeholderId: string, comment?: string) => void decide('stakeholder')(stakeholderId, true, comment);
    const handleRejectStakeholder = (stakeholderId: string, comment?: string) => void decide('stakeholder')(stakeholderId, false, comment);
    const handleReplaceStakeholders = async (next: ProjectStakeholder[]) => {
        const current = projectData.stakeholders || [];
        for (const item of next.filter(n => !current.some(c => c.id === n.id))) {
            const { id: _unsaved, ...fresh } = item;
            if (!(await runChange(projectId => registers.saveStakeholder(projectId, fresh))))
                return;
        }
        for (const item of current.filter(c => !next.some(n => n.id === c.id))) {
            if (!(await runChange(projectId => registers.deleteStakeholder(projectId, item.id))))
                return;
        }
    };
    // Status updates
    const handleSaveStatus = async (description: string, mode: SaveMode = 'sent') => {
        if (!description.trim())
            return;
        // The planned / actual progress that go with a report are what this screen shows today; the backend will work them out itself
        // when the schedule is connected (a later phase).
        const shown = enrichProjectWithProgress(projectData as Project, calendars);
        const progress = { planned: shown.plannedProgress, actual: shown.actualProgress };
        if (await runChange(projectId => registers.saveStatusUpdate(projectId, description.trim(), progress, editingStatus?.id, mode))) {
            setIsStatusModalOpen(false);
            setEditingStatus(null);
        }
    };
    const handleEditStatus = (update: ProjectStatusUpdate) => {
        setEditingStatus(update);
        setIsStatusModalOpen(true);
    };
    const handleDeleteStatus = async (id: string) => {
        if (await appConfirm(t('confirmStatusDelete')))
            void runChange(projectId => registers.deleteStatusUpdate(projectId, id));
    };
    const handleApproveStatus = (id: string, comment?: string) => void decide('status')(id, true, comment);
    const handleRejectStatus = (id: string, comment?: string) => void decide('status')(id, false, comment);
    // Delay reasons
    const handleSaveDelay = async (description: string, activityId?: string, mode: SaveMode = 'sent') => {
        if (!description.trim())
            return;
        if (await runChange(projectId => registers.saveDelayReason(projectId, description.trim(), editingDelay?.id, activityId, mode))) {
            setIsDelayModalOpen(false);
            setEditingDelay(null);
        }
    };
    const handleEditDelay = (reason: ProjectDelayReason) => {
        setEditingDelay(reason);
        setIsDelayModalOpen(true);
    };
    const handleDeleteDelay = async (id: string) => {
        const confirmMsg = fa ? 'آیا از حذف این علت تاخیر اطمینان دارید؟' : 'Are you sure you want to delete this delay reason?';
        if (await appConfirm(confirmMsg))
            void runChange(projectId => registers.deleteDelayReason(projectId, id));
    };
    const handleApproveDelay = (id: string, comment?: string) => void decide('delay')(id, true, comment);
    const handleRejectDelay = (id: string, comment?: string) => void decide('delay')(id, false, comment);
    // Documents
    const handleSaveDocument = async (doc: Omit<ProjectDocument, 'id'>, file: File | null, mode: SaveMode = 'sent') => {
        if (!file) {
            setInfoModal({ title: t('error'), message: t('selectFileAndDesc') });
            return;
        }
        if (await runChange(projectId => registers.uploadDocument(projectId, doc, file, mode)))
            setIsDocModalOpen(false);
    };
    const handleEditDocument = (doc: ProjectDocument) => {
        void appAlert(t('editNotImplemented'));
    };
    const handleDeleteDocument = async (id: string) => {
        if (await appConfirm(t('confirmDocDelete')))
            void runChange(projectId => registers.deleteDocument(projectId, id));
    };
    const handleApproveDocument = (id: string, comment?: string) => void decide('document')(id, true, comment);
    const handleRejectDocument = (id: string, comment?: string) => void decide('document')(id, false, comment);
    const handleDownloadDocument = (doc: ProjectDocument) => void runChange(() => registers.downloadDocument(doc));
    // The settings tab saves everything it changed in ONE request (its notice included). The weighting the backend answered with is shown at once;
    // the plan (its weights and progress follow the weighting) is read again only when the schedule tab is next opened.
    const handleWeightingSaved = (saved: Parameters<typeof toUiWeighting>[0]) => {
        if (!projectData.id)
            return;
        registers.applyWaterfallSettings(projectData.id, saved);
        setProjectData(prev => ({ ...prev, ...toUiWeighting(saved) }));
        invalidateReads('/schedule/plan');
    };
    const handleSaveTeam = (ids: number[]) => {
        setProjectData(prev => ({ ...prev, teamMemberIds: ids }));
    };
    // Saved copies of the schedule (baselines and progress records) are kept by the backend.
    const handleSaveSnapshot = async (name: string, type: 'Baseline' | 'Progress Information') => {
        if (!name.trim()) {
            setInfoModal({ title: t('error'), message: t('snapshotNameRequired') });
            return;
        }
        await runChange(projectId => registers.createSnapshot(projectId, name.trim(), type));
    };
    const handleDeleteSnapshot = async (id: string) => {
        if (await appConfirm(t('confirmSnapshotDelete')))
            void runChange(projectId => registers.deleteSnapshot(projectId, id));
    };
    const projectTypeTranslations: Record<ProjectType, TranslationKey> = {
        'waterfall': 'waterfallProject',
        'agile': 'agileProject'
    };
    // The sections a project shows are the backend's setting for it (all of them until it is changed).
    const governance = useGovernance();
    const projectSections = projectData.id ? governance.settingsOf(projectData.id).enabledTabs : undefined;
    const projectTabs = useMemo(() => {
        const enabledTabs = projectSections ?? ['charter', 'schedule', 'team', 'risks', 'stakeholders', 'status', 'delays', 'docs', 'actions', 'contracts', 'invoices'];
        const tabs: {
            id: string;
            name: string;
        }[] = [];
        const allTabs = [
            { id: 'charter', name: t('projectCharter') },
            { id: 'schedule', name: t('projectSchedule') },
            { id: 'team', name: t('projectTeam') },
            { id: 'risks', name: t('projectRisks') },
            { id: 'stakeholders', name: language === 'fa' ? 'ذینفعان پروژه' : 'Project Stakeholders' },
            { id: 'status', name: t('projectStatus') },
            { id: 'delays', name: language === 'fa' ? 'دلایل تاخیر' : 'Reasons for Delay' },
            { id: 'docs', name: t('projectDocuments') },
            { id: 'actions', name: t('relatedActions') },
            { id: 'contracts', name: language === 'fa' ? 'اطلاعات قرارداد' : 'Contract Information' },
            { id: 'invoices', name: language === 'fa' ? 'صورتحساب‌ها' : 'Invoices' },
        ];
        allTabs.forEach(tab => {
            if (enabledTabs.includes(tab.id)) {
                tabs.push(tab);
            }
        });
        if (projectType === 'waterfall') {
            tabs.push({ id: 'settings', name: t('projectSettings') });
        }
        else { // agile
            tabs.push({ id: 'sprints', name: t('sprints') });
        }
        return tabs;
    }, [t, projectType, projectSections, language]);
    const backIcon = language === 'fa' ? 'arrow_forward' : 'arrow_back';
    // M7: the same rule as the backend - the manager, the owner, or someone allowed to manage every project (Projects.ManageAll).
    const isPMOrOwnerOrAdmin = !!(currentUser && (currentUser.role === 'Admin' || canDo('Projects.ManageAll') ||
        String(projectData.projectManagerId) === String(currentUser.id) ||
        String(projectData.ownerId || 1) === String(currentUser.id)));
    // With project roles on, what the person's role holds in this project decides (the backend checks every request itself);
    // otherwise, or until that is known, the rule above stays.
    const access = useProjectPermissions(projectData.id);
    // Same as the backend's manager test for "change others' items": ManageAll, the project's manager or its owner (no fallback owner).
    const isProjectManagerLevel = !!(currentUser && (canDo('Projects.ManageAll') ||
        (!!projectData.projectManagerId && String(projectData.projectManagerId) === String(currentUser.id)) ||
        (!!projectData.ownerId && String(projectData.ownerId) === String(currentUser.id))));
    const mayIn = (...permissions: string[]): boolean =>
        access.enabled && access.ready ? permissions.some(permission => access.can(permission)) : isPMOrOwnerOrAdmin;
    // For single actions: with project roles on, the person's role decides; otherwise nothing is hidden (the backend still refuses).
    const allowedIn = (...permissions: string[]): boolean =>
        !(access.enabled && access.ready) || permissions.some(permission => access.can(permission));
    // The approval state decides what can be done (the same rules the backend enforces).
    const isPendingApproval = projectData.approvalStatus === 'Pending Approval';
    const charterPersonName = (id: string | null) => {
        const person = id ? users.find(u => String(u.id) === id) : undefined;
        return person ? (person.name || person.username) : undefined;
    };
    const charterLookups = {
        userName: (id: string) => charterPersonName(id),
        unitName: (id: string) => directoryForCharter.unitPathById.get(id),
        calendarName: (id: string) => calendars.find(c => String(c.id) === id)?.name
    };
    // A refused version goes back into the form to be corrected and sent again (the refused one stays as history).
    const useRejectedVersion = (revision: BackendCharterRevision) => {
        setProjectData(prev => ({ ...prev, ...projectFieldsOfProposed(revision.proposed, directoryForCharter.unitPathById) }));
    };
    const approvalNotice = isPendingApproval
        ? React.createElement("div", { className: "info-banner", role: "status", style: { margin: '0 0 1rem', padding: '0.75rem 1rem', borderRadius: '10px', background: 'var(--secondary-color)', border: '1px solid var(--border-color)' } },
            language === 'fa' ? 'منشور این پروژه در انتظار تأیید است و تا پایان بررسی قابل ویرایش نیست.' : 'The charter is waiting for approval and cannot be edited until it is decided.')
        : projectData.approvalStatus === 'Rejected'
            ? React.createElement("div", { className: "info-banner", role: "alert", style: { margin: '0 0 1rem', padding: '0.75rem 1rem', borderRadius: '10px', background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b' } },
                React.createElement("strong", null, language === 'fa' ? 'منشور رد شد. ' : 'The charter was rejected. '),
                projectData.approvalComment
                    ? (language === 'fa' ? `دلیل: ${projectData.approvalComment}` : `Reason: ${projectData.approvalComment}`)
                    : (language === 'fa' ? 'دلیلی ثبت نشده است.' : 'No reason was given.'),
                React.createElement("div", { style: { marginTop: '0.35rem' } }, language === 'fa' ? 'منشور را اصلاح کنید و دوباره برای تأیید ارسال کنید.' : 'Correct the charter and send it for approval again.'))
            : null;
    const renderActiveTabContent = () => {
        const isPMOrAdmin = isPMOrOwnerOrAdmin;
        const getFilteredTabItems = <T extends {
            id?: string;
            isApproved?: boolean;
            submittedBy?: string;
            currentApproverId?: string;
        }>(items: T[], tabId: string): T[] => {
            return items.filter(item => {
                if (item.isApproved)
                    return true;
                const isSubmitter = currentUser && item.submittedBy === currentUser.id;
                const isAdmin = currentUser?.role === 'Admin';
                const isPM = currentUser && String(projectData.projectManagerId) === String(currentUser.id);
                const isOwner = currentUser && String(projectData.ownerId || 1) === String(currentUser.id);
                // Whose turn it is comes from the backend's workflow (a substitute's included).
                const isApprover = currentUser && String(item.currentApproverId) === String(currentUser.id);
                if (isSubmitter || isAdmin || isPM || isOwner || isApprover)
                    return true;
                // Only a possible substitute is left: the approvals waiting for the user are read now - and only in this case,
                // never just because a tab was opened.
                if (!governance.inboxLoaded)
                    needsInboxRef.current = true;
                return !!currentUser && governance.waitingForMe(item.id);
            });
        };
        // The business lock: until the project's FIRST charter is approved only the charter and the settings are usable. A locked section is
        // not mounted at all - nothing of it is built or requested - and the person is told what unlocks it. (Permissions are separate.)
        if (isTabLocked(activeTab, operational)) {
            return React.createElement("div", { className: "info-banner locked-tab-notice", role: "status", style: { margin: '0 0 1rem', padding: '0.75rem 1rem', borderRadius: '10px', background: 'var(--secondary-color)', border: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', gap: '0.5rem' } },
                React.createElement("span", { className: "material-symbols-outlined", "aria-hidden": true }, "lock"),
                fa0 ? LOCKED_TAB_MESSAGE.fa : LOCKED_TAB_MESSAGE.en);
        }
        switch (activeTab) {
            case 'charter':
                // The backend refuses charter edits while the charter is with the approvers (project.pending_approval).
                return React.createElement(Fragment, null, approvalNotice, charterNotice && projectData.id ? React.createElement(CharterChangeBanner, { projectId: projectData.id, projectName: projectData.name || '', revision: charterNotice, lookups: charterLookups, personName: charterPersonName, onUseInForm: useRejectedVersion }) : null, React.createElement(ProjectCharterForm, { projectData: projectData, setProjectData: setProjectData, users: users, calendars: calendars, owningUnits: owningUnits, projectStatuses: projectStatuses, currentUser: currentUser, isReadOnly: !mayIn('Projects.Edit') || isPendingApproval || charterChangePending, isEditing: isEditing, onAutoFill: (data: Partial<Project>) => { setProjectData(data); if (baseline.current) baseline.current = { ...baseline.current, charter: { ...baseline.current.charter, owningUnit: data.owningUnit } }; } }));
            case 'team':
                return React.createElement(Fragment, null, !projectData.id ? React.createElement("div", { className: "info-banner", role: "status", style: { margin: '0 0 1rem', padding: '0.75rem 1rem', borderRadius: '10px', background: 'var(--secondary-color)', border: '1px solid var(--border-color)' } },
                    fa0 ? 'پروژه هنوز ذخیره نشده است: انتخاب‌های شما در همین صفحه نگه داشته می‌شود و پس از ذخیره‌ی پیش‌نویس منشور، با دکمه‌ی ذخیره‌ی همین تب ذخیره می‌شود.' : 'The project is not saved yet: your selection is kept on this page and saved with this tab\'s Save once the charter exists.') : null, React.createElement(ProjectTeamTab, {
                    allUsers: users,
                    teamMemberIds: projectData.teamMemberIds || [],
                    onSaveTeam: handleSaveTeam,
                    isReadOnly: !mayIn('ProjectTeam.ManageMembers')
                }));
            case 'risks':
                return React.createElement(ProjectRisksTab, {
                    risks: getFilteredTabItems(projectData.risks || [], 'risks'),
                    users: users,
                    project: projectData as Project,
                    onUpdateRisks: handleReplaceRisks,
                    onUpdateRiskDefinitions: (newDefs) => void runChange(projectId => registers.saveRiskDefinitions(projectId, newDefs)),
                    onUpdateRiskMatrixColors: (colors) => void runChange(projectId => registers.saveRiskMatrixColors(projectId, colors)),
                    onEdit: handleEditRisk,
                    onDelete: handleDeleteRisk,
                    isPMOrAdmin: mayIn('Risks.Edit'),
                    isManager: isProjectManagerLevel,
                    canEdit: allowedIn('Risks.Edit'),
                    canDelete: allowedIn('Risks.Delete'),
                    onApprove: handleApproveRisk,
                    onSubmit: allowedIn('Risks.Submit') ? handleSubmitRisk : undefined,
                    onReject: handleRejectRisk,
                    currentUserId: currentUser?.id,
                    onSaveAction: onSaveAction,
                    calendars: calendars,
                    projects: projects && projects.length > 0 ? projects : (projectData.id ? [projectData as Project] : []),
                    owningUnits: owningUnits,
                    currentUser: currentUser || undefined
                });
            case 'stakeholders':
                return React.createElement(ProjectStakeholdersTab, {
                    stakeholders: getFilteredTabItems(projectData.stakeholders || [], 'stakeholders'),
                    users: users,
                    project: projectData as Project,
                    onUpdateStakeholders: handleReplaceStakeholders,
                    onUpdateStakeholderStrategies: (newStrategies) => void runChange(projectId => registers.saveStakeholderStrategies(projectId, newStrategies)),
                    onEdit: handleEditStakeholder,
                    onDelete: handleDeleteStakeholder,
                    isPMOrAdmin: mayIn('Stakeholders.Edit'),
                    isManager: isProjectManagerLevel,
                    canEdit: allowedIn('Stakeholders.Edit'),
                    canDelete: allowedIn('Stakeholders.Delete'),
                    onApprove: handleApproveStakeholder,
                    onSubmit: allowedIn('Stakeholders.Submit') ? handleSubmitStakeholder : undefined,
                    onReject: handleRejectStakeholder,
                    currentUserId: currentUser?.id,
                    onSaveAction: onSaveAction,
                    calendars: calendars,
                    projects: projects && projects.length > 0 ? projects : (projectData.id ? [projectData as Project] : []),
                    owningUnits: owningUnits,
                    currentUser: currentUser || undefined
                });
            case 'status':
                return React.createElement(ProjectStatusTab, {
                    statusUpdates: getFilteredTabItems(projectData.statusUpdates || [], 'status'),
                    users: users,
                    project: projectData as Project,
                    onEdit: handleEditStatus,
                    onDelete: handleDeleteStatus,
                    isPMOrAdmin: mayIn('ProjectProgress.Edit'),
                    isManager: isProjectManagerLevel,
                    canEdit: allowedIn('ProjectProgress.Edit'),
                    canDelete: allowedIn('ProjectProgress.Delete'),
                    onApprove: handleApproveStatus,
                    onSubmit: allowedIn('ProjectProgress.Submit') ? handleSubmitStatus : undefined,
                    onReject: handleRejectStatus,
                    currentUserId: currentUser?.id
                });
            case 'delays':
                return React.createElement(ProjectDelayReasonsTab, {
                    delayReasons: getFilteredTabItems(projectData.delayReasons || [], 'delays'),
                    users: users,
                    project: projectData as Project,
                    onEdit: handleEditDelay,
                    onDelete: handleDeleteDelay,
                    isPMOrAdmin: mayIn('DelayReasons.Edit'),
                    isManager: isProjectManagerLevel,
                    canEdit: allowedIn('DelayReasons.Edit'),
                    canDelete: allowedIn('DelayReasons.Delete'),
                    onApprove: handleApproveDelay,
                    onSubmit: allowedIn('DelayReasons.Submit') ? handleSubmitDelay : undefined,
                    onReject: handleRejectDelay,
                    currentUserId: currentUser?.id
                });
            case 'docs':
                return React.createElement(ProjectDocumentsTab, {
                    documents: getFilteredTabItems(projectData.documents || [], 'docs'),
                    users: users,
                    project: projectData as Project,
                    onUpdateDocuments: (newDocs: ProjectDocument[]) => {
                        // Only the AI notes can change here; they are kept next to the document (the backend does not hold them).
                        for (const doc of newDocs) {
                            const before = (projectData.documents || []).find(d => d.id === doc.id);
                            if (before && (before.aiSummary !== doc.aiSummary || before.aiRelevance !== doc.aiRelevance || before.aiRelevanceReason !== doc.aiRelevanceReason)) {
                                registers.setDocumentNotes(projectData.id!, doc.id, { aiSummary: doc.aiSummary, aiRelevance: doc.aiRelevance, aiRelevanceReason: doc.aiRelevanceReason });
                            }
                        }
                    },
                    onDownload: handleDownloadDocument,
                    onNewVersion: handleNewDocumentVersion,
                    onEdit: handleEditDocument,
                    onDelete: handleDeleteDocument,
                    isPMOrAdmin: mayIn('ProjectDocuments.Edit'),
                    isManager: isProjectManagerLevel,
                    canEdit: allowedIn('ProjectDocuments.Edit'),
                    canDelete: allowedIn('ProjectDocuments.Delete'),
                    onApprove: handleApproveDocument,
                    onSubmit: allowedIn('ProjectDocuments.Submit') ? handleSubmitDocument : undefined,
                    onReject: handleRejectDocument,
                    currentUserId: currentUser?.id
                });
            case 'schedule':
                if (projectData.id) {
                    if (projectData.type === 'agile') {
                        return React.createElement(ProjectKanbanTab, {
                            project: projectData as Project,
                            users: users,
                            progressUpdates: progressUpdates,
                            onAddKanbanStatusUpdate: onAddKanbanStatusUpdate,
                            isReadOnly: !mayIn('AgileTasks.Edit')
                        });
                    }
                    else if (projectData.type === 'waterfall') {
                        // M9: weights that no longer add up to 100 after the project was sent: the backend accepts the edit and says so.
                        const weightsOff = projectData.scheduleInfo?.weightsTotalNot100;
                        const weightsNotice = weightsOff != null
                            ? React.createElement("div", { className: "info-banner", role: "alert", style: { margin: '0 0 1rem', padding: '0.75rem 1rem', borderRadius: '10px', background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e' } },
                                language === 'fa'
                                    ? `مجموع وزن فعالیت‌ها ${toPersianDigits(weightsOff)} است، نه ۱۰۰. وزن‌ها را اصلاح کنید تا پیشرفت پروژه درست محاسبه شود.`
                                    : `The activity weights add up to ${weightsOff}, not 100. Fix them so the project's progress is calculated correctly.`)
                            : null;
                        return React.createElement(Fragment, null, weightsNotice, React.createElement(ProjectScheduleTab, {
                            project: projectData as Project,
                            users: users,
                            calendars: calendars,
                            isReadOnly: !mayIn('WaterfallActivities.Edit'),
                            currentUser: currentUser,
                            saveRef: scheduleSaveRef,
                            onDirtyChange: setScheduleDirty,
                            publishRef: schedulePublishRef,
                            onSavingChange: setSavingSchedule,
                            onPublishingChange: setPublishingSchedule
                        }));
                    }
                }
                break; // Fall through for placeholder
            case 'sprints':
                if (projectData.id && projectData.type === 'agile') {
                    return React.createElement(ProjectSprintsTab, {
                        project: projectData as Project,
                        users: users,
                        progressUpdates: progressUpdates,
                    });
                }
                break;
            case 'settings':
                if (projectData.type === 'waterfall') {
                    const { rootNode } = calculateScheduleTreeAndProgress(projectData as Project, projectCalendar, projectData.weightingType, projectData.plannedProgressType);
                    const processedSchedule = rootNode ? [rootNode] : (projectData.schedule || []);
                    return React.createElement(ProjectSettingsTab, {
                        project: projectData as Project,
                        calendar: projectCalendar,
                        activities: processedSchedule,
                        onWeightingSaved: handleWeightingSaved,
                        onSavingChange: setSavingSettings,
                        scheduleSnapshots: projectData.scheduleSnapshots || [],
                        onSaveSnapshot: handleSaveSnapshot,
                        onDeleteSnapshot: handleDeleteSnapshot,
                        onViewSnapshot: (snapshot) => onNavigate('view_snapshot', { snapshot, calendar: projectCalendar, project: projectData as Project }),
                        currentUser: currentUser,
                        users: users,
                        isReadOnly: !mayIn('Projects.Edit'),
                        saveRef: settingsSaveRef,
                        draft: settingsDraft,
                        onDraftChange: setSettingsDraft
                    });
                }
                break; // Fall through for placeholder
            case 'actions':
                return React.createElement(ProjectActionsTab, {
                    projectId: projectData.id!,
                    actions: actions,
                    users: users,
                    onNavigate: onNavigate
                });
            case 'contracts':
                return React.createElement(ProjectContractsTab, {
                    contracts: projectData.contracts || [],
                    project: projectData as Project,
                    onSaveContract: async (contract: ProjectContract, mode?: 'draft' | 'sent') => {
                        const outcome = await registers.saveContract(projectData.id!, contract, mode);
                        if (!outcome.ok)
                            setInfoModal({ title: t('error'), message: outcome.message || t('error') });
                        else if (outcome.pendingAddenda)
                            setInfoModal({
                                title: language === 'fa' ? 'قرارداد' : 'Contract',
                                message: mode === 'draft'
                                    ? (language === 'fa' ? 'قرارداد به‌صورت پیش‌نویس ذخیره شد. الحاقیه‌ها پس از تایید قرارداد قابل ثبت‌اند.' : 'The contract was saved as a draft. Addenda can be entered once it is approved.')
                                    : (language === 'fa' ? 'قرارداد برای تایید ارسال شد. الحاقیه‌ها پس از تایید قرارداد قابل ثبت‌اند.' : 'The contract was sent for approval. Addenda can be entered once it is approved.')
                            });
                        return outcome.ok;
                    },
                    onSubmitContract: (id: string) => void runChange(projectId => registers.submitContract(projectId, id)),
                    onDeleteContract: async (id: string) => {
                        const outcome = await registers.deleteContract(projectData.id!, id);
                        if (!outcome.ok)
                            setInfoModal({ title: t('error'), message: outcome.message || t('error') });
                    },
                    isManager: isProjectManagerLevel,
                    isReadOnly: !mayIn('Contracts.Create', 'Contracts.Edit', 'Contracts.ManageAddenda', 'Contracts.Delete', 'Contracts.Submit'),
                    canEdit: allowedIn('Contracts.Edit'),
                    canDelete: allowedIn('Contracts.Delete'),
                    canSubmit: allowedIn('Contracts.Submit'),
                    canManageAddenda: allowedIn('Contracts.ManageAddenda'),
                    currentUser: currentUser,
                    isModalOpen: isContractModalOpen,
                    onCloseModal: () => {
                        setIsContractModalOpen(false);
                        setEditingContract(null);
                    },
                    onOpenAddModal: () => {
                        setEditingContract(null);
                        setIsContractModalOpen(true);
                    },
                    editingContract: editingContract,
                    onEditContract: (c: ProjectContract | null) => {
                        setEditingContract(c);
                        setIsContractModalOpen(true);
                    }
                });
            case 'invoices':
                return React.createElement(ProjectInvoicesTab, {
                    invoices: projectData.invoices || [],
                    contracts: projectData.contracts || [],
                    project: projectData as Project,
                    onSaveInvoice: async (invoice: ProjectInvoice, mode?: 'draft' | 'sent') => {
                        const outcome = await registers.saveInvoice(projectData.id!, invoice, mode);
                        if (!outcome.ok)
                            setInfoModal({ title: t('error'), message: outcome.message || t('error') });
                        return outcome.ok;
                    },
                    onSubmitInvoice: (invoice: ProjectInvoice) => void runChange(projectId => registers.submitInvoice(projectId, invoice)),
                    onDeleteInvoice: async (invoice: ProjectInvoice) => {
                        const outcome = await registers.deleteInvoice(projectData.id!, invoice);
                        if (!outcome.ok)
                            setInfoModal({ title: t('error'), message: outcome.message || t('error') });
                    },
                    isManager: isProjectManagerLevel,
                    isReadOnly: !mayIn('Contracts.ManageInvoices', 'Contracts.Submit'),
                    canEdit: allowedIn('Contracts.ManageInvoices'),
                    canDelete: allowedIn('Contracts.ManageInvoices'),
                    canSubmit: allowedIn('Contracts.Submit'),
                    currentUser: currentUser,
                    isModalOpen: isInvoiceModalOpen,
                    onCloseModal: () => {
                        setIsInvoiceModalOpen(false);
                        setEditingInvoice(null);
                    },
                    onOpenAddModal: () => {
                        setEditingInvoice(null);
                        setIsInvoiceModalOpen(true);
                    },
                    editingInvoice: editingInvoice,
                    onEditInvoice: (inv: ProjectInvoice | null) => {
                        setEditingInvoice(inv);
                        setIsInvoiceModalOpen(true);
                    }
                });
            default:
                const currentTab = projectTabs.find(t => t.id === activeTab);
                return React.createElement("div", { className: "placeholder-content" }, t('sectionUnderConstruction', { section: currentTab?.name || activeTab }));
        }
    };
    const backTarget = fromPage || 'portfolio';
    // The toolbar under the tabs. It shows the buttons of the tab that is open and nothing else: each button calls that tab's own handler and
    // is shown under that tab's own permission (the same checks the header buttons had). A tab with no such operation has no such button.
    // «وضعیت تأیید»: only for an element of this tab that really has an approval request, and still usable while the element is locked.
    const approvalStatusContext = (() => {
        if (!projectData.id || isTabLocked(activeTab, operational)) return null;
        // A change proposed after the first approval has its own approval (and history); otherwise the charter's own first approval.
        if (activeTab === 'charter' && charterNotice?.usedWorkflow)
            return { projectId: projectData.id, subjectType: 'ProjectCharterChange', subjectId: charterNotice.id, subjectTitle: `تغییرات منشور پروژه ${projectData.name}` };
        if (activeTab === 'charter' && ['Pending Approval', 'Approved', 'Rejected'].includes(projectData.approvalStatus))
            return { projectId: projectData.id, subjectType: 'Project', subjectId: projectData.id, subjectTitle: `منشور پروژه ${projectData.name}` };
        return null;
    })();
    const buildToolbar = (): ToolbarAction[] => {
        // A locked section has nothing to add, save, send or export.
        if (isTabLocked(activeTab, operational))
            return [];
        const hasId = !!projectData.id;
        const approvedEdit = isEditing && projectData.approvalStatus === 'Approved';
        const addTitle = (key: TranslationKey | null, fallbackFa: string, fallbackEn: string) => key ? t(key) : (fa0 ? fallbackFa : fallbackEn);
        const add = (key: string, title: string, onClick: () => void): ToolbarAction => ({ key, kind: 'add', icon: 'add', title, onClick });
        const adds: ToolbarAction[] = [];
        if (hasId) {
            if (activeTab === 'risks' && allowedIn('Risks.Create'))
                adds.push(add('add-risk', addTitle('addNewRisk', '', ''), () => { setEditingRisk(null); setIsRiskModalOpen(true); }));
            if (activeTab === 'stakeholders' && allowedIn('Stakeholders.Create'))
                adds.push(add('add-stakeholder', addTitle(null, 'افزودن ذینفع جدید', 'Add New Stakeholder'), () => { setEditingStakeholder(null); setIsStakeholderModalOpen(true); }));
            if (activeTab === 'contracts' && mayIn('Contracts.Create') && isProjectManagerLevel)
                adds.push(add('add-contract', addTitle(null, 'ثبت قرارداد جدید', 'New Contract'), () => { setEditingContract(null); setIsContractModalOpen(true); }));
            if (activeTab === 'invoices' && mayIn('Contracts.ManageInvoices'))
                adds.push(add('add-invoice', addTitle(null, 'ثبت صورتحساب جدید', 'New Invoice'), () => { setEditingInvoice(null); setIsInvoiceModalOpen(true); }));
            if (activeTab === 'status' && allowedIn('ProjectProgress.Create'))
                adds.push(add('add-status', addTitle('addStatus', '', ''), () => { setEditingStatus(null); setIsStatusModalOpen(true); }));
            if (activeTab === 'docs' && allowedIn('ProjectDocuments.Upload'))
                adds.push(add('add-document', addTitle('addDocument', '', ''), () => setIsDocModalOpen(true)));
            if (activeTab === 'delays' && allowedIn('DelayReasons.Create'))
                adds.push(add('add-delay', addTitle(null, 'افزودن علت تاخیر', 'Add Delay Reason'), () => { setEditingDelay(null); setIsDelayModalOpen(true); }));
            if (activeTab === 'actions' && isPMOrOwnerOrAdmin)
                adds.push(add('add-action', addTitle('addRelatedAction', '', ''), () => onNavigate('define_action', { relatedProject: projectData, fromProject: projectData.id })));
        }
        // Save / send: only this tab's own operation.
        const own: ToolbarAction[] = [];
        if (activeTab === 'charter' && isPMOrOwnerOrAdmin && !isPendingApproval && !charterChangePending) {
            // A new project is created under the global right to create projects; an existing one under the project's own edit / submit rights.
            if (hasId ? mayIn('Projects.Edit') : canDo('Projects.Create'))
                own.push({ key: 'save', kind: 'save', icon: 'save', title: isEditing ? t('updateProject') : t('saveInformation'), onClick: () => void saveCharter('draft'), busy: savingCharter });
            if (!approvedEdit && (hasId ? mayIn('Projects.Submit') : canDo('Projects.Create')))
                own.push({ key: 'send', kind: 'send', icon: 'send', title: t('sendForApproval'), onClick: () => void sendCharter(), busy: savingCharter });
        }
        else if (activeTab === 'team' && isPMOrOwnerOrAdmin && mayIn('ProjectTeam.ManageMembers')) {
            own.push({
                key: 'save', kind: 'save', icon: 'save', title: hasId ? t('updateProject') : (fa0 ? 'برای ذخیره‌ی تیم، ابتدا منشور پروژه را به‌صورت پیش‌نویس ذخیره کنید' : 'Save the charter as a draft first'),
                onClick: () => void saveTeamOnly(), disabled: !hasId || !teamDirty, busy: savingTeam
            });
        }
        else if (activeTab === 'schedule' && hasId && projectData.type === 'waterfall' && mayIn('WaterfallActivities.Edit')) {
            // Nothing is sent while the schedule is edited: this button sends every change as one unit (the backend applies it or starts the
            // schedule's approval, by the project's own workflow settings).
            own.push({ key: 'save', kind: 'save', icon: 'save', title: t('updateProject'), onClick: () => void scheduleSaveRef.current?.(), busy: savingSchedule });
            // «ارسال» = publish the saved schedule to the people responsible (not an approval).
            own.push({ key: 'publish', kind: 'send', icon: 'publish', title: fa0 ? 'ارسال' : 'Publish', onClick: () => void schedulePublishRef.current?.(), busy: publishingSchedule || savingSchedule });
        }
        else if (activeTab === 'settings' && projectData.type === 'waterfall' && mayIn('Projects.Edit')) {
            own.push({ key: 'save', kind: 'save', icon: 'save', title: t('updateProject'), onClick: () => void settingsSaveRef.current?.(), busy: savingSettings });
        }
        const sendDrafts: ToolbarAction[] = [];
        // A register tab's saved drafts are sent for approval together (each one as its own request, in order; the first refusal stops and is shown).
        if (hasId) {
            // Only the person's own drafts: someone else's (a manager sees a member's) are sent by their maker.
            const draftsOf = (items: Array<{ isDraft?: boolean; submittedBy?: string }> | undefined) => (items ?? []).filter(item => item.isDraft && (!item.submittedBy || String(item.submittedBy) === String(currentUser?.id)));
            const sendAll = <T,>(items: T[], send: (projectId: string, item: T) => Promise<ProjectOutcome>, allowed: boolean) => {
                if (!allowed || items.length === 0) return;
                sendDrafts.push({
                    key: 'send-drafts', kind: 'send', icon: 'send',
                    title: fa0 ? `ارسال همه پیش‌نویس‌ها (${toPersianDigits(items.length)})` : `Send all drafts (${items.length})`,
                    onClick: () => void (async () => {
                        if (!(await appConfirm(fa0 ? `${toPersianDigits(items.length)} پیش‌نویس برای تأیید ارسال شود؟` : `Send ${items.length} draft(s) for approval?`, { confirmLabel: fa0 ? 'ارسال' : 'Send', danger: false })))
                            return;
                        for (const item of items) {
                            if (!(await runChange(projectId => send(projectId, item))))
                                return;
                        }
                    })()
                });
            };
            if (activeTab === 'risks') sendAll(draftsOf(projectData.risks) as ProjectRisk[], (p, r) => registers.submitRisk(p, r.id), allowedIn('Risks.Create'));
            else if (activeTab === 'stakeholders') sendAll(draftsOf(projectData.stakeholders) as ProjectStakeholder[], (p, r) => registers.submitStakeholder(p, r.id), allowedIn('Stakeholders.Create'));
            else if (activeTab === 'status') sendAll(draftsOf(projectData.statusUpdates) as ProjectStatusUpdate[], (p, r) => registers.submitStatusUpdate(p, r.id), allowedIn('ProjectProgress.Create'));
            else if (activeTab === 'delays') sendAll(draftsOf(projectData.delayReasons) as import("../types").ProjectDelayReason[], (p, r) => registers.submitDelayReason(p, r.id), allowedIn('DelayReasons.Create'));
            else if (activeTab === 'docs') sendAll(draftsOf(projectData.documents) as ProjectDocument[], (p, r) => registers.submitDocument(p, r.id), allowedIn('ProjectDocuments.Upload'));
            else if (activeTab === 'contracts') sendAll(draftsOf(projectData.contracts) as ProjectContract[], (p, r) => registers.submitContract(p, r.id), mayIn('Contracts.Submit'));
            else if (activeTab === 'invoices') sendAll(draftsOf(projectData.invoices) as ProjectInvoice[], (p, r) => registers.submitInvoice(p, r), mayIn('Contracts.Submit'));
        }
        // The old red PDF button only when the form has no print / PDF of its own (they are shown first in the toolbar when it has).
        const pdf: ToolbarAction[] = outputActions ? [] : [{
            key: 'pdf', kind: 'pdf', icon: 'picture_as_pdf', title: fa0 ? 'خروجی PDF' : 'Export to PDF',
            onClick: () => exportDashboardToLandscapePdf(`${projectData.name || 'Project'}_${activeTab}`)
        }];
        // Same order as the header had: an approved project - the add buttons, then save, then PDF; the others - save and send, PDF, then add.
        return approvedEdit ? [...sendDrafts, ...adds, ...own, ...pdf] : [...sendDrafts, ...own, ...pdf, ...adds];
    };
    return (React.createElement("div", { className: "content-container creation-form" }, isRiskModalOpen && React.createElement(RiskModal, {
        isOpen: isRiskModalOpen,
        onClose: () => setIsRiskModalOpen(false),
        onSave: handleSaveRisk,
        risk: editingRisk,
        users: users,
        isEditing: !!(editingRisk && 'id' in editingRisk)
    }), isStakeholderModalOpen && React.createElement(StakeholderModal, {
        isOpen: isStakeholderModalOpen,
        onClose: () => setIsStakeholderModalOpen(false),
        onSave: handleSaveStakeholder,
        stakeholder: editingStakeholder,
        isEditing: !!(editingStakeholder && 'id' in editingStakeholder),
        strategies: projectData.stakeholderStrategies
    }), isStatusModalOpen && React.createElement(StatusUpdateModal, {
        isOpen: isStatusModalOpen,
        onClose: () => { setIsStatusModalOpen(false); setEditingStatus(null); },
        onSave: handleSaveStatus,
        statusUpdate: editingStatus
    }), isDocModalOpen && React.createElement(DocumentModal, {
        isOpen: isDocModalOpen,
        onClose: () => setIsDocModalOpen(false),
        onSave: handleSaveDocument,
        project: projectData as Project
    }), isDelayModalOpen && React.createElement(DelayReasonModal, {
        isOpen: isDelayModalOpen,
        onClose: () => { setIsDelayModalOpen(false); setEditingDelay(null); },
        onSave: handleSaveDelay,
        delayReason: editingDelay,
        activities: [...(projectData.schedule ?? []).map(a => ({ id: a.id, name: a.name })), ...(projectData.kanbanTasks ?? []).map(k => ({ id: k.id, name: k.description }))]
    }), React.createElement("div", { className: "page-header", style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' } }, React.createElement("h2", { style: { margin: 0 } }, isEditing
        ? (projectData.name || (language === 'fa' ? `ویرایش ${t(projectTypeTranslations[projectType])}` : `${t('edit')} ${t(projectTypeTranslations[projectType])}`))
        : (language === 'fa' ? `${t(projectTypeTranslations[projectType])} جدید` : `${t('newProject')} ${t(projectTypeTranslations[projectType])}`)), React.createElement("div", { className: "page-header-actions form-header-actions", style: { display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' } }, formActions, React.createElement("button", { onClick: () => onNavigate(backTarget), className: "back-button", title: isEditing ? t('backToPortfolio') : t('backToProjectTypes'), "aria-label": isEditing ? t('backToPortfolio') : t('backToProjectTypes') } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, backIcon)))), React.createElement("nav", { className: "tabs-nav" }, projectTabs.map(tab => {
        // A section is locked until the first charter is approved (not because the project has no id, and not by permission): it shows a lock
        // and says why; opening it shows the same explanation and loads nothing.
        const locked = isTabLocked(tab.id, operational);
        const why = fa0 ? LOCKED_TAB_MESSAGE.fa : LOCKED_TAB_MESSAGE.en;
        return React.createElement("button", {
            key: tab.id,
            className: `tab-item ${activeTab === tab.id ? 'active' : ''} ${locked ? 'tab-locked' : ''}`,
            onClick: () => void switchTab(tab.id),
            role: "tab",
            title: locked ? why : undefined,
            "aria-selected": activeTab === tab.id,
            "aria-label": locked ? `${tab.name} - ${why}` : undefined,
            "data-locked": locked ? 'true' : undefined,
            style: locked ? { opacity: 0.6 } : undefined
        } as React.HTMLAttributes<HTMLButtonElement>, locked ? React.createElement("span", { className: "material-symbols-outlined", "aria-hidden": true, style: { fontSize: '1rem', verticalAlign: 'middle', marginInlineEnd: '0.25rem' } }, "lock") : null, tab.name);
    })), React.createElement(ProjectToolbar, { tabId: activeTab, actions: buildToolbar(), outputs: outputActions, extra: React.createElement(ApprovalStatusButton, { key: `${projectData.id}:${activeTab}`, context: approvalStatusContext }) }), React.createElement("div", { className: "tab-content" }, renderActiveTabContent())));
};
// --- ProjectPortfolioPage ---
export const ProjectPortfolioPage = ({ readVersion, currentUser, onNavigate, onDeleteProject, onDeleteAction }: {
    readVersion: number;
    currentUser: User;
    onNavigate: (page: string, context?: any) => void;
    onDeleteProject?: (id: string) => Promise<void> | void;
    onDeleteAction?: (id: string) => Promise<void> | void;
}): ReactElement => {
    const { t, language } = useContext(LocalizationContext);
    // The page's own data: one call with only the fields it shows (not every project's registers, plans and contracts).
    const overview = usePortfolioOverview(readVersion);
    const { projects, actions } = overview;
    const menuCounts = useMenuCounts();
    // The history windows show approval histories and status requests: those are read only when one is opened.
    const projectsState = useProjects();
    const actionsState = useActions();
    const directory = useDirectory();
    const [isFilterOpen, setIsFilterOpen] = useState(false);
    const [isGroupingOpen, setIsGroupingOpen] = useState(false);
    const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
    const [filterText, setFilterText] = useState('');
    const [unitFilter, setUnitFilter] = useState('');
    const [statusFilter, setStatusFilter] = useState('');
    const [typeFilter, setTypeFilter] = useState<'all' | 'waterfall' | 'agile' | 'action'>('all');
    const [groupByLevel1, setGroupByLevel1] = useState('unit');
    const [groupByLevel2, setGroupByLevel2] = useState('status');
    const [historyModalProjectId, setHistoryModalProjectId] = useState<string | null>(null);
    const [actionHistoryModalId, setActionHistoryModalId] = useState<string | null>(null);
    const historyModalProject = historyModalProjectId ? projectsState.projects.find(p => p.id === historyModalProjectId) ?? null : null;
    const openProjectHistory = (projectId: string) => { projectsState.ensureLoaded(); setHistoryModalProjectId(projectId); };
    const openActionHistory = (actionId: string) => { actionsState.ensureLoaded(); setActionHistoryModalId(actionId); };
    /** After a delete: the page's list and the menu numbers are read again. */
    const afterDelete = async () => { await overview.reload(); menuCounts.refresh(); };
    const auth = useAuth();
    const workStatusTranslations: Record<WorkStatus, TranslationKey> = {
        'Planning': 'planning', 'In Progress': 'inProgress', 'On Hold': 'onHold', 'Completed': 'completed'
    };
    // Only the id travels: the details page reads the whole project when it opens (and after a refresh).
    const handleEditProjectClick = (project: PortfolioProject) => {
        const page = `create_${project.type}_details`;
        onNavigate(page, { projectId: project.id, type: project.type });
    };
    const handleDeleteProjectClick = async (project: PortfolioProject) => {
        if (!onDeleteProject)
            return;
        const confirmMsg = language === 'fa'
            ? `آیا از حذف پروژه "${project.name}" اطمینان دارید؟`
            : `Are you sure you want to delete project "${project.name}"?`;
        if (await appConfirm(confirmMsg)) {
            await onDeleteProject(project.id);
            await afterDelete();
        }
    };
    const handleDeleteActionClick = async (action: PortfolioAction) => {
        if (!onDeleteAction)
            return;
        const confirmMsg = language === 'fa'
            ? `آیا از حذف اقدام "${action.title}" اطمینان دارید؟`
            : `Are you sure you want to delete action "${action.title}"?`;
        if (await appConfirm(confirmMsg)) {
            await onDeleteAction(action.id);
            await afterDelete();
        }
    };
    const canEditProject = (project: PortfolioProject) => {
        if (!currentUser)
            return false;
        if (currentUser.role === 'Admin' || auth.can('Projects.ManageAll'))
            return true;
        if (String(project.projectManagerId) === String(currentUser.id))
            return true;
        if (String(project.ownerId || 1) === String(currentUser.id))
            return true;
        if (project.isTeamMember)
            return true;
        return false;
    };
    const canDeleteProject = (project: PortfolioProject) => {
        if (!currentUser)
            return false;
        // Deleting for good is its own permission on the backend; the screen only hides the button when it is missing.
        if (!auth.can('Projects.Remove'))
            return false;
        if (currentUser.role === 'Admin')
            return true;
        if (String(project.projectManagerId) === String(currentUser.id))
            return true;
        if (String(project.ownerId || 1) === String(currentUser.id))
            return true;
        return false;
    };
    const canEditAction = (action: PortfolioAction) => {
        return currentUser.role === 'Admin' || currentUser.role === 'Project Manager';
    };
    const canDeleteAction = (action: PortfolioAction) => {
        return currentUser.role === 'Admin' || currentUser.role === 'Project Manager';
    };
    // The units to filter by are the units of what is listed (each row carries its unit's path): no unit tree is read for it.
    const unitFilterOptions = useMemo(() => Array.from(new Set([...projects, ...actions].map(item => getUnitLevel1And2(item.owningUnit)).filter(Boolean))), [projects, actions]);
    // Filtered items
    const filteredProjects = useMemo(() => {
        const lowerCaseFilter = filterText.toLowerCase();
        // `projects` are already only the ones the backend lets this user see.
        return projects
            .filter(p => {
            const nameMatch = filterText ? (p.name.toLowerCase().includes(lowerCaseFilter) || (p.code && p.code.toLowerCase().includes(lowerCaseFilter))) : true;
            const unitMatch = unitFilter ? getUnitLevel1And2(p.owningUnit) === unitFilter : true;
            const statusMatch = statusFilter ? p.status === statusFilter : true;
            const typeMatch = typeFilter === 'all' ? true : (typeFilter === 'waterfall' ? p.type === 'waterfall' : typeFilter === 'agile' ? p.type === 'agile' : false);
            return nameMatch && unitMatch && statusMatch && typeMatch;
        });
    }, [projects, filterText, unitFilter, statusFilter, typeFilter]);
    const filteredActions = useMemo(() => {
        const lowerCaseFilter = filterText.toLowerCase();
        return actions
            .filter(a => {
            const nameMatch = filterText ? a.title.toLowerCase().includes(lowerCaseFilter) : true;
            const unitMatch = unitFilter ? getUnitLevel1And2(a.owningUnit) === unitFilter : true;
            const statusMatch = statusFilter ? a.status === statusFilter : true;
            const typeMatch = typeFilter === 'all' ? true : (typeFilter === 'action');
            return nameMatch && unitMatch && statusMatch && typeMatch;
        });
    }, [actions, filterText, unitFilter, statusFilter, typeFilter]);
    type WrappedPortfolioItem = {
        isProject: boolean;
        project?: PortfolioProject;
        action?: PortfolioAction;
        id: string;
    };
    // Dynamic 2-Level Grouping Computation
    const groupedData = useMemo(() => {
        const allItems: WrappedPortfolioItem[] = [
            ...filteredProjects.map(p => ({ isProject: true, project: p, id: `p-${p.id}` })),
            ...filteredActions.map(a => ({ isProject: false, action: a, id: `a-${a.id}` }))
        ];
        const getGroupKeyAndLabel = (item: WrappedPortfolioItem, dimension: string): {
            key: string;
            label: string;
        } => {
            if (dimension === 'none') {
                return { key: 'all', label: language === 'fa' ? 'همه موارد' : 'All Items' };
            }
            if (dimension === 'type') {
                if (item.isProject) {
                    const isAgile = item.project!.type === 'agile';
                    return {
                        key: item.project!.type,
                        label: isAgile ? (language === 'fa' ? 'پروژه چابک' : 'Agile Project') : (language === 'fa' ? 'پروژه آبشاری' : 'Waterfall Project')
                    };
                }
                else {
                    return { key: 'action', label: language === 'fa' ? 'اقدام' : 'Action' };
                }
            }
            if (dimension === 'unit') {
                const u = item.isProject ? item.project!.owningUnit : item.action!.owningUnit;
                const val = getUnitLevel1And2(u) || (language === 'fa' ? 'تعیین نشده' : 'Unassigned');
                return { key: val, label: t('unitKey', { unit: val }) };
            }
            if (dimension === 'status') {
                const s = item.isProject ? item.project!.status : item.action!.status;
                const val = s || 'Uncategorized';
                const translated = workStatusTranslations[s as WorkStatus] ? t(workStatusTranslations[s as WorkStatus]) : s;
                return { key: val, label: translated };
            }
            if (dimension === 'manager') {
                if (item.isProject) {
                    const name = item.project!.managerLabel || (language === 'fa' ? 'تعیین نشده' : 'Unassigned');
                    return { key: `pm-${item.project!.projectManagerId}`, label: name };
                }
                else {
                    const name = item.action!.responsibleLabel || (language === 'fa' ? 'تعیین نشده' : 'Unassigned');
                    return { key: `resp-${item.action!.responsibleUserId}`, label: name };
                }
            }
            return { key: 'all', label: language === 'fa' ? 'همه موارد' : 'All Items' };
        };
        const level1Map: Record<string, {
            label: string;
            level2Map: Record<string, {
                label: string;
                items: WrappedPortfolioItem[];
            }>;
        }> = {};
        allItems.forEach(item => {
            const l1 = getGroupKeyAndLabel(item, groupByLevel1);
            const l2 = getGroupKeyAndLabel(item, groupByLevel2);
            if (!level1Map[l1.key]) {
                level1Map[l1.key] = { label: l1.label, level2Map: {} };
            }
            if (!level1Map[l1.key].level2Map[l2.key]) {
                level1Map[l1.key].level2Map[l2.key] = { label: l2.label, items: [] };
            }
            level1Map[l1.key].level2Map[l2.key].items.push(item);
        });
        return Object.entries(level1Map).map(([l1Key, l1Val]) => {
            const subgroups = Object.entries(l1Val.level2Map).map(([l2Key, l2Val]) => ({
                key: l2Key,
                label: l2Val.label,
                items: l2Val.items,
                count: l2Val.items.length
            }));
            const totalCount = subgroups.reduce((sum, sg) => sum + sg.count, 0);
            return {
                key: l1Key,
                label: l1Val.label,
                subgroups,
                totalCount
            };
        });
    }, [filteredProjects, filteredActions, groupByLevel1, groupByLevel2, language, t]);
    const isGroupOpen = (key: string) => openGroups[key] !== false;
    const toggleGroup = (key: string) => {
        setOpenGroups(prev => ({ ...prev, [key]: !isGroupOpen(key) }));
    };
    const handleExpandAll = () => {
        setOpenGroups({});
    };
    const handleCollapseAll = () => {
        const collapsed: Record<string, boolean> = {};
        groupedData.forEach(l1 => {
            collapsed[`l1-${l1.key}`] = false;
            l1.subgroups.forEach(l2 => {
                collapsed[`l1-${l1.key}-l2-${l2.key}`] = false;
            });
        });
        setOpenGroups(collapsed);
    };
    const totalCount = filteredProjects.length + filteredActions.length;
    const fmtNum = (num: number) => language === 'fa' ? toPersianDigits(num) : String(num);
    const renderApprovalBadge = (approvalStatus?: string) => {
        // A draft has not been sent to anyone: it is not "waiting for approval" (the inbox rightly has nothing for it).
        let label = language === 'fa' ? 'پیش‌نویس' : 'Draft';
        let bg = 'var(--border-color, #e9ecef)';
        let color = 'var(--text-color, #495057)';
        let border = 'rgba(108,117,125,0.4)';
        if (approvalStatus === 'Pending Approval') {
            label = language === 'fa' ? 'منتظر تایید' : 'Pending Approval';
            bg = 'var(--status-planning-bg, #fff3cd)';
            color = 'var(--status-planning-text, #664d03)';
            border = 'rgba(255,193,7,0.4)';
        }
        else if (approvalStatus === 'Approved') {
            label = language === 'fa' ? 'تایید' : 'Approved';
            bg = 'var(--status-in-progress-bg, #d1e7dd)';
            color = 'var(--status-in-progress-text, #0f5132)';
            border = 'rgba(25,135,84,0.4)';
        }
        else if (approvalStatus === 'Rejected') {
            label = language === 'fa' ? 'رد' : 'Rejected';
            bg = '#f8d7da';
            color = '#842029';
            border = 'rgba(220,53,69,0.4)';
        }
        return React.createElement("span", {
            style: {
                backgroundColor: bg,
                color: color,
                border: `1px solid ${border}`,
                padding: '0.2rem 0.55rem',
                borderRadius: '12px',
                fontSize: '0.78rem',
                fontWeight: 600,
                display: 'inline-block',
                whiteSpace: 'nowrap'
            }
        }, label);
    };
    const renderUnifiedTable = (itemList: WrappedPortfolioItem[]) => (React.createElement("div", { className: "table-responsive" }, React.createElement("table", { className: "users-table" }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", null, language === 'fa' ? 'عنوان' : 'Title'), React.createElement("th", null, t('startDate')), React.createElement("th", null, t('endDate')), React.createElement("th", null, t('status')), React.createElement("th", null, language === 'fa' ? 'وضعیت تایید' : 'Approval Status'), React.createElement("th", null, t('actions')))), React.createElement("tbody", null, itemList.map(item => {
        if (item.isProject && item.project) {
            const p = item.project;
            const isAgile = p.type === 'agile';
            return React.createElement("tr", { key: `p-${p.id}` }, React.createElement("td", null, React.createElement("div", { style: { display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem' } }, p.code && React.createElement("span", { style: { fontSize: '0.75rem', fontWeight: 600, padding: '0.15rem 0.45rem', borderRadius: '4px', backgroundColor: 'var(--border-color)', color: 'var(--text-color)' } }, p.code), React.createElement("span", { style: { fontWeight: 500 } }, p.name), React.createElement("span", { className: `project-type-badge ${isAgile ? 'type-agile' : 'type-waterfall'}` }, isAgile ? (language === 'fa' ? 'چابک' : 'Agile') : (language === 'fa' ? 'آبشاری' : 'Waterfall')))), React.createElement("td", null, formatDate(p.startDate, language)), React.createElement("td", null, formatDate(p.endDate, language)), React.createElement("td", null, React.createElement("span", { className: `project-status-badge status-${p.status.toLowerCase().replace(/ /g, '-')}` }, t(workStatusTranslations[p.status]))), React.createElement("td", null, renderApprovalBadge(p.approvalStatus)), React.createElement("td", { className: "action-cell" }, canEditProject(p) && React.createElement("button", { onClick: () => handleEditProjectClick(p), className: "action-icon edit", "aria-label": t('edit'), title: t('edit') } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "edit")), canDeleteProject(p) && React.createElement("button", { onClick: () => handleDeleteProjectClick(p), className: "action-icon delete", "aria-label": t('delete'), title: t('delete') } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "delete")), React.createElement("button", { onClick: () => openProjectHistory(p.id), className: "action-icon history", "aria-label": t('history'), title: t('history') } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "history")), React.createElement("button", { onClick: () => onNavigate('project_dashboard_details', { projectId: p.id, from: 'portfolio' }), className: "action-icon view", "aria-label": t('viewDashboard'), title: t('viewDashboard') } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "dashboard"))));
        }
        else if (!item.isProject && item.action) {
            const action = item.action;
            return React.createElement("tr", { key: `a-${action.id}` }, React.createElement("td", null, React.createElement("div", { style: { display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem' } }, React.createElement("span", { style: { fontWeight: 500 } }, action.title), React.createElement("span", { className: "project-type-badge type-action" }, language === 'fa' ? 'اقدام' : 'Action'))), React.createElement("td", null, formatDate(action.startDate, language)), React.createElement("td", null, formatDate(action.endDate, language)), React.createElement("td", null, React.createElement("span", { className: `project-status-badge status-${action.status.toLowerCase().replace(/ /g, '-')}` }, t(workStatusTranslations[action.status]))), React.createElement("td", null, renderApprovalBadge('Approved')), React.createElement("td", { className: "action-cell" }, canEditAction(action) && React.createElement("button", { onClick: () => onNavigate('define_action', { actionId: action.id }), className: "action-icon edit", "aria-label": t('edit'), title: t('edit') } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "edit")), canDeleteAction(action) && React.createElement("button", { onClick: () => handleDeleteActionClick(action), className: "action-icon delete", "aria-label": t('delete'), title: t('delete') } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "delete")), React.createElement("button", { onClick: () => openActionHistory(action.id), className: "action-icon history", "aria-label": t('history'), title: t('history') } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "history"))));
        }
        return null;
    })))));
    return (React.createElement("div", { className: "content-container portfolio-workspace" }, React.createElement(PortfolioCreateActions, { onNavigate }), historyModalProject && React.createElement(ProjectHistoryModal, { project: historyModalProject, onClose: () => setHistoryModalProjectId(null) }), actionHistoryModalId && React.createElement(ActionHistoryModal, {
        actionId: actionHistoryModalId,
        users: directory.users, // read when the window is opened (opening it asks for the directory)
        progressUpdates: actionsState.updates,
        actions: actionsState.actions,
        onClose: () => setActionHistoryModalId(null)
    }), React.createElement("div", { className: "page-header" }, React.createElement("h2", null, language === 'fa' ? 'سبد پروژه‌ها و اقدامات' : 'Projects & Actions Portfolio'), React.createElement("div", { className: "page-header-actions" }, React.createElement("button", {
        type: "button",
        className: `filter-toggle-btn ${isFilterOpen ? 'active' : ''}`,
        title: language === 'fa' ? 'فیلترها' : 'Filters',
        "aria-label": language === 'fa' ? 'فیلترها' : 'Filters',
        "aria-expanded": isFilterOpen,
        onClick: () => setIsFilterOpen(!isFilterOpen)
    }, React.createElement("span", { className: "material-symbols-outlined" }, "filter_alt")), React.createElement("button", {
        type: "button",
        className: `grouping-toggle-btn ${isGroupingOpen ? 'active' : ''}`,
        title: language === 'fa' ? 'گروه‌بندی' : 'Grouping',
        "aria-label": language === 'fa' ? 'گروه‌بندی' : 'Grouping',
        "aria-expanded": isGroupingOpen,
        onClick: () => setIsGroupingOpen(!isGroupingOpen)
    }, React.createElement("span", { className: "material-symbols-outlined" }, "schema")), React.createElement("button", { onClick: handleExpandAll, className: "action-icon", title: t('expandAll') } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "unfold_more")), React.createElement("button", { onClick: handleCollapseAll, className: "action-icon", title: t('collapseAll') } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "unfold_less")), React.createElement("button", {
        className: "action-button no-print",
        onClick: () => exportDashboardToLandscapePdf('Project_Portfolio'),
        title: language === 'fa' ? 'خروجی PDF سبد پروژه‌ها' : 'Export Portfolio to PDF',
        style: { padding: '0.6rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#ef4444', border: 'none', color: '#fff', borderRadius: '8px' }
    }, React.createElement("span", { className: "material-symbols-outlined", style: { color: '#fff' } }, "picture_as_pdf")))),
    // FILTERS PANEL
    isFilterOpen && React.createElement("div", { className: "dashboard-filters portfolio-filters", style: { padding: '1rem', backgroundColor: 'var(--secondary-color)', marginBottom: '1rem', borderRadius: '8px', display: 'flex', flexWrap: 'wrap', gap: '1rem' } }, React.createElement("div", { className: "form-group" }, React.createElement("label", { htmlFor: "nameFilter" }, t('filterByProjectName')), React.createElement("input", {
        type: "text",
        id: "nameFilter",
        placeholder: t('filterPlaceholder'),
        value: filterText,
        onChange: e => setFilterText(e.target.value)
    })), React.createElement("div", { className: "form-group" }, React.createElement("label", { htmlFor: "portfolioTypeFilter" }, language === 'fa' ? 'نوع پروژه / اقدام' : 'Project/Action Type'), React.createElement("select", {
        id: "portfolioTypeFilter",
        value: typeFilter,
        onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setTypeFilter(e.target.value as any)
    }, React.createElement("option", { value: "all" }, language === 'fa' ? 'همه انواع (آبشاری، چابک، اقدام)' : 'All Types'), React.createElement("option", { value: "waterfall" }, language === 'fa' ? 'آبشاری' : 'Waterfall'), React.createElement("option", { value: "agile" }, language === 'fa' ? 'چابک' : 'Agile'), React.createElement("option", { value: "action" }, language === 'fa' ? 'اقدام' : 'Action'))), React.createElement("div", { className: "form-group unit-filter-group" }, React.createElement("label", { htmlFor: "unitFilter" }, t('owningUnit')), React.createElement("select", { id: "unitFilter", value: unitFilter, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setUnitFilter(e.target.value) }, React.createElement("option", { value: "" }, t('allUnits')), ...unitFilterOptions.map(unit => React.createElement("option", { key: unit, value: unit }, unit)))), React.createElement("div", { className: "form-group" }, React.createElement("label", { htmlFor: "portfolioStatusFilter" }, t('status')), React.createElement("select", { id: "portfolioStatusFilter", value: statusFilter, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setStatusFilter(e.target.value) }, React.createElement("option", { value: "" }, language === 'fa' ? 'همه وضعیت‌ها' : 'All Statuses'), React.createElement("option", { value: "Planning" }, t('planning')), React.createElement("option", { value: "In Progress" }, t('inProgress')), React.createElement("option", { value: "On Hold" }, t('onHold')), React.createElement("option", { value: "Completed" }, t('completed'))))),
    // GROUPING PANEL
    isGroupingOpen && React.createElement("div", { className: "dashboard-filters portfolio-filters", style: { padding: '1rem', backgroundColor: 'var(--secondary-color)', marginBottom: '1rem', borderRadius: '8px', display: 'flex', flexWrap: 'wrap', gap: '1rem' } }, React.createElement("div", { className: "form-group" }, React.createElement("label", { htmlFor: "groupByLevel1" }, language === 'fa' ? 'گروه‌بندی سطح ۱' : 'Grouping Level 1'), React.createElement("select", { id: "groupByLevel1", value: groupByLevel1, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setGroupByLevel1(e.target.value) }, React.createElement("option", { value: "unit" }, language === 'fa' ? 'واحد مالک' : 'Owning Unit'), React.createElement("option", { value: "status" }, language === 'fa' ? 'وضعیت' : 'Status'), React.createElement("option", { value: "type" }, language === 'fa' ? 'نوع (آبشاری / چابک / اقدام)' : 'Type'), React.createElement("option", { value: "manager" }, language === 'fa' ? 'مدیر / مسئول' : 'Manager / Responsible'), React.createElement("option", { value: "none" }, language === 'fa' ? 'هیچ (بدون گروه‌بندی)' : 'None'))), React.createElement("div", { className: "form-group" }, React.createElement("label", { htmlFor: "groupByLevel2" }, language === 'fa' ? 'گروه‌بندی سطح ۲' : 'Grouping Level 2'), React.createElement("select", { id: "groupByLevel2", value: groupByLevel2, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setGroupByLevel2(e.target.value) }, React.createElement("option", { value: "status" }, language === 'fa' ? 'وضعیت' : 'Status'), React.createElement("option", { value: "unit" }, language === 'fa' ? 'واحد مالک' : 'Owning Unit'), React.createElement("option", { value: "type" }, language === 'fa' ? 'نوع (آبشاری / چابک / اقدام)' : 'Type'), React.createElement("option", { value: "manager" }, language === 'fa' ? 'مدیر / مسئول' : 'Manager / Responsible'), React.createElement("option", { value: "none" }, language === 'fa' ? 'هیچ (بدون گروه‌بندی)' : 'None')))), overview.loading ? React.createElement("div", { className: "placeholder-content", role: "status" }, language === 'fa' ? 'در حال دریافت اطلاعات سبد…' : 'Loading the portfolio…') :
    overview.error !== null ? React.createElement("div", { className: "placeholder-content" },
        React.createElement("p", { role: "alert" }, language === 'fa' ? 'دریافت اطلاعات سبد ناموفق بود.' : 'The portfolio could not be loaded.'),
        React.createElement("button", { type: "button", className: "action-button", onClick: () => void overview.reload() }, language === 'fa' ? 'تلاش دوباره' : 'Try again')) :
    totalCount === 0 ? (React.createElement("div", { className: "placeholder-content" }, t('noProjectsAssigned'))) : (React.createElement("div", { className: "portfolio-container" }, groupedData.map(l1Group => {
        const l1Key = `l1-${l1Group.key}`;
        const isL1Open = isGroupOpen(l1Key);
        // If Level 1 grouping is 'none', render subgroups directly
        if (groupByLevel1 === 'none') {
            return l1Group.subgroups.map(l2Group => {
                const l2Key = `l2-${l2Group.key}`;
                const isL2Open = isGroupOpen(l2Key);
                if (groupByLevel2 === 'none') {
                    return React.createElement("div", { key: l2Key, className: "portfolio-group" }, l2Group.items.length > 0 && renderUnifiedTable(l2Group.items));
                }
                return React.createElement("div", { key: l2Key, className: "portfolio-group" }, React.createElement("h3", { className: "group-header", onClick: () => toggleGroup(l2Key) }, React.createElement("span", null, l2Group.label), React.createElement("span", { className: "portfolio-count-badge" }, fmtNum(l2Group.count)), React.createElement("span", { className: "material-symbols-outlined expand-arrow" }, isL2Open ? 'expand_less' : 'expand_more')), isL2Open && React.createElement("div", { className: "group-content" }, l2Group.items.length > 0 && renderUnifiedTable(l2Group.items)));
            });
        }
        // Normal Level 1 Group
        return React.createElement("div", { key: l1Key, className: "portfolio-group" }, React.createElement("h3", { className: "group-header", onClick: () => toggleGroup(l1Key) }, React.createElement("span", null, l1Group.label), React.createElement("span", { className: "portfolio-count-badge" }, fmtNum(l1Group.totalCount)), React.createElement("span", { className: "material-symbols-outlined expand-arrow" }, isL1Open ? 'expand_less' : 'expand_more')), isL1Open && React.createElement("div", { className: "group-content" }, groupByLevel2 === 'none' ? (
        // Render content directly under L1 if L2 is 'none'
        l1Group.subgroups.map(sub => (React.createElement("div", { key: sub.key }, sub.items.length > 0 && renderUnifiedTable(sub.items))))) : (
        // Level 2 Subgroups
        l1Group.subgroups.map(l2Group => {
            const l2Key = `${l1Key}-l2-${l2Group.key}`;
            const isL2Open = isGroupOpen(l2Key);
            return React.createElement("div", { key: l2Key, className: "portfolio-subgroup" }, React.createElement("h4", { className: "subgroup-header", onClick: () => toggleGroup(l2Key) }, React.createElement("span", null, l2Group.label), React.createElement("span", { className: "portfolio-count-badge subgroup" }, fmtNum(l2Group.count)), React.createElement("span", { className: "material-symbols-outlined expand-arrow" }, isL2Open ? 'expand_less' : 'expand_more')), isL2Open && React.createElement("div", { className: "group-content" }, l2Group.items.length > 0 && renderUnifiedTable(l2Group.items)));
        }))));
    })))));
};
// --- DeleteProjectsPage ---
export const DeleteProjectsPage = ({ projects, onDeleteProject, onNavigate }: {
    projects: Project[];
    onDeleteProject: (id: string) => void;
    onNavigate: (page: string) => void;
}): ReactElement => {
    const { t, language } = useContext(LocalizationContext);
    const backIcon = language === 'fa' ? 'arrow_forward' : 'arrow_back';
    const handleDeleteClick = async (projectId: string) => {
        if (await appConfirm(t('confirmProjectDelete'))) {
            onDeleteProject(projectId);
        }
    };
    return (React.createElement("div", { className: "content-container" }, React.createElement("div", { className: "page-header" }, React.createElement("h2", null, t('deleteProjects'))), React.createElement("div", { className: "table-responsive" }, React.createElement("table", { className: "users-table" }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", null, t('projectName')), React.createElement("th", null, t('docType')), React.createElement("th", null, t('actions')))), React.createElement("tbody", null, projects.length > 0
        ? projects.map(project => (React.createElement("tr", { key: project.id }, React.createElement("td", null, project.name), React.createElement("td", null, project.type), React.createElement("td", { className: "action-cell" }, React.createElement("button", { onClick: () => handleDeleteClick(project.id), className: "action-icon delete", "aria-label": t('delete') } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "delete"))))))
        : React.createElement("tr", null, React.createElement("td", { colSpan: 3 }, t('noProjectsToDelete'))))))));
};
export const DashboardHubPage = ({ onNavigate, projects, users, calendars, initialModal }: {
    onNavigate: (page: string, context?: any) => void;
    projects: Project[];
    users: User[];
    calendars: Calendar[];
    initialModal?: string;
}): ReactElement => {
    const { t, language } = useContext(LocalizationContext);
    const [isOrgModalOpen, setOrgModalOpen] = useState(initialModal === 'org');
    const backIcon = language === 'fa' ? 'arrow_forward' : 'arrow_back';
    const options = useMemo(() => [
        { name: t('overallDashboard'), icon: 'analytics', page: 'dashboard' },
        { name: t('overallActionDashboard'), icon: 'assessment', page: 'action_dashboard' },
        { name: t('organizationalDistributionProjects'), icon: 'corporate_fare', page: 'org_distribution' },
    ], [t]);
    const handleItemClick = (e: React.MouseEvent, page: string) => {
        e.preventDefault();
        if (page === 'org_distribution') {
            setOrgModalOpen(true);
        }
        else {
            onNavigate(page);
        }
    };
    return (React.createElement("div", { className: "content-container" }, React.createElement(AnimatePresence, null, isOrgModalOpen && React.createElement(OrgChartModal, {
        isOpen: isOrgModalOpen,
        onClose: () => setOrgModalOpen(false),
        projects: projects,
        calendars: calendars,
        onNavigate: onNavigate
    })), React.createElement("div", { className: "page-header" }, React.createElement("h2", null, t('dashboardHubTitle'))), React.createElement("div", { className: "strategy-hub-grid" }, options.map((opt) => (React.createElement("a", {
        href: "#",
        className: "settings-item",
        key: opt.page,
        role: "button",
        "aria-label": opt.name,
        onClick: (e) => handleItemClick(e, opt.page)
    } as React.HTMLAttributes<HTMLAnchorElement>, React.createElement("span", { className: "material-symbols-outlined", "aria-hidden": "true" }, opt.icon), React.createElement("span", { className: "settings-text" }, opt.name)))))));
};
export const ProjectDashboardPage = ({ projects, actions = [], users, calendars, onNavigate, owningUnits, projectStatuses }: {
    projects: Project[];
    actions?: ActionItem[];
    users: User[];
    calendars: Calendar[];
    onNavigate: (page: string, context?: any) => void;
    owningUnits: string[];
    projectStatuses: string[];
}): ReactElement => {
    const { t, language } = useContext(LocalizationContext);
    const [isFilterOpen, setIsFilterOpen] = useState(false);
    const [itemTypeFilter, setItemTypeFilter] = useState<'all' | 'project' | 'action'>('all');
    const [filteredWaterfallProjects, setFilteredWaterfallProjects] = useState<EnrichedProject[]>([]);
    const [filteredAgileProjects, setFilteredAgileProjects] = useState<EnrichedProject[]>([]);
    const [nameFilter, setNameFilter] = useState('');
    const [statusFilter, setStatusFilter] = useState('');
    const [unitFilter, setUnitFilter] = useState('');
    const [pmFilter, setPmFilter] = useState('');
    const [groupBy, setGroupBy] = useState<'none' | 'owningUnit' | 'status' | 'projectManager' | 'type'>('owningUnit');
    const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
    const AnimatedNumberCell = ({ value }: {
        value: number;
    }): ReactElement => {
        const cellRef = useRef<HTMLTableCellElement>(null);
        useEffect(() => {
            const node = cellRef.current;
            if (!node)
                return;
            const controls = animate(0, value || 0, {
                duration: 1,
                ease: "easeOut",
                onUpdate: (latest) => {
                    if (node) {
                        const rounded = Math.round(latest);
                        node.textContent = language === 'fa' ? toPersianDigits(rounded) : rounded.toString();
                    }
                }
            });
            return () => controls.stop();
        }, [value, language]);
        return React.createElement("td", { ref: cellRef }, language === 'fa' ? toPersianDigits(0) : 0);
    };
    const unitFilterOptions = useMemo(() => Array.from(new Set(owningUnits.map(u => getUnitLevel1And2(u)).filter(Boolean))), [owningUnits]);
    const enrichedProjects = useMemo(() => {
        return projects
            .filter(p => p.approvalStatus === 'Approved')
            .map(p => enrichProjectWithProgress(p, calendars));
    }, [projects, calendars]);
    useEffect(() => {
        const filtered = enrichedProjects.filter(p => {
            const nameMatch = nameFilter ? p.name.toLowerCase().includes(nameFilter.toLowerCase()) : true;
            const statusMatch = statusFilter ? p.status === statusFilter : true;
            const unitMatch = unitFilter ? getUnitLevel1And2(p.owningUnit) === unitFilter : true;
            const pmMatch = pmFilter ? String(p.projectManagerId) === String(pmFilter) : true;
            return nameMatch && statusMatch && unitMatch && pmMatch;
        });
        setFilteredWaterfallProjects(filtered.filter(p => p.type === 'waterfall'));
        setFilteredAgileProjects(filtered.filter(p => p.type === 'agile'));
    }, [nameFilter, statusFilter, unitFilter, pmFilter, enrichedProjects]);
    const filteredActions = useMemo(() => {
        return actions.filter(a => {
            const titleMatch = nameFilter ? a.title.toLowerCase().includes(nameFilter.toLowerCase()) : true;
            const statusMatch = statusFilter ? a.status === statusFilter : true;
            const unitMatch = unitFilter ? getUnitLevel1And2(a.owningUnit) === unitFilter : true;
            const pmMatch = pmFilter ? a.responsibleUserId === pmFilter : true;
            return titleMatch && statusMatch && unitMatch && pmMatch;
        });
    }, [actions, nameFilter, statusFilter, unitFilter, pmFilter]);
    // Anyone active may be chosen: what they may do comes from their roles, position and post (the server checks it).
    const allProjectManagers = useMemo(() => users.filter(u => u.isActive !== false), [users]);
    const statusTranslations: Record<string, TranslationKey> = {
        'Planning': 'planning',
        'In Progress': 'inProgress',
        'On Hold': 'onHold',
        'Completed': 'completed'
    };
    const projectTypeChartData = useMemo(() => [
        { name: t('waterfallProjects'), value: filteredWaterfallProjects.length, color: 'var(--info-color)' },
        { name: t('agileProjects'), value: filteredAgileProjects.length, color: 'var(--success-color)' }
    ], [t, filteredWaterfallProjects, filteredAgileProjects]);
    const allFilteredProjects = useMemo(() => {
        return [...filteredWaterfallProjects, ...filteredAgileProjects];
    }, [filteredWaterfallProjects, filteredAgileProjects]);
    const totalProjectCount = useMemo(() => allFilteredProjects.length, [allFilteredProjects]);
    const totalActionsCount = useMemo(() => filteredActions.length, [filteredActions]);
    const inProgressProjectsCount = useMemo(() => {
        return allFilteredProjects.filter(isActiveProject).length;
    }, [allFilteredProjects]);
    const inProgressActionsCount = useMemo(() => {
        return filteredActions.filter(a => a.status === 'In Progress').length;
    }, [filteredActions]);
    const totalCost = useMemo(() => {
        return allFilteredProjects.reduce((sum, p) => sum + (p.cost || 0), 0);
    }, [allFilteredProjects]);
    const unitPieChartData = useMemo(() => {
        if (allFilteredProjects.length === 0)
            return [];
        const counts = allFilteredProjects.reduce((acc, p) => {
            const u = getUnitLevel1And2(p.owningUnit) || (language === 'fa' ? 'بدون واحد' : 'Unassigned');
            acc[u] = (acc[u] || 0) + 1;
            return acc;
        }, {} as Record<string, number>);
        const colors = ['#3bf689', '#10B981', '#F59E0B', '#8B5CF6', '#EC4899', '#06d45c', '#F97316', '#14B8A6', '#63f19e', '#E11D48', '#84CC16', '#A855F7'];
        return (Object.entries(counts) as [
            string,
            number
        ][])
            .map(([label, value], index) => ({
            name: label,
            value,
            color: colors[index % colors.length]
        }))
            .sort((a, b) => Number(b.value) - Number(a.value));
    }, [allFilteredProjects, language]);
    const statusDoughnutChartData = useMemo(() => {
        if (allFilteredProjects.length === 0)
            return [];
        const statusColorMap: Record<string, string> = {
            'Planning': '#F59E0B',
            'In Progress': '#25eb77',
            'On Hold': '#9333EA',
            'Completed': '#10B981'
        };
        const counts = allFilteredProjects.reduce((acc, p) => {
            acc[p.status] = (acc[p.status] || 0) + 1;
            return acc;
        }, {} as Record<string, number>);
        return Object.entries(counts).map(([status, value]) => ({
            name: t(statusTranslations[status as WorkStatus] || status as any),
            value,
            color: statusColorMap[status as WorkStatus] || 'var(--inactive-color)'
        }));
    }, [allFilteredProjects, t]);
    const pmChartData = useMemo(() => {
        if (allFilteredProjects.length === 0)
            return [];
        const counts = allFilteredProjects.reduce((acc, p) => {
            const pm = users.find(u => u.id === p.projectManagerId);
            const key = pm?.username || (language === 'fa' ? 'تعیین نشده' : 'Unassigned');
            acc[key] = (acc[key] || 0) + 1;
            return acc;
        }, {} as Record<string, number>);
        const colors = ['#63f19e', '#10B981', '#EC4899', '#F59E0B', '#06d45c', '#8B5CF6', '#F97316', '#14B8A6', '#3bf689', '#E11D48', '#84CC16', '#A855F7'];
        return (Object.entries(counts) as [
            string,
            number
        ][])
            .map(([label, value], index) => ({
            name: label,
            value,
            color: colors[index % colors.length]
        }))
            .sort((a, b) => Number(b.value) - Number(a.value));
    }, [allFilteredProjects, users, language]);
    const groupedProjects = useMemo(() => {
        if (groupBy === 'none')
            return [];
        const map = new Map<string, EnrichedProject[]>();
        allFilteredProjects.forEach(p => {
            let key = '';
            if (groupBy === 'owningUnit')
                key = getUnitLevel1And2(p.owningUnit) || (language === 'fa' ? 'بدون واحد' : 'Unassigned');
            else if (groupBy === 'status')
                key = t(statusTranslations[p.status as WorkStatus] || (p.status as any));
            else if (groupBy === 'projectManager') {
                const pm = users.find(u => u.id === p.projectManagerId);
                key = pm?.username || (language === 'fa' ? 'تعیین نشده' : 'Unassigned');
            }
            else if (groupBy === 'type')
                key = p.type === 'waterfall' ? t('waterfallProjects') : t('agileProjects');
            if (!map.has(key))
                map.set(key, []);
            map.get(key)!.push(p);
        });
        return Array.from(map.entries()).map(([groupTitle, items]) => {
            const grpCost = items.reduce((sum, item) => sum + (item.cost || 0), 0);
            const avgActualProgress = Math.round(items.reduce((sum, item) => sum + (item.actualProgress || 0), 0) / (items.length || 1));
            return { groupTitle, items, totalCost: grpCost, avgActualProgress };
        });
    }, [allFilteredProjects, groupBy, users, t, language]);
    return (React.createElement("div", { className: "content-container" }, React.createElement("div", { className: "page-header" }, React.createElement("h2", null, t('projectAndActionDashboard')), React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: '0.5rem' } }, React.createElement("button", {
        type: "button",
        className: "action-button no-print",
        onClick: () => exportDashboardToLandscapePdf(language === 'fa' ? 'داشبورد پروژه‌ها و اقدامات' : 'Projects and Actions Dashboard'),
        title: language === 'fa' ? 'دریافت خروجی PDF (یک صفحه عرضی)' : 'Export Dashboard PDF (Landscape)',
        style: { padding: '0.6rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#ef4444', border: 'none', color: '#fff', borderRadius: '8px' }
    }, React.createElement("span", { className: "material-symbols-outlined", style: { color: '#fff' } }, "picture_as_pdf")), React.createElement("button", {
        type: "button",
        className: `filter-toggle-btn ${isFilterOpen ? 'active' : ''}`,
        title: language === 'fa' ? 'فیلترها' : 'Filters',
        "aria-label": language === 'fa' ? 'فیلترها' : 'Filters',
        "aria-expanded": isFilterOpen,
        onClick: () => setIsFilterOpen(!isFilterOpen)
    }, React.createElement("span", { className: "material-symbols-outlined" }, "tune")))), isFilterOpen && React.createElement("div", { className: "dashboard-filters" }, React.createElement("div", { className: "form-group" }, React.createElement("label", { htmlFor: "nameFilter" }, language === 'fa' ? 'نام / عنوان' : 'Name / Title'), React.createElement("input", { type: "text", id: "nameFilter", value: nameFilter, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setNameFilter(e.target.value), placeholder: language === 'fa' ? 'جستجو پروژه یا اقدام...' : 'Search projects or actions...' })), React.createElement("div", { className: "form-group" }, React.createElement("label", { htmlFor: "itemTypeFilter" }, language === 'fa' ? 'فیلتر نوع' : 'Type Filter'), React.createElement("select", { id: "itemTypeFilter", value: itemTypeFilter, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setItemTypeFilter(e.target.value as any) }, React.createElement("option", { value: "all" }, language === 'fa' ? 'همه (پروژه و اقدام)' : 'All (Projects & Actions)'), React.createElement("option", { value: "project" }, language === 'fa' ? 'پروژه' : 'Projects'), React.createElement("option", { value: "action" }, language === 'fa' ? 'اقدام' : 'Actions'))), React.createElement("div", { className: "form-group" }, React.createElement("label", { htmlFor: "statusFilter" }, t('status')), React.createElement("select", { id: "statusFilter", value: statusFilter, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setStatusFilter(e.target.value) }, React.createElement("option", { value: "" }, t('allStatuses')), ...projectStatuses.map(statusKey => (React.createElement("option", { key: statusKey, value: statusKey }, t(statusTranslations[statusKey as WorkStatus] || (statusKey as any))))))), React.createElement("div", { className: "form-group unit-filter-group" }, React.createElement("label", { htmlFor: "unitFilter" }, t('owningUnit')), React.createElement("select", { id: "unitFilter", value: unitFilter, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setUnitFilter(e.target.value) }, React.createElement("option", { value: "" }, t('allUnits')), ...unitFilterOptions.map(unit => React.createElement("option", { key: unit, value: unit }, unit))))), React.createElement("div", { className: "dashboard-stats-grid" }, React.createElement("div", { className: "stat-card-stack" }, (itemTypeFilter === 'all' || itemTypeFilter === 'project') && React.createElement("div", { className: "chart-card" }, React.createElement(ProjectCountCard, { count: totalProjectCount, title: t('projectsCount') })), (itemTypeFilter === 'all' || itemTypeFilter === 'action') && React.createElement("div", { className: "chart-card" }, React.createElement(ProjectCountCard, { count: totalActionsCount, title: t('totalActions') })), (itemTypeFilter === 'all' || itemTypeFilter === 'project') && React.createElement("div", { className: "chart-card" }, React.createElement(ProjectCountCard, { count: inProgressProjectsCount, title: t('inProgressProjects') })), (itemTypeFilter === 'all' || itemTypeFilter === 'action') && React.createElement("div", { className: "chart-card" }, React.createElement(ProjectCountCard, { count: inProgressActionsCount, title: t('inProgressActions') })))), React.createElement("div", { className: "dashboard-charts-row" }, (itemTypeFilter === 'all' || itemTypeFilter === 'project') && React.createElement(SwitchableChartCard, { title: t('projectsByStatus'), data: statusDoughnutChartData }), React.createElement(SwitchableChartCard, { title: t('projectsByOwningUnit'), data: unitPieChartData, defaultChartType: 'bar' }), (itemTypeFilter === 'all' || itemTypeFilter === 'project') && React.createElement(SwitchableChartCard, { title: language === 'fa' ? 'پروژه‌ها بر اساس مدیر پروژه' : t('projectManager'), data: pmChartData, defaultChartType: 'pie', pieType: 'pie' })),
    // PROJECTS SECTION
    (itemTypeFilter === 'all' || itemTypeFilter === 'project') && React.createElement(Fragment, null,
    // Waterfall projects table
    React.createElement("div", { className: "form-section", style: { marginTop: '1.5rem' } }, React.createElement("h3", null, t('waterfallProjects')), React.createElement("div", { className: "table-responsive" }, React.createElement("table", { className: "users-table dashboard-table" }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", { style: { width: '45px', textAlign: 'center' } }, language === 'fa' ? 'ردیف' : '#'), React.createElement("th", null, t('projectNameColumn')), React.createElement("th", null, t('startDate')), React.createElement("th", null, t('endDate')), React.createElement("th", null, t('status')), React.createElement("th", { style: { width: '12%' } }, t('plannedPercent')), React.createElement("th", { style: { width: '12%' } }, t('actualPercent')), React.createElement("th", null, t('performancePercentage')), React.createElement("th", { className: "th-actions no-print" }, t('actions')))), React.createElement("tbody", null, filteredWaterfallProjects.length > 0
        ? filteredWaterfallProjects.map((p, idx) => (React.createElement("tr", { key: p.id }, React.createElement("td", { style: { textAlign: 'center' } }, language === 'fa' ? toPersianDigits(idx + 1) : (idx + 1)), React.createElement("td", null, p.name), React.createElement("td", null, formatDate(p.startDate, language)), React.createElement("td", null, formatDate(p.endDate, language)), React.createElement("td", null, React.createElement("span", { className: `project-status-badge status-${p.status.toLowerCase().replace(/ /g, '-')}` }, t(statusTranslations[p.status as WorkStatus] || (p.status as any)))), React.createElement("td", null, React.createElement(ProgressBar, { value: p.plannedProgress, type: 'planned' })), React.createElement("td", null, React.createElement(ProgressBar, { value: p.actualProgress, type: 'actual' })), React.createElement("td", null, React.createElement(PerformanceIndicator, { performance: p.performance })), React.createElement("td", { className: "action-cell no-print" }, React.createElement("button", { onClick: () => onNavigate('project_dashboard_details', { project: p, from: 'dashboard' }), className: "action-icon view", "aria-label": t('viewDashboard') } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "dashboard"))))))
        : React.createElement("tr", null, React.createElement("td", { colSpan: 8, style: { textAlign: 'center' } }, t('noProjectsToDisplay'))))))),
    // Agile projects table
    React.createElement("div", { className: "form-section" }, React.createElement("h3", null, t('agileProjects')), React.createElement("div", { className: "table-responsive" }, React.createElement("table", { className: "users-table dashboard-table" }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", { style: { width: '45px', textAlign: 'center' } }, language === 'fa' ? 'ردیف' : '#'), React.createElement("th", null, t('projectNameColumn')), React.createElement("th", null, t('startDate')), React.createElement("th", null, t('endDate')), React.createElement("th", null, t('status')), React.createElement("th", null, t('totalActivities')), React.createElement("th", null, t('todoCount')), React.createElement("th", null, t('doingCount')), React.createElement("th", null, t('doneCount')), React.createElement("th", { className: "th-actions no-print" }, t('actions')))), React.createElement("tbody", null, filteredAgileProjects.length > 0
        ? filteredAgileProjects.map((p, idx) => (React.createElement("tr", { key: p.id }, React.createElement("td", { style: { textAlign: 'center' } }, language === 'fa' ? toPersianDigits(idx + 1) : (idx + 1)), React.createElement("td", null, p.name), React.createElement("td", null, formatDate(p.startDate, language)), React.createElement("td", null, formatDate(p.endDate, language)), React.createElement("td", null, React.createElement("span", { className: `project-status-badge status-${p.status.toLowerCase().replace(/ /g, '-')}` }, t(statusTranslations[p.status as WorkStatus] || (p.status as any)))), React.createElement(AnimatedNumberCell, { value: p.totalTasks || 0 }), React.createElement(AnimatedNumberCell, { value: p.todoTasks || 0 }), React.createElement(AnimatedNumberCell, { value: p.doingTasks || 0 }), React.createElement(AnimatedNumberCell, { value: p.doneTasks || 0 }), React.createElement("td", { className: "action-cell no-print" }, React.createElement("button", { onClick: () => onNavigate('project_dashboard_details', { project: p, from: 'dashboard' }), className: "action-icon view", "aria-label": t('viewDashboard') } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "dashboard"))))))
        : React.createElement("tr", null, React.createElement("td", { colSpan: 9, style: { textAlign: 'center' } }, t('noProjectsToDisplay')))))))),
    // ACTIONS SECTION
    (itemTypeFilter === 'all' || itemTypeFilter === 'action') && React.createElement("div", { className: "form-section", style: { marginTop: '2rem' } }, React.createElement("h3", null, t('actionsGroup')), React.createElement("div", { className: "table-responsive" }, React.createElement("table", { className: "users-table dashboard-table" }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", { style: { width: '45px', textAlign: 'center' } }, language === 'fa' ? 'ردیف' : '#'), React.createElement("th", null, t('actionTitleColumn')), React.createElement("th", null, t('responsiblePerson')), React.createElement("th", null, t('owningUnit')), React.createElement("th", null, t('startDate')), React.createElement("th", null, t('endDate')), React.createElement("th", null, t('status')), React.createElement("th", { className: "th-actions no-print" }, t('actions')))), React.createElement("tbody", null, filteredActions.length > 0 ? (filteredActions.map((action, idx) => {
        const responsibleUser = users.find(u => u.id === action.responsibleUserId);
        return React.createElement("tr", { key: action.id }, React.createElement("td", { style: { textAlign: 'center' } }, language === 'fa' ? toPersianDigits(idx + 1) : (idx + 1)), React.createElement("td", null, action.title), React.createElement("td", null, responsibleUser?.username || 'N/A'), React.createElement("td", null, action.owningUnit), React.createElement("td", null, formatDate(action.startDate, language)), React.createElement("td", null, formatDate(action.endDate, language)), React.createElement("td", null, React.createElement("span", { className: `project-status-badge status-${action.status.toLowerCase().replace(/ /g, '-')}` }, t(statusTranslations[action.status as WorkStatus] || (action.status as any)))), React.createElement("td", { className: "action-cell no-print" }, React.createElement("button", { onClick: () => onNavigate('define_action', { action, from: 'dashboard' }), className: "action-icon edit", "aria-label": t('edit') }, React.createElement("span", { className: "material-symbols-outlined" }, "edit"))));
    })) : (React.createElement("tr", null, React.createElement("td", { colSpan: 8, style: { textAlign: 'center' } }, t('noActionsAssigned'))))))))));
};
export const ProjectSpecificDashboardPage = ({ users, calendars, onNavigate, progressUpdates, actions, pageContext, currentUser }: {
    users: User[];
    calendars: Calendar[];
    onNavigate: (page: string, context?: any) => void;
    progressUpdates: ProgressUpdate[];
    actions: ActionItem[];
    pageContext: {
        project: Project;
        from: string;
    };
    currentUser?: User | null;
}): ReactElement => {
    const { t, language } = useContext(LocalizationContext);
    const { project, from } = pageContext;
    const relatedActions = useMemo(() => actions.filter(a => a.projectId === project.id), [actions, project.id]);
    const backIcon = language === 'fa' ? 'arrow_forward' : 'arrow_back';
    const enrichedProject = useMemo(() => {
        return enrichProjectWithProgress(project, calendars);
    }, [project, calendars]);
    const getFilteredDashboardItems = <T extends {
        isApproved?: boolean;
        submittedBy?: number;
    }>(items: T[], tabId: string): T[] => {
        // Dashboards count what has been approved; what needs approval (or none) is the backend's workflow.
        return items.filter(item => item.isApproved === true);
    };
    const projectManager = useMemo(() => {
        return users.find(u => u.id === project.projectManagerId);
    }, [users, project.projectManagerId]);
    const workStatusTranslations: Record<WorkStatus, TranslationKey> = {
        'Planning': 'planning', 'In Progress': 'inProgress', 'On Hold': 'onHold', 'Completed': 'completed'
    };
    const projectTypeTranslations: Record<ProjectType, TranslationKey> = {
        'waterfall': 'waterfallProject',
        'agile': 'agileProject'
    };
    const { rootNode } = useMemo(() => {
        if (project.type === 'waterfall') {
            const projectCalendar = pickCalendar(calendars, project.calendarId)!;
            return calculateScheduleTreeAndProgress(project, projectCalendar, project.weightingType, project.plannedProgressType);
        }
        return { rootNode: null };
    }, [project, calendars]);
    const handleBack = () => {
        if (from === 'chatbot' || from === 'dashboard_hub' || !from) {
            onNavigate('dashboard', { project });
        }
        else {
            onNavigate(from, { project });
        }
    };
    return (React.createElement("div", { className: "content-container" }, React.createElement("div", { className: "page-header" }, React.createElement("h2", null, `${t('projectSpecificDashboard')}: ${project.name}`), React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: '0.5rem' } }, React.createElement("button", {
        type: "button",
        className: "action-button no-print",
        onClick: () => exportDashboardToLandscapePdf(`${language === 'fa' ? 'داشبورد پروژه' : 'Project Dashboard'} - ${project.name}`),
        title: language === 'fa' ? 'دریافت خروجی PDF (یک صفحه عرضی)' : 'Export Dashboard PDF (Landscape)',
        style: { padding: '0.6rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#ef4444', border: 'none', color: '#fff', borderRadius: '8px' }
    }, React.createElement("span", { className: "material-symbols-outlined", style: { color: '#fff' } }, "picture_as_pdf")), React.createElement("button", { onClick: handleBack, className: "back-button" } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, backIcon), t('back')))),
    // Charter Summary
    React.createElement("div", { className: "form-section" }, React.createElement("h3", null, t('projectCharterSummary')), React.createElement("div", { className: "charter-summary-table" }, React.createElement("div", { className: "summary-item" }, React.createElement("strong", null, t('projectName')), React.createElement("span", null, enrichedProject.name)), React.createElement("div", { className: "summary-item" }, React.createElement("strong", null, t('projectType')), React.createElement("span", null, t(projectTypeTranslations[enrichedProject.type]))), React.createElement("div", { className: "summary-item" }, React.createElement("strong", null, t('projectManager')), React.createElement("span", null, projectManager?.username || 'N/A')), React.createElement("div", { className: "summary-item" }, React.createElement("strong", null, t('owningUnit')), React.createElement("span", null, enrichedProject.owningUnit)), React.createElement("div", { className: "summary-item" }, React.createElement("strong", null, t('startDate')), React.createElement("span", null, formatDate(enrichedProject.startDate, language))), React.createElement("div", { className: "summary-item" }, React.createElement("strong", null, t('endDate')), React.createElement("span", null, formatDate(enrichedProject.endDate, language))), React.createElement("div", { className: "summary-item summary-item-status" }, React.createElement("strong", null, t('status')), React.createElement("span", { className: `project-status-badge dashboard-status-badge status-${enrichedProject.status.toLowerCase().replace(/ /g, '-')}` }, t(workStatusTranslations[enrichedProject.status]))), React.createElement("div", { className: "summary-item" }, React.createElement("strong", null, t('cost')), React.createElement("span", null, `${language === 'fa' ? toPersianDigits(new Intl.NumberFormat().format(enrichedProject.cost || 0)) : new Intl.NumberFormat().format(enrichedProject.cost || 0)} ${t('rial')}`)))),
    // Progress and Performance Gauges (Waterfall only)
    enrichedProject.type === 'waterfall' && React.createElement("div", { className: "dashboard-stats-grid", style: { gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem', marginBottom: '1rem' } }, React.createElement("div", { className: "chart-card" }, React.createElement("h4", null, t('plannedPercent')), React.createElement(GaugeChart, { value: enrichedProject.plannedProgress, label: "" })), React.createElement("div", { className: "chart-card" }, React.createElement("h4", null, t('actualPercent')), React.createElement(GaugeChart, { value: enrichedProject.actualProgress, label: "" })), React.createElement("div", { className: "chart-card" }, React.createElement("h4", null, t('performancePercentage')), React.createElement(GaugeChart, { value: enrichedProject.performance, label: "" }))),
    // Details based on project type
    enrichedProject.type === 'waterfall' && rootNode && (React.createElement("div", { className: "form-section" }, React.createElement("h3", null, t('topLevelActivities')), React.createElement("div", { className: "table-responsive" }, React.createElement("table", { className: "users-table" }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", { style: { width: '45px', textAlign: 'center' } }, language === 'fa' ? 'ردیف' : '#'), React.createElement("th", null, t('activityName')), React.createElement("th", null, t('startDate')), React.createElement("th", null, t('endDate')), React.createElement("th", null, t('weight')), React.createElement("th", { style: { width: '12.5%' } }, t('plannedPercent')), React.createElement("th", { style: { width: '12.5%' } }, t('actualPercent')))), React.createElement("tbody", null, rootNode.children?.map((activity, idx) => (React.createElement("tr", { key: activity.id }, React.createElement("td", { style: { textAlign: 'center' } }, language === 'fa' ? toPersianDigits(idx + 1) : (idx + 1)), React.createElement("td", null, activity.name), React.createElement("td", null, formatDate(activity.startDate, language)), React.createElement("td", null, formatDate(activity.endDate, language)), React.createElement("td", null, language === 'fa' ? toPersianDigits(Math.round(activity.weight || 0)) : Math.round(activity.weight || 0)), React.createElement("td", null, `${language === 'fa' ? toPersianDigits(Math.round(activity.plannedProgress || 0)) : Math.round(activity.plannedProgress || 0)}%`), React.createElement("td", null, `${language === 'fa' ? toPersianDigits(Math.round(activity.actualProgress || 0)) : Math.round(activity.actualProgress || 0)}%`))))))))), enrichedProject.type === 'agile' && (React.createElement("div", { className: "dashboard-stats-grid", style: { gridTemplateColumns: 'repeat(4, 1fr)', gap: '1rem' } }, React.createElement(ProjectCountCard, { count: enrichedProject.totalTasks || 0, title: t('totalActivities') }), React.createElement(ProjectCountCard, { count: enrichedProject.todoTasks || 0, title: t('todoCount') }), React.createElement(ProjectCountCard, { count: enrichedProject.doingTasks || 0, title: t('doingCount') }), React.createElement(ProjectCountCard, { count: enrichedProject.doneTasks || 0, title: t('doneCount') }))),
    // Project Team
    enrichedProject.teamMemberIds && enrichedProject.teamMemberIds.length > 0 && (React.createElement("div", { className: "form-section" }, React.createElement("h3", null, t('projectTeam')), React.createElement(ProjectTeamTab, { allUsers: users, teamMemberIds: enrichedProject.teamMemberIds, onSaveTeam: () => { }, isReadOnly: true }))),
    // Project Risks
    (() => {
        const filteredRisks = getFilteredDashboardItems(enrichedProject.risks || [], 'risks');
        return filteredRisks.length > 0 && (React.createElement("div", { className: "form-section" }, React.createElement("h3", null, t('projectRisks')), React.createElement(ProjectRisksTab, { risks: filteredRisks, users: users, onEdit: () => { }, onDelete: () => { }, isReadOnly: true, hideApprovalStatus: true })));
    })(),
    // Project Stakeholders
    (() => {
        const filteredStakeholders = getFilteredDashboardItems(enrichedProject.stakeholders || [], 'stakeholders');
        return filteredStakeholders.length > 0 && (React.createElement("div", { className: "form-section" }, React.createElement("h3", null, t('projectStakeholders')), React.createElement(ProjectStakeholdersTab, {
            stakeholders: filteredStakeholders,
            users: users,
            onEdit: () => { },
            onDelete: () => { },
            isReadOnly: true,
            hideApprovalStatus: true
        })));
    })(),
    // Project Status
    (() => {
        const filteredStatus = getFilteredDashboardItems(enrichedProject.statusUpdates || [], 'status');
        return filteredStatus.length > 0 && (React.createElement("div", { className: "form-section" }, React.createElement("h3", null, t('projectStatus')), React.createElement(ProjectStatusTab, { statusUpdates: filteredStatus, users: users, onEdit: () => { }, onDelete: () => { }, isReadOnly: true, hideApprovalStatus: true })));
    })(),
    // Project Delay Reasons
    (() => {
        const filteredDelays = getFilteredDashboardItems(enrichedProject.delayReasons || [], 'delays');
        return filteredDelays.length > 0 && (React.createElement("div", { className: "form-section" }, React.createElement("h3", null, language === 'fa' ? 'دلایل تاخیر' : 'Reasons for Delay'), React.createElement(ProjectDelayReasonsTab, { delayReasons: filteredDelays, users: users, onEdit: () => { }, onDelete: () => { }, isReadOnly: true, hideApprovalStatus: true })));
    })(),
    // Project Documents
    (() => {
        const filteredDocs = getFilteredDashboardItems(enrichedProject.documents || [], 'docs');
        return filteredDocs.length > 0 && (React.createElement("div", { className: "form-section" }, React.createElement("h3", null, t('projectDocuments')), React.createElement(ProjectDocumentsTab, { documents: filteredDocs, users: users, onEdit: () => { }, onDelete: () => { }, isReadOnly: true, hideApprovalStatus: true })));
    })(),
    // Related Actions
    relatedActions.length > 0 && (React.createElement("div", { className: "form-section" }, React.createElement("h3", null, t('relatedActions')), React.createElement(ProjectActionsTab, { projectId: project.id, actions: actions, users: users, onNavigate: onNavigate, isReadOnly: true }))),
    // S-Curve Chart (Waterfall)
    project.type === 'waterfall' && (React.createElement(SCurveChartInline, {
        project: project,
        activities: project.schedule || [],
        calendar: pickCalendar(calendars, project.calendarId)!
    })),
    // Burn-up/down Chart (Agile)
    project.type === 'agile' && (React.createElement(AgileProgressChartInline, {
        project: project,
        progressUpdates: progressUpdates
    }))));
};
export const ScheduleSnapshotPage = ({ pageContext, onNavigate, users }: {
    pageContext: {
        snapshot: ScheduleSnapshot;
        calendar: Calendar;
        project: Project;
    };
    onNavigate: (page: string, context?: any) => void;
    users: User[];
}) => {
    const { t, language } = useContext(LocalizationContext);
    const { snapshot, calendar, project } = pageContext;
    const backIcon = language === 'fa' ? 'arrow_forward' : 'arrow_back';
    // The copy's activities are read from the backend when the page opens; their weights, dates and percentages are the ones saved then.
    const registers = useProjects();
    const [copyActivities, setCopyActivities] = useState<ProjectActivity[] | null>(snapshot.schedule ?? null);
    const [copyError, setCopyError] = useState<string | null>(null);
    useEffect(() => {
        if (snapshot.schedule)
            return;
        let cancelled = false;
        registers.getSnapshotActivities(snapshot.id).then(result => {
            if (cancelled)
                return;
            if (result.ok)
                setCopyActivities(result.activities ?? []);
            else
                setCopyError(result.message ?? 'The copy could not be read.');
        });
        return () => { cancelled = true; };
    }, [snapshot.id]);
    const processedSchedule = useMemo(() => {
        const projectForCalc = {
            ...project, schedule: copyActivities ?? [],
            progressFigures: { plannedProgress: snapshot.plannedProgress ?? 0, actualProgress: snapshot.actualProgress ?? 0, performance: 0 }
        };
        const { rootNode } = calculateScheduleTreeAndProgress(projectForCalc);
        return rootNode ? [rootNode] : [];
    }, [copyActivities, snapshot, project]);
    const renderTaskRows = (tasks: ProjectActivity[], level: number): ReactElement[] => {
        return tasks.flatMap(task => {
            const rows: ReactElement[] = [React.createElement("tr", { key: task.id, className: `task-row ${task.isParent ? 'parent-task summary-row' : 'child-task'}` }, React.createElement("td", { style: { paddingInlineStart: `${level * 20 + 10}px` } }, React.createElement("div", { className: "task-name-cell" }, task.id === 'project-root' ? React.createElement("strong", null, task.name) : React.createElement("span", null, task.name))), React.createElement("td", null, language === 'fa' ? toPersianDigits(task.duration || 0) : (task.duration || 0)), React.createElement("td", null, task.startDate ? formatDate(task.startDate, language) : ''), React.createElement("td", null, task.endDate ? formatDate(task.endDate, language) : ''), React.createElement("td", null, language === 'fa' ? toPersianDigits(Math.round(task.weight || 0)) : Math.round(task.weight || 0)), React.createElement("td", null, users.find(u => u.id === task.assignedToId)?.username || '-'), React.createElement("td", null, task.id === 'project-root' ?
                    React.createElement(ProgressBar, { value: task.plannedProgress || 0, type: 'planned' }) :
                    `${language === 'fa' ? toPersianDigits(Math.round(task.plannedProgress || 0)) : Math.round(task.plannedProgress || 0)}%`), React.createElement("td", null, task.id === 'project-root' ?
                    React.createElement(ProgressBar, { value: task.actualProgress || 0, type: 'actual' }) :
                    `${language === 'fa' ? toPersianDigits(Math.round(task.actualProgress || 0)) : Math.round(task.actualProgress || 0)}%`))];
            if (task.children) {
                rows.push(...renderTaskRows(task.children, level + 1));
            }
            return rows;
        });
    };
    return (React.createElement("div", { className: "content-container" }, React.createElement("div", { className: "page-header" }, React.createElement("h2", null, `${t('viewScheduleSnapshot')}: ${snapshot.name}`), React.createElement("button", { onClick: () => onNavigate('create_waterfall_details', { project, type: 'waterfall' }), className: "back-button" } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, backIcon), t('back'))), React.createElement("div", { className: "schedule-table-container" }, React.createElement("table", { className: "schedule-table" }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", { className: "th-name" }, t('activityName')), React.createElement("th", { className: "th-short" }, t('durationDays')), React.createElement("th", { className: "th-date" }, t('startDate')), React.createElement("th", { className: "th-date" }, t('endDate')), React.createElement("th", { className: "th-weight" }, t('weight')), React.createElement("th", { className: "th-assign" }, t('assignedTo')), React.createElement("th", { className: "th-progress" }, t('plannedPercent')), React.createElement("th", { className: "th-progress" }, t('actualPercent')))), React.createElement("tbody", null, processedSchedule.length > 0 && renderTaskRows(processedSchedule, 0), copyError && React.createElement("tr", null, React.createElement("td", { colSpan: 8, style: { textAlign: 'center', color: 'var(--danger-color, #dc2626)' } }, copyError)))))));
};
export const ActionDashboardPage = ({ actions, users, onNavigate, owningUnits, projectStatuses }: {
    actions: ActionItem[];
    users: User[];
    onNavigate: (page: string, context?: any) => void;
    owningUnits: string[];
    projectStatuses: string[];
}): ReactElement => {
    const { t, language } = useContext(LocalizationContext);
    const [isFilterOpen, setIsFilterOpen] = useState(false);
    const [nameFilter, setNameFilter] = useState('');
    const [statusFilter, setStatusFilter] = useState('');
    const [unitFilter, setUnitFilter] = useState('');
    const [responsibleUserFilter, setResponsibleUserFilter] = useState('');
    const [groupBy, setGroupBy] = useState<'none' | 'owningUnit' | 'status' | 'responsible'>('owningUnit');
    const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
    const backIcon = language === 'fa' ? 'arrow_forward' : 'arrow_back';
    const unitFilterOptions = useMemo(() => Array.from(new Set(owningUnits.map(u => getUnitLevel1And2(u)).filter(Boolean))), [owningUnits]);
    const responsibleUsers = useMemo(() => {
        const userIds = new Set(actions.map(a => a.responsibleUserId));
        return users.filter(u => userIds.has(u.id));
    }, [actions, users]);
    const filteredActions = useMemo(() => {
        return actions.filter(a => {
            const nameMatch = nameFilter ? a.title.toLowerCase().includes(nameFilter.toLowerCase()) : true;
            const statusMatch = statusFilter ? a.status === statusFilter : true;
            const unitMatch = unitFilter ? getUnitLevel1And2(a.owningUnit) === unitFilter : true;
            const responsibleMatch = responsibleUserFilter ? a.responsibleUserId === responsibleUserFilter : true;
            return nameMatch && statusMatch && unitMatch && responsibleMatch;
        });
    }, [nameFilter, statusFilter, unitFilter, responsibleUserFilter, actions]);
    const totalActionsCount = filteredActions.length;
    const inProgressActionsCount = filteredActions.filter(a => a.status === 'In Progress').length;
    const planningActionsCount = filteredActions.filter(a => a.status === 'Planning').length;
    const statusTranslations: Record<string, TranslationKey> = {
        'Planning': 'planning', 'In Progress': 'inProgress', 'On Hold': 'onHold', 'Completed': 'completed'
    };
    const statusChartData = useMemo(() => {
        const statusColorMap: Record<string, string> = {
            'Planning': '#F59E0B',
            'In Progress': '#25eb77',
            'On Hold': '#9333EA',
            'Completed': '#10B981'
        };
        const counts = filteredActions.reduce((acc, a) => {
            acc[a.status] = (acc[a.status] || 0) + 1;
            return acc;
        }, {} as Record<string, number>);
        return Object.entries(counts).map(([status, value]) => ({ name: t(statusTranslations[status] || status as any), value, color: statusColorMap[status] || 'var(--inactive-color)' }));
    }, [filteredActions, t]);
    const responsibleChartData = useMemo(() => {
        const counts = filteredActions.reduce((acc, a) => {
            const userId = a.responsibleUserId || 0;
            acc[userId] = (acc[userId] || 0) + 1;
            return acc;
        }, {} as Record<number, number>);
        const colors = ['#63f19e', '#10B981', '#EC4899', '#F59E0B', '#06d45c', '#8B5CF6', '#F97316', '#14B8A6', '#3bf689', '#E11D48', '#84CC16', '#A855F7'];
        return Object.entries(counts).map(([userId, value], index) => {
            const user = users.find(u => u.id === userId);
            return { name: user?.username || t('unassigned'), value, color: colors[index % colors.length] };
        });
    }, [filteredActions, users, t]);
    const unitChartData = useMemo(() => {
        const counts = filteredActions.reduce((acc, a) => {
            const u = getUnitLevel1And2(a.owningUnit) || (language === 'fa' ? 'بدون واحد' : 'Unassigned');
            acc[u] = (acc[u] || 0) + 1;
            return acc;
        }, {} as Record<string, number>);
        const colors = ['#3bf689', '#10B981', '#F59E0B', '#8B5CF6', '#EC4899', '#06d45c', '#F97316', '#14B8A6', '#63f19e', '#E11D48', '#84CC16', '#A855F7'];
        return Object.entries(counts).map(([label, value], index) => ({
            name: label,
            value,
            color: colors[index % colors.length]
        }));
    }, [filteredActions, language]);
    const groupedActions = useMemo(() => {
        if (groupBy === 'none')
            return [];
        const map = new Map<string, ActionItem[]>();
        filteredActions.forEach(a => {
            let key = '';
            if (groupBy === 'owningUnit')
                key = getUnitLevel1And2(a.owningUnit) || (language === 'fa' ? 'بدون واحد' : 'Unassigned');
            else if (groupBy === 'status')
                key = t(statusTranslations[a.status as WorkStatus] || (a.status as any));
            else if (groupBy === 'responsible') {
                const u = users.find(usr => usr.id === a.responsibleUserId);
                key = u?.username || (language === 'fa' ? 'تعیین نشده' : 'Unassigned');
            }
            if (!map.has(key))
                map.set(key, []);
            map.get(key)!.push(a);
        });
        return Array.from(map.entries()).map(([groupTitle, items]) => {
            const inProgressCount = items.filter(i => i.status === 'In Progress').length;
            const completedCount = items.filter(i => i.status === 'Completed').length;
            return { groupTitle, items, inProgressCount, completedCount };
        });
    }, [filteredActions, groupBy, users, t, language]);
    return React.createElement("div", { className: "content-container" }, React.createElement("div", { className: "page-header" }, React.createElement("h2", null, t('overallActionDashboard')), React.createElement("button", {
        type: "button",
        className: `filter-toggle-btn ${isFilterOpen ? 'active' : ''}`,
        title: language === 'fa' ? 'فیلترها' : 'Filters',
        "aria-label": language === 'fa' ? 'فیلترها' : 'Filters',
        "aria-expanded": isFilterOpen,
        onClick: () => setIsFilterOpen(!isFilterOpen)
    }, React.createElement("span", { className: "material-symbols-outlined" }, "tune"))), isFilterOpen && React.createElement("div", { className: "dashboard-filters" }, React.createElement("div", { className: "form-group" }, React.createElement("label", { htmlFor: "actionNameFilter" }, t('filterByActionName')), React.createElement("input", { type: "text", id: "actionNameFilter", value: nameFilter, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setNameFilter(e.target.value), placeholder: t('filterByActionName') })), React.createElement("div", { className: "form-group" }, React.createElement("label", { htmlFor: "actionStatusFilter" }, t('status')), React.createElement("select", { id: "actionStatusFilter", value: statusFilter, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setStatusFilter(e.target.value) }, React.createElement("option", { value: "" }, t('allStatuses')), Object.keys(statusTranslations).map(statusKey => React.createElement("option", { key: statusKey, value: statusKey }, t(statusTranslations[statusKey as WorkStatus]))))), React.createElement("div", { className: "form-group unit-filter-group" }, React.createElement("label", { htmlFor: "actionUnitFilter" }, t('owningUnit')), React.createElement("select", { id: "actionUnitFilter", value: unitFilter, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setUnitFilter(e.target.value) }, React.createElement("option", { value: "" }, t('allUnits')), unitFilterOptions.map(unit => React.createElement("option", { key: unit, value: unit }, unit))))), React.createElement("div", { className: "dashboard-stats-grid", style: { gridTemplateColumns: 'repeat(3, 1fr)' } }, React.createElement("div", { className: "chart-card" }, React.createElement(ProjectCountCard, { count: totalActionsCount, title: t('totalActions') })), React.createElement("div", { className: "chart-card" }, React.createElement(ProjectCountCard, { count: inProgressActionsCount, title: t('inProgressActions') })), React.createElement("div", { className: "chart-card" }, React.createElement(ProjectCountCard, { count: planningActionsCount, title: t('planningActions') }))), React.createElement("div", { className: "dashboard-stats-grid" }, React.createElement(SwitchableChartCard, { title: t('actionsByStatus'), data: statusChartData }), React.createElement(SwitchableChartCard, { title: t('actionsByResponsible'), data: responsibleChartData }), React.createElement(SwitchableChartCard, { title: t('actionsByOwningUnit'), data: unitChartData })),
    // Grouping Toolbar for Actions
    React.createElement("div", { className: "grouping-toolbar" }, React.createElement("div", { className: "grouping-control" }, React.createElement("label", null, React.createElement("span", { className: "material-symbols-outlined" }, "schema"), language === 'fa' ? 'گروه‌بندی سبد اقدامات بر اساس:' : 'Group Actions By:'), React.createElement("select", { value: groupBy, onChange: (e) => setGroupBy(e.target.value as any) }, React.createElement("option", { value: "owningUnit" }, t('owningUnit')), React.createElement("option", { value: "status" }, t('status')), React.createElement("option", { value: "responsible" }, t('responsiblePerson')), React.createElement("option", { value: "none" }, language === 'fa' ? 'بدون گروه‌بندی (جدول ساده)' : 'Flat Table View'))), React.createElement("div", { className: "group-pill highlight" }, React.createElement("span", { className: "material-symbols-outlined" }, "checklist"), `${filteredActions.length} ${t('totalActions')}`)),
    // Render Grouped Accordion Cards for Actions
    groupBy !== 'none' ? (React.createElement("div", { className: "grouped-actions-container" }, groupedActions.map(grp => (React.createElement("div", {
        key: grp.groupTitle,
        className: `group-accordion-card ${expandedGroups[grp.groupTitle] === true ? 'open' : ''}`
    }, React.createElement("div", {
        className: "group-header",
        onClick: () => setExpandedGroups(prev => ({ ...prev, [grp.groupTitle]: !prev[grp.groupTitle] }))
    }, React.createElement("div", { className: "group-title-area" }, React.createElement("div", { className: "group-icon-badge" }, React.createElement("span", { className: "material-symbols-outlined" }, groupBy === 'owningUnit' ? "domain" :
        groupBy === 'status' ? "task_alt" : "person")), React.createElement("div", null, React.createElement("div", { className: "group-title-text" }, grp.groupTitle), React.createElement("div", { className: "group-stats-pills" }, React.createElement("span", { className: "group-pill" }, `${grp.items.length} ${t('totalActions')}`), React.createElement("span", { className: "group-pill highlight" }, `${grp.inProgressCount} ${t('inProgress')}`), React.createElement("span", { className: "group-pill cost" }, `${grp.completedCount} ${t('completed')}`)))), React.createElement("div", { className: "group-toggle-icon" }, React.createElement("span", { className: "material-symbols-outlined" }, "expand_more"))), expandedGroups[grp.groupTitle] === true && React.createElement("div", { className: "group-content" }, React.createElement("div", { className: "table-responsive" }, React.createElement("table", { className: "users-table dashboard-table" }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", null, t('actionTitleColumn')), React.createElement("th", null, t('responsiblePerson')), React.createElement("th", null, t('owningUnit')), React.createElement("th", null, t('startDate')), React.createElement("th", null, t('endDate')), React.createElement("th", null, t('status')), React.createElement("th", { className: "th-actions no-print" }, t('actions')))), React.createElement("tbody", null, grp.items.map(action => {
        const responsibleUser = users.find(u => u.id === action.responsibleUserId);
        return React.createElement("tr", { key: action.id }, React.createElement("td", null, action.title), React.createElement("td", null, responsibleUser?.username || 'N/A'), React.createElement("td", null, action.owningUnit), React.createElement("td", null, formatDate(action.startDate, language)), React.createElement("td", null, formatDate(action.endDate, language)), React.createElement("td", null, React.createElement("span", { className: `project-status-badge status-${action.status.toLowerCase().replace(/ /g, '-')}` }, t(statusTranslations[action.status as WorkStatus] || (action.status as any)))), React.createElement("td", { className: "action-cell no-print" }, React.createElement("button", { onClick: () => onNavigate('define_action', { action, from: 'action_dashboard' }), className: "action-icon edit", "aria-label": t('edit') }, React.createElement("span", { className: "material-symbols-outlined" }, "edit"))));
    })))))))))) : (React.createElement("div", { className: "form-section" }, React.createElement("h3", null, t('actionsGroup')), React.createElement("div", { className: "table-responsive" }, React.createElement("table", { className: "users-table dashboard-table" }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", null, t('actionTitleColumn')), React.createElement("th", null, t('responsiblePerson')), React.createElement("th", null, t('owningUnit')), React.createElement("th", null, t('startDate')), React.createElement("th", null, t('endDate')), React.createElement("th", null, t('status')), React.createElement("th", { className: "th-actions no-print" }, t('actions')))), React.createElement("tbody", null, filteredActions.length > 0 ? (filteredActions.map(action => {
        const responsibleUser = users.find(u => u.id === action.responsibleUserId);
        return React.createElement("tr", { key: action.id }, React.createElement("td", null, action.title), React.createElement("td", null, responsibleUser?.username || 'N/A'), React.createElement("td", null, action.owningUnit), React.createElement("td", null, formatDate(action.startDate, language)), React.createElement("td", null, formatDate(action.endDate, language)), React.createElement("td", null, React.createElement("span", { className: `project-status-badge status-${action.status.toLowerCase().replace(/ /g, '-')}` }, t(statusTranslations[action.status as WorkStatus] || (action.status as any)))), React.createElement("td", { className: "action-cell no-print" }, React.createElement("button", { onClick: () => onNavigate('define_action', { action, from: 'action_dashboard' }), className: "action-icon edit", "aria-label": t('edit') }, React.createElement("span", { className: "material-symbols-outlined" }, "edit"))));
    })) : (React.createElement("tr", null, React.createElement("td", { colSpan: 7, style: { textAlign: 'center' } }, t('noActionsAssigned'))))))))));
};
