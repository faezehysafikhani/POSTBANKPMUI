import { appAlert, appConfirm } from '../tmpb/utils/appDialog';
import React, { useState, useContext, useEffect, useMemo, useRef, FormEvent, ChangeEvent, ReactElement, Fragment } from 'react';
import { LocalizationContext } from '../context';
import { User, Project, ProjectActivity, KanbanTask, ProgressUpdate, EnrichedTask, KanbanStatus, UserRole, TranslationKey, ProgressUpdateStatus, TaskPriority, EnrichedKanbanTask, ActionItem, WorkStatus, Delegation, ProjectApprovalRecord, WorkflowEntityType } from '../types';
import { useGovernance } from '../directory/GovernanceContext';
import { TaskSubmissionModal, ActivityHistoryModal, KanbanStatusUpdateModal, KanbanHistoryModal, ProjectHistoryModal, ActionStatusUpdateModal, ActionHistoryModal, ApprovalHistoryModal, DelegationModal, MyDelegationsModal, ApprovalCommentModal, TabItemHistoryModal } from '../components/Modals';
import { formatDate, formatDateTime, toPersianDigits, getISODateString, getISODateTimeString } from '../utils';
import { ApprovalStatusButton } from '../components/approvalStatus/ApprovalStatusButton';
import { useProjects } from '../directory/ProjectsContext';
import { useActions } from '../directory/ActionsContext';
import { approvals } from '../services/backend/registers';
import { approvalCenterItemsApi, BackendApprovalCenterItem, BackendApprovalCenterItems } from '../services/backend/approvalStatus';
import { ProgressReportStatusButton } from '../components/approvalStatus/ProgressReportStatus';
import { ActivityStatusBadge } from '../components/ActivityStatusBadge';
import { CharterCompareButton } from '../components/CharterChangeBanner';
import { taskCenterApi, BackendTaskCenterReport, BackendTaskCenter, toEnrichedActivity, toEnrichedTask, toRowAction, uiResponseStatusOf } from '../services/backend/taskCenter';
import { agile, waterfall } from '../services/backend/planning';
import { actionsApi } from '../services/backend/actions';
import { riskResponses } from '../services/backend/registers';
import { backendTaskStatusOf } from '../services/backend/planningMappers';
import { backendActionStatusOf } from '../services/backend/actionMappers';
import { backendResponseStatusOf } from '../services/backend/registerMappers';
import { persianText } from '../tmpb/utils/errorMessages';
import { useAuth } from '../directory/AuthContext';
import { useDirectory } from '../directory/DirectoryContext';
import { useMenuCounts } from '../directory/MenuCountsContext';
import { usePageDataOperation } from '../operations/usePageDataOperation';
import type { RegisterKind } from '../services/backend/registers';
import { ProgressBar } from '../components/Indicators';
import { OwningUnitTreeSelect } from '../components/Forms';
import type { EditUserForm, NewUserForm, Outcome } from '../directory/DirectoryContext';
export const TaskCenterPage = ({ projects, actions, users, currentUser, progressUpdates, onNavigate, delegations, onDelegateTask, onDeactivateDelegation }: {
    projects: Project[];
    actions: ActionItem[];
    users: User[];
    currentUser: User;
    progressUpdates: ProgressUpdate[];
    onNavigate: (page: string) => void;
    delegations: Delegation[];
    onDelegateTask: (type: 'waterfall' | 'agile' | 'action', itemId: string | number, projectId: string | undefined, delegateeId: string) => Promise<void> | void;
    onDeactivateDelegation: (delegationId: string) => Promise<void> | void;
}): ReactElement => {
    const { t, language } = useContext(LocalizationContext);
    // Grouping & Filtering States
    const [isFilterOpen, setIsFilterOpen] = useState(false);
    const [isGroupingOpen, setIsGroupingOpen] = useState(false);
    const [groupByLevel1, setGroupByLevel1] = useState<string>('type'); // Default Level 1 = Type (Waterfall, Agile, Action)
    const [groupByLevel2, setGroupByLevel2] = useState<string>('project'); // Default Level 2 = Project Name
    const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
    const [filterText, setFilterText] = useState<string>('');
    const [typeFilter, setTypeFilter] = useState<string>('all');
    const [projectFilter, setProjectFilter] = useState<string>('all');
    const [statusFilter, setStatusFilter] = useState<string>('all');
    // Waterfall state
    const [progressValues, setProgressValues] = useState<Record<string, number>>({});
    const [submissionModalTask, setSubmissionModalTask] = useState<EnrichedTask | null>(null);
    // Agile state
    const [statusUpdateModalTask, setStatusUpdateModalTask] = useState<EnrichedKanbanTask | null>(null);
    // Action state
    const [actionStatusUpdateModal, setActionStatusUpdateModal] = useState<ActionItem | null>(null);
    // Delegation state
    const [delegationModalTask, setDelegationModalTask] = useState<{
        type: 'waterfall' | 'agile' | 'action';
        item: EnrichedTask | EnrichedKanbanTask | ActionItem;
    } | null>(null);
    const [isMyDelegationsModalOpen, setIsMyDelegationsModalOpen] = useState<boolean>(false);
    const backIcon = language === 'fa' ? 'arrow_forward' : 'arrow_back';
    // The whole task centre comes from ONE request: every row is complete (project, title, approver, dates, state), so nothing is asked per
    // row, and the projects / actions / users the other screens read are not read for it. A form that needs more reads it when it is opened.
    const { session } = useAuth();
    const tenantId = session?.user.tenantId ?? '';
    const menuCounts = useMenuCounts();
    const registers = useProjects();
    const actionsState = useActions();
    const governance = useGovernance();
    const directory = useDirectory();
    const [centre, setCentre] = useState<{
        data: BackendTaskCenter | null;
        failed: boolean;
    }>({ data: null, failed: false });
    const centreSequence = useRef(0);
    const loadCentre = async (refresh = false) => {
        const sequence = ++centreSequence.current;
        const result = await taskCenterApi.list(refresh);
        if (sequence !== centreSequence.current)
            return;
        if (result.ok && result.value)
            menuCounts.setTaskCenter(result.value.attentionCount);
        setCentre(result.ok && result.value ? { data: result.value, failed: false } : { data: null, failed: true });
    };
    // While this page is open its own answer carries the menu's number, so the menu does not ask for it a second time.
    useEffect(() => menuCounts.claimTaskCenter(), []);
    useEffect(() => {
        void loadCentre();
        return () => { centreSequence.current++; };
    }, [currentUser?.id]);
    usePageDataOperation('page.task_center', !centre.data && !centre.failed, centre.failed ? (language === 'fa' ? 'دریافت کارتابل وظایف انجام نشد.' : 'The task centre could not be loaded.') : null);
    // Normalize all task types into a unified TaskCenterItem
    type TaskCenterItem = {
        id: string;
        originalType: 'waterfall' | 'agile' | 'action' | 'risk_response';
        title: string;
        projectName: string;
        projectId?: string;
        startDate?: string;
        endDate?: string;
        approverName: string;
        status: string;
        priority: string;
        delegatedToMe: boolean;
        rawItem: any;
    };
    const allNormalizedTasks = useMemo(() => {
        const list: TaskCenterItem[] = [];
        const riskPrefix = language === 'fa' ? 'پاسخ ریسک: ' : 'Risk Response: ';
        (centre.data?.items ?? []).forEach(item => {
            const approverName = item.approverName ?? 'N/A';
            const base = { id: item.id, projectId: item.projectId ?? undefined, startDate: item.startDate ?? undefined, endDate: item.endDate ?? undefined, delegatedToMe: item.delegatedToMe };
            if (item.source === 'waterfall') {
                list.push({ ...base, originalType: 'waterfall', title: item.title, projectName: item.projectName ?? '', approverName, status: item.isPending ? 'Pending Approval' : 'Unsubmitted', priority: 'Medium', rawItem: toEnrichedActivity(item) });
            }
            else if (item.source === 'agile') {
                const row = toEnrichedTask(item);
                list.push({ ...base, originalType: 'agile', title: item.title, projectName: item.projectName ?? '', approverName, status: item.isPending ? 'Pending Approval' : row.status, priority: row.priority || 'Medium', rawItem: row });
            }
            else if (item.source === 'action') {
                const row = toRowAction(item, currentUser.id);
                const projName = item.projectId ? (item.projectName || (language === 'fa' ? 'سایر' : 'Other')) : (language === 'fa' ? 'عمومی / اقدامات' : 'General / Actions');
                list.push({ ...base, originalType: 'action', title: item.title, projectName: projName, approverName, status: item.isPending ? 'Pending Approval' : row.status, priority: 'Medium', rawItem: row });
            }
            else {
                const status = uiResponseStatusOf(item.status);
                list.push({
                    ...base,
                    originalType: 'risk_response',
                    title: `${riskPrefix}${item.title} (${language === 'fa' ? 'ریسک: ' : 'Risk: '}${item.description ?? ''})`,
                    projectName: item.projectName ?? '',
                    approverName,
                    status: item.isPending ? 'Pending Approval' : status,
                    priority: item.priority ?? 'Medium',
                    rawItem: { id: item.subjectId, description: item.description, isRiskResponse: true, projectId: item.projectId, riskId: item.riskId ?? item.subjectId, isPending: item.isPending, title: `${riskPrefix}${item.title}`, status }
                });
            }
        });
        return list;
    }, [centre.data, currentUser.id, language]);
    const availableProjects = useMemo(() => {
        const set = new Set<string>();
        allNormalizedTasks.forEach(t => {
            if (t.projectName)
                set.add(t.projectName);
        });
        return Array.from(set);
    }, [allNormalizedTasks]);
    // Filter tasks
    const filteredTasks = useMemo(() => {
        return allNormalizedTasks.filter(item => {
            if (filterText) {
                const search = filterText.toLowerCase();
                const matchTitle = item.title.toLowerCase().includes(search);
                const matchProject = item.projectName.toLowerCase().includes(search);
                if (!matchTitle && !matchProject)
                    return false;
            }
            if (typeFilter !== 'all') {
                if (typeFilter === 'waterfall' && item.originalType !== 'waterfall')
                    return false;
                if (typeFilter === 'agile' && item.originalType !== 'agile')
                    return false;
                if (typeFilter === 'action' && item.originalType !== 'action')
                    return false;
            }
            if (projectFilter !== 'all' && item.projectName !== projectFilter) {
                return false;
            }
            return true;
        });
    }, [allNormalizedTasks, filterText, typeFilter, projectFilter]);
    // Helper to extract key and label based on group level criteria
    const getGroupKeyAndLabel = (item: TaskCenterItem, criterion: string) => {
        switch (criterion) {
            case 'type':
                if (item.originalType === 'waterfall')
                    return { key: 'waterfall', label: language === 'fa' ? 'آبشاری' : 'Waterfall' };
                if (item.originalType === 'agile')
                    return { key: 'agile', label: language === 'fa' ? 'چابک' : 'Agile' };
                return { key: 'action', label: language === 'fa' ? 'اقدام' : 'Action' };
            case 'project':
                return { key: item.projectName || 'other', label: item.projectName || (language === 'fa' ? 'سایر' : 'Other') };
            case 'status':
                return { key: item.status || 'other', label: item.status || 'N/A' };
            case 'priority':
                return { key: item.priority || 'medium', label: item.priority || 'Medium' };
            default:
                return { key: 'all', label: language === 'fa' ? 'همه موارد' : 'All Items' };
        }
    };
    // 2-Level Grouped Data computation
    const groupedData = useMemo(() => {
        if (groupByLevel1 === 'none') {
            return [{
                    key: 'all',
                    label: language === 'fa' ? 'همه وظایف' : 'All Tasks',
                    totalCount: filteredTasks.length,
                    subgroups: [{
                            key: 'all',
                            label: '',
                            count: filteredTasks.length,
                            items: filteredTasks
                        }]
                }];
        }
        const l1Map = new Map<string, {
            label: string;
            items: TaskCenterItem[];
        }>();
        filteredTasks.forEach(item => {
            const { key: l1Key, label: l1Label } = getGroupKeyAndLabel(item, groupByLevel1);
            if (!l1Map.has(l1Key)) {
                l1Map.set(l1Key, { label: l1Label, items: [] });
            }
            l1Map.get(l1Key)!.items.push(item);
        });
        const result: {
            key: string;
            label: string;
            totalCount: number;
            subgroups: {
                key: string;
                label: string;
                count: number;
                items: TaskCenterItem[];
            }[];
        }[] = [];
        l1Map.forEach(({ label: l1Label, items: l1Items }, l1Key) => {
            if (groupByLevel2 === 'none' || groupByLevel2 === groupByLevel1) {
                result.push({
                    key: l1Key,
                    label: l1Label,
                    totalCount: l1Items.length,
                    subgroups: [{
                            key: 'all',
                            label: '',
                            count: l1Items.length,
                            items: l1Items
                        }]
                });
            }
            else {
                const l2Map = new Map<string, {
                    label: string;
                    items: TaskCenterItem[];
                }>();
                l1Items.forEach(item => {
                    const { key: l2Key, label: l2Label } = getGroupKeyAndLabel(item, groupByLevel2);
                    if (!l2Map.has(l2Key)) {
                        l2Map.set(l2Key, { label: l2Label, items: [] });
                    }
                    l2Map.get(l2Key)!.items.push(item);
                });
                const subgroups: {
                    key: string;
                    label: string;
                    count: number;
                    items: TaskCenterItem[];
                }[] = [];
                l2Map.forEach(({ label: l2Label, items: l2Items }, l2Key) => {
                    subgroups.push({
                        key: l2Key,
                        label: l2Label,
                        count: l2Items.length,
                        items: l2Items
                    });
                });
                result.push({
                    key: l1Key,
                    label: l1Label,
                    totalCount: l1Items.length,
                    subgroups
                });
            }
        });
        return result;
    }, [filteredTasks, groupByLevel1, groupByLevel2, language]);
    // Group open/close management
    const toggleGroup = (groupKey: string) => {
        setOpenGroups(prev => ({
            ...prev,
            [groupKey]: prev[groupKey] === undefined ? false : !prev[groupKey]
        }));
    };
    const isGroupOpen = (groupKey: string) => {
        return openGroups[groupKey] !== false; // Open by default
    };
    const handleExpandAll = () => {
        const nextState: Record<string, boolean> = {};
        groupedData.forEach(l1 => {
            const l1Key = `l1-${l1.key}`;
            nextState[l1Key] = true;
            l1.subgroups.forEach(sg => {
                const l2Key = `${l1Key}-l2-${sg.key}`;
                nextState[l2Key] = true;
            });
        });
        setOpenGroups(nextState);
    };
    const handleCollapseAll = () => {
        const nextState: Record<string, boolean> = {};
        groupedData.forEach(l1 => {
            const l1Key = `l1-${l1.key}`;
            nextState[l1Key] = false;
            l1.subgroups.forEach(sg => {
                const l2Key = `${l1Key}-l2-${sg.key}`;
                nextState[l2Key] = false;
            });
        });
        setOpenGroups(nextState);
    };
    useEffect(() => {
        const initialProgress: Record<string, number> = {};
        (centre.data?.items ?? []).filter(item => item.source === 'waterfall').forEach(item => {
            initialProgress[item.subjectId] = item.progress ?? 0;
        });
        setProgressValues(initialProgress);
    }, [centre.data]);
    const handleProgressChange = (activityId: string, value: string) => {
        const numericValue = parseInt(value, 10);
        if (!isNaN(numericValue) && numericValue >= 0 && numericValue <= 100) {
            setProgressValues(prev => ({ ...prev, [activityId]: numericValue }));
        }
        else if (value === '') {
            setProgressValues(prev => ({ ...prev, [activityId]: 0 }));
        }
    };
    // ---- changing one task: ONE write, then the list is read again once (and the menu's number comes with it). Nothing else is reloaded.
    const afterChange = async (outcome: {
        ok: boolean;
        error?: { message?: string };
    }, message: string) => {
        if (outcome.ok)
            await loadCentre(true);
        void appAlert(outcome.ok ? message : (persianText(outcome.error?.message) || t('error')));
    };
    const handleSubmitClick = (task: EnrichedTask) => {
        if (task.submissionStatus === 'Pending Approval') {
            void appAlert(t('updateAlreadyPending'));
            return;
        }
        setSubmissionModalTask(task);
    };
    const handleSaveSubmission = async (submissionComment: string, documentName?: string) => {
        if (!submissionModalTask)
            return;
        const task = submissionModalTask;
        const value = Number(progressValues[task.id]);
        if (!Number.isFinite(value) || value < 0 || value > 100) {
            void appAlert(language === 'fa' ? 'درصد پیشرفت باید عددی بین ۰ تا ۱۰۰ باشد.' : 'Progress must be a number between 0 and 100.');
            return;
        }
        setSubmissionModalTask(null);
        const sent = await waterfall.submitReport(tenantId, task.projectId, task.id, value, submissionComment || null, documentName ?? null);
        await afterChange(sent, t('progressUpdated'));
    };
    const handleAgileStatusChangeClick = (task: EnrichedKanbanTask) => {
        if (task.submissionStatus === 'Pending Approval') {
            void appAlert(t('updateAlreadyPending'));
            return;
        }
        setStatusUpdateModalTask(task);
    };
    const handleSaveAgileStatus = async (taskId: string, newStatus: KanbanStatus, comment: string) => {
        if (!statusUpdateModalTask)
            return;
        const task = statusUpdateModalTask;
        setStatusUpdateModalTask(null);
        const sent = await agile.requestStatus(tenantId, task.projectId, taskId, backendTaskStatusOf(newStatus), comment || null);
        await afterChange(sent, t('progressUpdated'));
    };
    const handleSaveActionStatus = async (actionId: string, newStatus: WorkStatus, _currentStatus: WorkStatus, comment: string) => {
        const target = actionStatusUpdateModal as any;
        setActionStatusUpdateModal(null);
        if (target?.isRiskResponse) {
            const sent = await riskResponses.submit(tenantId, target.riskId, backendResponseStatusOf(newStatus), comment || null);
            await afterChange(sent, language === 'fa' ? 'وضعیت اقدام با موفقیت ارسال شد.' : 'Response action status submitted successfully.');
            return;
        }
        const sent = await actionsApi.requestStatus(tenantId, actionId, backendActionStatusOf(newStatus), comment || null);
        const appliedAtOnce = sent.ok && sent.value?.approvalStatus === 2;
        await afterChange(sent, appliedAtOnce
            ? (language === 'fa'
                ? 'برای این اقدام مرحله تاییدی تعریف نشده است؛ وضعیت جدید بدون تایید اعمال شد. در تنظیمات گردش کار پروژه، زنجیره «اقدامات» را تعریف کنید.'
                : 'No approval chain applies to this action, so the new status was applied without approval. Define the "Actions" chain in the project workflow settings.')
            : t('progressUpdated'));
    };
    // ---- details, only when the person asks for them (never while the rows are drawn)
    const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0));
    const [detail, setDetail] = useState<{
        kind: 'activity' | 'agile' | 'action' | 'risk';
        id: string;
        projectId?: string;
        ready: boolean;
        riskTitle?: string;
    } | null>(null);
    const openHistory = async (item: TaskCenterItem) => {
        directory.ensureAll();
        const projectId = item.rawItem.projectId as string | undefined;
        const kind = item.originalType === 'waterfall' ? 'activity' : item.originalType === 'agile' ? 'agile' : item.originalType === 'risk_response' ? 'risk' : 'action';
        const id = kind === 'risk' ? item.rawItem.riskId : item.rawItem.id;
        setDetail({ kind, id, projectId, ready: false, riskTitle: item.title });
        if (kind === 'action') {
            actionsState.ensureLoaded();
            return;
        }
        if (projectId) {
            await registers.ensureProject(projectId);
            await registers.ensureProjectSection(projectId, kind === 'risk' ? 'risks' : 'planning');
        }
        await tick();
        setDetail(current => (current && current.id === id ? { ...current, ready: true } : current));
    };
    useEffect(() => {
        if (detail?.kind === 'action' && !detail.ready && actionsState.loaded)
            setDetail({ ...detail, ready: true });
    }, [detail, actionsState.loaded]);
    // What a hand-over changes is read where it lives, when it is made: the item's own project (or the actions), nothing else.
    const prepareToHandOver = async (type: 'waterfall' | 'agile' | 'action', projectId?: string) => {
        if (type === 'action') {
            actionsState.ensureLoaded();
            for (let waited = 0; waited < 300 && !actionsLoadedRef.current; waited++)
                await new Promise<void>(resolve => setTimeout(resolve, 50));
        }
        else if (projectId) {
            await registers.ensureProject(projectId);
            await registers.ensureProjectSection(projectId, 'planning');
        }
        await tick();
        await tick();
    };
    const actionsLoadedRef = useRef(false);
    actionsLoadedRef.current = actionsState.loaded;
    const handOver = async (type: 'waterfall' | 'agile' | 'action', itemId: string | number, projectId: string | undefined, delegateeId: string) => {
        await prepareToHandOver(type, projectId);
        await onDelegateTask(type, itemId, projectId, delegateeId);
        await loadCentre(true);
    };
    const openMyDelegations = () => {
        directory.ensureAll();
        setIsMyDelegationsModalOpen(true);
        void governance.loadDelegations();
    };
    // The names in the hand-over list come from the projects / actions they are about, read when the list is open and only if it names any.
    useEffect(() => {
        if (!isMyDelegationsModalOpen)
            return;
        if (delegations.some(d => d.projectId))
            registers.ensureSummaries();
        if (delegations.some(d => d.type === 'action'))
            actionsState.ensureLoaded();
    }, [isMyDelegationsModalOpen, delegations]);
    const endHandOver = async (delegationId: string) => {
        const delegation = delegations.find(d => d.id === delegationId);
        if (delegation)
            await prepareToHandOver(delegation.type, delegation.projectId);
        await onDeactivateDelegation(delegationId);
        await loadCentre(true);
    };
    const statusTranslations: Record<ProgressUpdateStatus | 'Unsubmitted', TranslationKey> = {
        'Unsubmitted': 'unsubmitted',
        'Pending Approval': 'pendingApproval',
        'Approved': 'approved',
        'Rejected': 'rejected'
    };
    const statusClasses: Record<ProgressUpdateStatus | 'Unsubmitted', string> = {
        'Unsubmitted': 'status-unsubmitted',
        'Pending Approval': 'status-pending',
        'Approved': 'status-approved',
        'Rejected': 'status-rejected'
    };
    const kanbanStatusTranslations: Record<KanbanStatus, TranslationKey> = {
        'To-Do': 'toDo', 'Doing': 'doing', 'Done': 'done'
    };
    const workStatusTranslations: Record<WorkStatus, TranslationKey> = {
        'Planning': 'planning',
        'In Progress': 'inProgress',
        'On Hold': 'onHold',
        'Completed': 'completed'
    };
    const taskPriorityTranslations: Record<TaskPriority, TranslationKey> = {
        'Low': 'low', 'Medium': 'medium', 'High': 'high'
    };
    // ---- how the page looks (only the presentation: every handler, rule and request below is the one the page already had) ----
    const fa = language === 'fa';
    const numText = (v: number) => (fa ? toPersianDigits(Math.round(v * 100) / 100) : String(Math.round(v * 100) / 100));
    const typeLabelOf = (item: TaskCenterItem) => item.originalType === 'waterfall' ? (fa ? 'آبشاری' : 'Waterfall')
        : item.originalType === 'agile' ? (fa ? 'چابک' : 'Agile')
            : item.originalType === 'risk_response' ? (fa ? 'پاسخ ریسک' : 'Risk Response') : (fa ? 'اقدام' : 'Action');
    /** One state badge per row. An activity shows its workflow state (draft / sent to the person / waiting / approved / refused); the last APPROVED figure is a fact, shown below. */
    const renderStateBadge = (item: TaskCenterItem) => {
        const raw = item.rawItem;
        const badge = (tone: 'gray' | 'blue' | 'amber' | 'green' | 'red', icon: string, text: string) => (
            <span className={`tc-badge tc-${tone}`}><span className="material-symbols-outlined" aria-hidden="true">{icon}</span>{text}</span>);
        if (item.originalType === 'waterfall') {
            if (raw.activityStatus)
                return <ActivityStatusBadge status={raw.activityStatus} testId="task-activity-status" />;
            const sub = raw.submissionStatus as ProgressUpdateStatus | 'Unsubmitted';
            return sub === 'Pending Approval' ? badge('amber', 'hourglass_top', t('pendingApproval'))
                : sub === 'Approved' ? badge('green', 'check_circle', t('approved'))
                    : sub === 'Rejected' ? badge('red', 'cancel', t('rejected')) : badge('gray', 'edit_note', t('unsubmitted'));
        }
        if (item.originalType === 'agile') {
            const sub = raw.submissionStatus as ProgressUpdateStatus | 'Unsubmitted';
            return sub === 'Unsubmitted' ? badge('gray', 'radio_button_unchecked', t(kanbanStatusTranslations[raw.status as KanbanStatus] || 'toDo'))
                : sub === 'Pending Approval' ? badge('amber', 'hourglass_top', t('pendingApproval'))
                    : sub === 'Approved' ? badge('green', 'check_circle', t('approved')) : badge('red', 'cancel', t('rejected'));
        }
        if (item.originalType === 'risk_response') {
            return raw.isPending ? badge('amber', 'hourglass_top', fa ? 'در انتظار صحه گذاری' : 'Pending Verification')
                : raw.status === 'Completed' ? badge('green', 'check_circle', t(workStatusTranslations['Completed']))
                    : badge('gray', 'radio_button_unchecked', t(workStatusTranslations[raw.status as WorkStatus] || 'planning'));
        }
        return raw.isPending ? badge('amber', 'hourglass_top', t('pendingApproval'))
            : raw.status === 'Completed' ? badge('green', 'check_circle', t(workStatusTranslations['Completed']))
                : raw.status === 'In Progress' ? badge('blue', 'play_circle', t(workStatusTranslations['In Progress']))
                    : badge('gray', 'radio_button_unchecked', t(workStatusTranslations[raw.status as WorkStatus] || 'planning'));
    };
    const reportOf = (task: any) => {
        const report = task.report as BackendTaskCenterReport | null;
        if (!report)
            return { report: null, update: null as ProgressUpdate | null };
        const update = {
            id: report.id, activityId: task.id, projectId: task.projectId, submittedBy: '', submittedProgress: report.submittedProgress,
            officialProgressAtSubmission: undefined, submissionComment: report.comment ?? undefined, submissionDate: report.submittedAtUtc,
            status: report.status === 'PendingApproval' ? 'Pending Approval' : report.status === 'Rejected' ? 'Rejected' : 'Approved',
            reviewComment: report.rejectionReason ?? undefined, hasWorkflow: true
        } as ProgressUpdate;
        return { report, update };
    };
    /** The second line of an activity: weight, planned progress, the last approved progress, what is waiting, the comment and - if refused - the reason. */
    const renderFacts = (task: any) => {
        const { report } = reportOf(task);
        const fact = (icon: string, label: string, value: React.ReactNode, tone = '') => (
            <span className={`tc-fact ${tone}`}><span className="material-symbols-outlined" aria-hidden="true">{icon}</span><span className="tc-fact-label">{label}:</span><strong>{value}</strong></span>);
        return (<div className="tc-facts-list">
            {fact('scale', fa ? 'وزن' : 'Weight', numText(task.weight ?? 0))}
            {fact('event_note', fa ? 'پیشرفت برنامه‌ای' : 'Planned', `${numText(task.plannedProgress ?? 0)}٪`)}
            {fact('verified', fa ? 'آخرین پیشرفت تأییدشده' : 'Last approved', `${numText(task.actualProgress ?? 0)}٪`)}
            {report && report.status === 'PendingApproval' ? fact('hourglass_top', fa ? 'پیشرفت ارسال‌شده (در انتظار تأیید)' : 'Submitted (pending)', `${numText(report.submittedProgress)}٪`, 'tc-fact-amber') : null}
            {report?.comment ? fact('chat_bubble', fa ? 'توضیحات' : 'Comment', report.comment, 'tc-fact-wide') : null}
            {report?.status === 'Rejected' && report.rejectionReason ? fact('error', fa ? 'دلیل رد' : 'Rejection reason', report.rejectionReason, 'tc-fact-red tc-fact-wide') : null}
        </div>);
    };
    const renderProgressCell = (item: TaskCenterItem) => {
        if (item.originalType !== 'waterfall')
            return <span className="tc-muted">—</span>;
        const id = item.rawItem.id;
        const locked = item.rawItem.submissionStatus === 'Pending Approval';
        return (<label className={`tc-progress${locked ? ' is-disabled' : ''}`}>
            <input type="number" min="0" max="100" inputMode="numeric" value={progressValues[id] || 0} disabled={locked}
                aria-label={fa ? `درصد پیشرفت واقعی ${item.title}` : `Actual progress of ${item.title}`}
                onChange={e => handleProgressChange(id, e.target.value)} />
            <span aria-hidden="true">%</span>
        </label>);
    };
    const renderActions = (item: TaskCenterItem) => {
        const raw = item.rawItem;
        const { update } = item.originalType === 'waterfall' ? reportOf(raw) : { update: null };
        const primary = (label: string, icon: string, onClick: () => void, disabled: boolean) => (
            <button type="button" className="tc-btn tc-primary" onClick={onClick} disabled={disabled}><span className="material-symbols-outlined" aria-hidden="true">{icon}</span>{label}</button>);
        return (<div className="tc-actions">
            <button type="button" className="tc-icon-btn" title={t('history')} aria-label={t('history')} onClick={() => void openHistory(item)}>
                <span className="material-symbols-outlined" aria-hidden="true">history</span></button>
            {item.originalType !== 'risk_response' && (<button type="button" className="tc-icon-btn" title={t('delegate')} aria-label={t('delegate')} disabled={item.delegatedToMe}
                onClick={() => { directory.ensureAll(); setDelegationModalTask({ type: item.originalType as any, item: raw }); }}>
                <span className="material-symbols-outlined" aria-hidden="true">assignment_ind</span></button>)}
            {update ? <ProgressReportStatusButton report={update} projectId={raw.projectId} projectName={raw.projectName} activityName={raw.name} responsibleName={currentUser?.username} buttonClassName="tc-icon-btn" /> : null}
            {item.originalType === 'waterfall' ? primary(t('submitForApproval'), 'send', () => handleSubmitClick(raw), raw.submissionStatus === 'Pending Approval')
                : item.originalType === 'agile' ? primary(t('changeStatusAction'), 'sync_alt', () => handleAgileStatusChangeClick(raw), raw.submissionStatus === 'Pending Approval' || raw.status === 'Done')
                    : item.originalType === 'risk_response' ? primary(fa ? 'ثبت وضعیت و ارسال به صحه‌گذاری' : 'Update & Submit for Verification', 'sync_alt', () => setActionStatusUpdateModal({
                        id: raw.id, title: item.title, status: raw.status || 'Planning', responsibleUserId: currentUser.id, projectId: item.projectId, isRiskResponse: true, riskId: raw.riskId
                    } as any), raw.isPending || raw.status === 'Completed')
                        : primary(t('changeStatusAction'), 'sync_alt', () => setActionStatusUpdateModal(raw), raw.isPending || raw.status === 'Completed')}
        </div>);
    };
    const renderSubgroupTable = (items: TaskCenterItem[]) => (
        <div className="tc-scroll">
            <table className="tc-table">
                <thead><tr>
                    <th className="tc-c-title">{t('activityDescription')}</th>
                    <th className="tc-c-type">{fa ? 'نوع / بخش' : 'Type / Tab'}</th>
                    <th className="tc-c-project">{fa ? 'پروژه' : 'Project'}</th>
                    <th className="tc-c-date">{t('startDate')}</th>
                    <th className="tc-c-date">{t('endDate')}</th>
                    <th className="tc-c-approver">{t('approver')}</th>
                    <th className="tc-c-status">{t('status')}</th>
                    <th className="tc-c-progress">{fa ? 'پیشرفت واقعی' : 'Actual progress'}</th>
                    <th className="tc-c-actions">{t('actions')}</th>
                </tr></thead>
                {items.map(item => (
                    <tbody key={item.id} className="tc-item">
                        <tr className={`tc-row${item.originalType === 'waterfall' ? ' has-facts' : ''}`}>
                            <td className="tc-c-title"><div className="tc-title" title={item.title}>{item.title}</div></td>
                            <td><span className={`tc-type${item.originalType === 'risk_response' ? ' tc-type-warn' : ''}`}>{typeLabelOf(item)}</span></td>
                            <td><div className="tc-clip" title={item.projectName}>{item.projectName}</div></td>
                            <td><span className="tc-date">{item.startDate ? formatDate(item.startDate, language) : '-'}</span></td>
                            <td><span className="tc-date">{item.endDate ? formatDate(item.endDate, language) : '-'}</span></td>
                            <td><div className="tc-clip" title={item.approverName}>{item.approverName}</div></td>
                            <td>{renderStateBadge(item)}</td>
                            <td>{renderProgressCell(item)}</td>
                            <td className="tc-c-actions">{renderActions(item)}</td>
                        </tr>
                        {item.originalType === 'waterfall' && (
                            <tr className="tc-facts" aria-label={fa ? `اطلاعات تکمیلی ${item.title}` : `Details of ${item.title}`}>
                                <td colSpan={9}>{renderFacts(item.rawItem)}</td>
                            </tr>)}
                    </tbody>))}
            </table>
        </div>);
    const toggleKey = (e: React.KeyboardEvent, key: string) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggleGroup(key);
        }
    };
    const renderTaskList = () => {
        if (!centre.data && !centre.failed)
            return <div className="tc-state" role="status"><span className="material-symbols-outlined tc-spin" aria-hidden="true">progress_activity</span>{fa ? 'در حال دریافت وظایف…' : 'Loading tasks…'}</div>;
        if (centre.failed)
            return (<div className="tc-state tc-state-error" role="alert"><span className="material-symbols-outlined" aria-hidden="true">error</span>
                {fa ? 'دریافت کارتابل وظایف انجام نشد.' : 'The task centre could not be loaded.'}
                <button type="button" className="tc-btn" onClick={() => void loadCentre(true)}>{fa ? 'تلاش مجدد' : 'Retry'}</button></div>);
        if (filteredTasks.length === 0)
            return <div className="tc-state"><span className="material-symbols-outlined" aria-hidden="true">inbox</span>{t('noTasksAssigned')}</div>;
        return (<div className="task-center-container tc-groups">
            {groupedData.map(l1Group => {
                const l1Key = `l1-${l1Group.key}`;
                const isL1Open = isGroupOpen(l1Key);
                return (<section key={l1Key} className="tc-group">
                    <div className="tc-group-header" role="button" tabIndex={0} aria-expanded={isL1Open} onClick={() => toggleGroup(l1Key)} onKeyDown={e => toggleKey(e, l1Key)}>
                        <span className="tc-group-title"><span className="material-symbols-outlined" aria-hidden="true">{isL1Open ? 'expand_less' : 'expand_more'}</span><span className="tc-group-name">{l1Group.label}</span></span>
                        <span className="tc-count">{fa ? `${toPersianDigits(l1Group.totalCount)} مورد` : `${l1Group.totalCount} items`}</span>
                    </div>
                    {isL1Open && (<div className="tc-group-body">
                        {l1Group.subgroups.map(subgroup => {
                            const l2Key = `${l1Key}-l2-${subgroup.key}`;
                            const isL2Open = isGroupOpen(l2Key);
                            return (<div key={l2Key} className="tc-subgroup">
                                {groupByLevel2 !== 'none' && (<div className={`tc-subgroup-header${isL2Open ? ' open' : ''}`} role="button" tabIndex={0} aria-expanded={isL2Open} onClick={() => toggleGroup(l2Key)} onKeyDown={e => toggleKey(e, l2Key)}>
                                    <span className="tc-group-title"><span className="material-symbols-outlined" aria-hidden="true">{isL2Open ? 'expand_less' : 'expand_more'}</span><h4>{subgroup.label}</h4></span>
                                    <span className="tc-subcount">{fa ? `${toPersianDigits(subgroup.count)} مورد` : `${subgroup.count} items`}</span>
                                </div>)}
                                {(groupByLevel2 === 'none' || isL2Open) && renderSubgroupTable(subgroup.items)}
                            </div>);
                        })}
                    </div>)}
                </section>);
            })}
        </div>);
    };
    const renderHeader = () => (
        <header className="tc-header">
            <div className="tc-title-block">
                <span className="material-symbols-outlined tc-title-icon" aria-hidden="true">task_alt</span>
                <div>
                    <h2>{t('myTasks')}</h2>
                    <p>{fa ? 'مشاهده، مدیریت و ارسال فعالیت‌های تحت مسئولیت من' : 'View, manage and submit the activities I am responsible for'}</p>
                </div>
            </div>
            <div className="tc-toolbar" role="toolbar" aria-label={fa ? 'ابزارهای کارتابل' : 'Task centre tools'}>
                <span className="tc-total" title={fa ? 'تعداد موارد' : 'Items'}>{fa ? `${toPersianDigits(filteredTasks.length)} مورد` : `${filteredTasks.length} items`}</span>
                <button type="button" className={`tc-icon-btn${isFilterOpen ? ' active' : ''}`} title={fa ? 'فیلترها' : 'Filters'} aria-label={fa ? 'فیلترها' : 'Filters'} aria-expanded={isFilterOpen} onClick={() => setIsFilterOpen(!isFilterOpen)}>
                    <span className="material-symbols-outlined" aria-hidden="true">filter_alt</span></button>
                <button type="button" className={`tc-icon-btn${isGroupingOpen ? ' active' : ''}`} title={fa ? 'گروه‌بندی' : 'Grouping'} aria-label={fa ? 'گروه‌بندی' : 'Grouping'} aria-expanded={isGroupingOpen} onClick={() => setIsGroupingOpen(!isGroupingOpen)}>
                    <span className="material-symbols-outlined" aria-hidden="true">schema</span></button>
                <button type="button" className="tc-icon-btn" title={t('expandAll')} aria-label={t('expandAll')} onClick={handleExpandAll}>
                    <span className="material-symbols-outlined" aria-hidden="true">unfold_more</span></button>
                <button type="button" className="tc-icon-btn" title={t('collapseAll')} aria-label={t('collapseAll')} onClick={handleCollapseAll}>
                    <span className="material-symbols-outlined" aria-hidden="true">unfold_less</span></button>
                <button type="button" className="tc-btn" onClick={openMyDelegations}>
                    <span className="material-symbols-outlined" aria-hidden="true">assignment_ind</span>{t('myDelegations')}</button>
            </div>
        </header>);
    // The risk's own record (read when its history is asked for) gives what the verification history window prints.
    const riskHistoryModalInfo = useMemo(() => {
        if (detail?.kind !== 'risk' || !detail.ready)
            return null;
        const risk = projects.find(p => p.id === detail.projectId)?.risks?.find(r => r.id === detail.id) as any;
        return {
            title: detail.riskTitle ?? '',
            typeLabel: language === 'fa' ? 'صحه گذاری اقدام پاسخ ریسک' : 'Risk Response Verification',
            history: risk?.verificationHistory || risk?.approvalHistory,
            submittedBy: risk?.submittedBy,
            isApproved: risk?.verificationStatus === 'Approved',
            isRejected: risk?.verificationStatus === 'Rejected'
        };
    }, [detail, projects, language]);
    return (React.createElement("div", { className: "content-container tc-page" }, submissionModalTask && (React.createElement(TaskSubmissionModal, {
        task: submissionModalTask,
        progress: progressValues[submissionModalTask.id] || 0,
        onSave: handleSaveSubmission,
        onClose: () => setSubmissionModalTask(null)
    })), detail?.kind === 'activity' && detail.ready && (React.createElement(ActivityHistoryModal, {
        activityId: detail.id,
        projectId: detail.projectId ?? '',
        users: users,
        progressUpdates: progressUpdates,
        onClose: () => setDetail(null)
    })), statusUpdateModalTask && (React.createElement(KanbanStatusUpdateModal, {
        isOpen: !!statusUpdateModalTask,
        onClose: () => setStatusUpdateModalTask(null),
        task: statusUpdateModalTask,
        onSubmit: handleSaveAgileStatus,
    })), detail?.kind === 'agile' && detail.ready && (React.createElement(KanbanHistoryModal, {
        taskId: detail.id,
        projectId: detail.projectId ?? '',
        users: users,
        progressUpdates: progressUpdates,
        projects: projects,
        onClose: () => setDetail(null)
    })), actionStatusUpdateModal && (React.createElement(ActionStatusUpdateModal, {
        isOpen: !!actionStatusUpdateModal,
        onClose: () => setActionStatusUpdateModal(null),
        action: actionStatusUpdateModal,
        onSubmit: handleSaveActionStatus,
    })), detail?.kind === 'action' && detail.ready && (React.createElement(ActionHistoryModal, {
        actionId: detail.id as any,
        users,
        progressUpdates,
        actions,
        onClose: () => setDetail(null)
    })), riskHistoryModalInfo && (React.createElement(TabItemHistoryModal, {
        isOpen: !!riskHistoryModalInfo,
        onClose: () => setDetail(null),
        item: riskHistoryModalInfo,
        users: users
    })), delegationModalTask && (React.createElement(DelegationModal, {
        isOpen: !!delegationModalTask,
        onClose: () => setDelegationModalTask(null),
        taskName: delegationModalTask.type === 'action'
            ? (delegationModalTask.item as ActionItem).title
            : delegationModalTask.type === 'waterfall'
                ? (delegationModalTask.item as EnrichedTask).name
                : (delegationModalTask.item as EnrichedKanbanTask).description,
        users: users,
        currentUserId: currentUser.id,
        onSave: (delegateeId: string) => {
            const { type, item } = delegationModalTask;
            setDelegationModalTask(null);
            void handOver(type, item.id, item.projectId, delegateeId);
        }
    })), isMyDelegationsModalOpen && (React.createElement(MyDelegationsModal, {
        isOpen: isMyDelegationsModalOpen,
        onClose: () => setIsMyDelegationsModalOpen(false),
        delegations: delegations.filter(d => d.delegatorId === currentUser.id && d.isActive),
        projects: projects,
        actions: actions,
        users: users,
        onDeactivate: endHandOver
    })),
    renderHeader(),
    // FILTERS PANEL
    isFilterOpen && React.createElement("div", { className: "dashboard-filters portfolio-filters", style: { padding: '1rem', backgroundColor: 'var(--secondary-color)', marginBottom: '1rem', borderRadius: '8px', display: 'flex', flexWrap: 'wrap', gap: '1rem' } }, React.createElement("div", { className: "form-group" }, React.createElement("label", { htmlFor: "taskSearchFilter" }, language === 'fa' ? 'جستجوی عنوان / شرح' : 'Search Title / Description'), React.createElement("input", {
        type: "text",
        id: "taskSearchFilter",
        placeholder: t('filterPlaceholder'),
        value: filterText,
        onChange: e => setFilterText(e.target.value)
    })), React.createElement("div", { className: "form-group" }, React.createElement("label", { htmlFor: "taskTypeFilter" }, language === 'fa' ? 'نوع وظیفه' : 'Task Type'), React.createElement("select", {
        id: "taskTypeFilter",
        value: typeFilter,
        onChange: e => setTypeFilter(e.target.value)
    }, React.createElement("option", { value: "all" }, language === 'fa' ? 'همه انواع (آبشاری، چابک، اقدام)' : 'All Types'), React.createElement("option", { value: "waterfall" }, language === 'fa' ? 'آبشاری' : 'Waterfall'), React.createElement("option", { value: "agile" }, language === 'fa' ? 'چابک' : 'Agile'), React.createElement("option", { value: "action" }, language === 'fa' ? 'اقدام' : 'Action'))), React.createElement("div", { className: "form-group" }, React.createElement("label", { htmlFor: "taskProjectFilter" }, language === 'fa' ? 'پروژه' : 'Project'), React.createElement("select", {
        id: "taskProjectFilter",
        value: projectFilter,
        onChange: e => setProjectFilter(e.target.value)
    }, React.createElement("option", { value: "all" }, language === 'fa' ? 'همه پروژه‌ها' : 'All Projects'), availableProjects.map(pName => (React.createElement("option", { key: pName, value: pName }, pName)))))),
    // GROUPING PANEL
    isGroupingOpen && React.createElement("div", { className: "dashboard-filters portfolio-grouping-controls", style: { padding: '1rem', backgroundColor: 'var(--secondary-color)', marginBottom: '1rem', borderRadius: '8px', display: 'flex', flexWrap: 'wrap', gap: '1rem', border: '1px solid var(--border-color)' } }, React.createElement("div", { className: "form-group" }, React.createElement("label", { htmlFor: "taskGroupByLevel1" }, language === 'fa' ? 'گروه‌بندی سطح ۱' : 'Grouping Level 1'), React.createElement("select", {
        id: "taskGroupByLevel1",
        value: groupByLevel1,
        onChange: e => setGroupByLevel1(e.target.value)
    }, React.createElement("option", { value: "type" }, language === 'fa' ? 'نوع (آبشاری، چابک، اقدام)' : 'Type (Waterfall, Agile, Action)'), React.createElement("option", { value: "project" }, language === 'fa' ? 'نام پروژه' : 'Project Name'), React.createElement("option", { value: "status" }, language === 'fa' ? 'وضعیت' : 'Status'), React.createElement("option", { value: "priority" }, language === 'fa' ? 'اولویت' : 'Priority'), React.createElement("option", { value: "none" }, language === 'fa' ? 'بدون گروه‌بندی' : 'No Grouping'))), React.createElement("div", { className: "form-group" }, React.createElement("label", { htmlFor: "taskGroupByLevel2" }, language === 'fa' ? 'گروه‌بندی سطح ۲' : 'Grouping Level 2'), React.createElement("select", {
        id: "taskGroupByLevel2",
        value: groupByLevel2,
        onChange: e => setGroupByLevel2(e.target.value)
    }, React.createElement("option", { value: "project" }, language === 'fa' ? 'نام پروژه' : 'Project Name'), React.createElement("option", { value: "type" }, language === 'fa' ? 'نوع (آبشاری، چابک، اقدام)' : 'Type (Waterfall, Agile, Action)'), React.createElement("option", { value: "status" }, language === 'fa' ? 'وضعیت' : 'Status'), React.createElement("option", { value: "priority" }, language === 'fa' ? 'اولویت' : 'Priority'), React.createElement("option", { value: "none" }, language === 'fa' ? 'بدون گروه‌بندی' : 'No Grouping')))), renderTaskList()
    ));
};
// --- ApprovalCenterPage ---
export const ApprovalCenterPage = ({ progressUpdates, projects, actions, users, currentUser, setApprovalCommentModalState, onNavigate, allProcessedActivities, setProjects }: {
    progressUpdates: ProgressUpdate[];
    projects: Project[];
    actions: ActionItem[];
    users: User[];
    currentUser: User;
    setApprovalCommentModalState: (review: any) => void;
    onNavigate: (page: string, context?: any) => void;
    allProcessedActivities: Map<string, ProjectActivity>;
    setProjects: React.Dispatch<React.SetStateAction<Project[]>>;
}): ReactElement => {
    const directory = useDirectory();
    const { t, language } = useContext(LocalizationContext);
    const backIcon = language === 'fa' ? 'arrow_forward' : 'arrow_back';
    // Whose turn it is comes from the backend's workflow (a substitute's included); an administrator also sees every pending item.
    const governance = useGovernance();
    const mine = (subjectId?: string) => !!subjectId && (currentUser.role === 'Admin' || governance.waitingForMe(subjectId));
    const actionsState = useActions();
    const registers = useProjects();
    // The whole list comes from ONE request: every line is complete (project, title, submitter, date, step), so nothing is asked per row.
    // Only the kinds that answer cannot describe yet (it says which) make the page read the projects / actions they live in.
    const [centre, setCentre] = useState<{ data: BackendApprovalCenterItems | null; failed: boolean }>({ data: null, failed: false });
    const centreSequence = useRef(0);
    const loadCentre = async (refresh = false) => {
        const sequence = ++centreSequence.current;
        const result = await approvalCenterItemsApi.list(refresh);
        if (sequence !== centreSequence.current)
            return;
        setCentre(result.ok ? { data: result.value, failed: false } : { data: null, failed: true });
    };
    useEffect(() => {
        void loadCentre();
        return () => { centreSequence.current++; };
    }, [currentUser?.id]);
    usePageDataOperation('page.approval_center', !centre.data && !centre.failed, centre.failed ? (language === 'fa' ? 'دریافت لیست تاییدات انجام نشد.' : 'The approvals could not be loaded.') : null);
    const leftoverProjects = (centre.data?.detailProjectIds ?? []).join(',');
    const leftoverActions = !!centre.data?.needsActions;
    useEffect(() => {
        if (!leftoverProjects && !leftoverActions)
            return;
        governance.ensureLoaded();
        if (leftoverActions)
            actionsState.ensureLoaded();
        leftoverProjects.split(',').filter(Boolean).forEach(id => void registers.ensureProject(id));
    }, [leftoverProjects, leftoverActions]);
    const [historyModalInfo, setHistoryModalInfo] = useState<{
        type: 'activity' | 'project' | 'kanban' | 'action';
        id: number | string;
        projectId?: string;
        project?: Project;
        taskId?: number;
        actionId?: number;
    } | null>(null);
    const [isApprovalHistoryModalOpen, setIsApprovalHistoryModalOpen] = useState(false);
    const [pendingTabItemReview, setPendingTabItemReview] = useState<{
        projectId: string;
        tabId: string;
        itemId: number;
        status: 'Approved' | 'Rejected';
        title: string;
        typeLabel: string;
        /** Set for a line of the approval list: it is decided by its own approval, with nothing else loaded. */
        instanceId?: string;
        /** A refusal of this kind needs a reason (the backend refuses one without). */
        reasonRequired?: boolean;
    } | null>(null);
    const [pendingTabItemHistory, setPendingTabItemHistory] = useState<{
        title: string;
        typeLabel: string;
        history?: any[];
        submittedBy?: number;
        isApproved?: boolean;
        isRejected?: boolean;
    } | null>(null);
    // Grouping & Filtering States for Approval Center
    const [isFilterOpen, setIsFilterOpen] = useState(false);
    const [isGroupingOpen, setIsGroupingOpen] = useState(false);
    const [groupByLevel1, setGroupByLevel1] = useState<string>('project'); // Default Level 1 = Project Name
    const [groupByLevel2, setGroupByLevel2] = useState<string>('tab'); // Default Level 2 = Type (Tab)
    const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
    const [filterText, setFilterText] = useState<string>('');
    const [projectFilter, setProjectFilter] = useState<string>('all');
    const [typeFilter, setTypeFilter] = useState<string>('all');
    const [submitterFilter, setSubmitterFilter] = useState<string>('all');
    const handleViewProject = (project: Project) => {
        const page = `create_${project.type}_details`;
        onNavigate(page, { project: project, type: project.type, from: 'approval_center' });
    };
    const pendingTabItems = useMemo(() => {
        const list: {
            projectId: string;
            projectName: string;
            tabId: 'risks' | 'status' | 'delays' | 'docs' | 'stakeholders' | 'contracts' | 'amendments' | 'invoices';
            tabLabel: string;
            itemId: string;
            /** The workflow subject when it is not the item itself (a risk's response verification is its own approval). */
            subjectId?: string;
            description: string;
            submitterName: string;
        }[] = [];
        projects.forEach(p => {
            // Risks
            (p.risks || []).forEach(r => {
                if (!r.isApproved && !r.isRejected && !(r as any).isDraft) {
                    if (mine(r.id)) {
                        const submitter = users.find(u => u.id === r.submittedBy);
                        list.push({
                            projectId: p.id,
                            projectName: p.name,
                            tabId: 'risks',
                            tabLabel: language === 'fa' ? 'ریسک‌ها' : 'Risks',
                            itemId: r.id,
                            description: r.description,
                            submitterName: submitter?.username || 'N/A'
                        });
                    }
                }
                // Risk verification workflow (صحه گذاری اقدام پاسخ ریسک)
                if (r.isApproved && r.verificationStatus === 'Pending Approval') {
                    if (mine(r.verificationReportId)) {
                        const submitter = users.find(u => u.username === r.assignedTo || u.name === r.assignedTo || String(u.id) === String(r.assignedTo));
                        list.push({
                            projectId: p.id,
                            projectName: p.name,
                            tabId: 'risk_verification' as any,
                            tabLabel: language === 'fa' ? 'صحه گذاری پاسخ ریسک' : 'Risk Response Verification',
                            itemId: r.id,
                            subjectId: r.verificationReportId,
                            description: `${language === 'fa' ? 'صحه گذاری اقدام: ' : 'Verify Action: '}${r.responsePlan} (${language === 'fa' ? 'وضعیت ثبت شده: ' : 'Status: '}${r.submittedResponseStatus || r.responseStatus})`,
                            submitterName: submitter?.username || r.assignedTo || 'N/A'
                        });
                    }
                }
            });
            // Stakeholders
            (p.stakeholders || []).forEach(sh => {
                if (!sh.isApproved && !sh.isRejected && !(sh as any).isDraft) {
                    if (mine(sh.id)) {
                        const submitter = users.find(u => u.id === sh.submittedBy);
                        list.push({
                            projectId: p.id,
                            projectName: p.name,
                            tabId: 'stakeholders',
                            tabLabel: language === 'fa' ? 'ذینفعان' : 'Stakeholders',
                            itemId: sh.id,
                            description: sh.name,
                            submitterName: submitter?.username || 'N/A'
                        });
                    }
                }
            });
            // Status Updates
            (p.statusUpdates || []).forEach(s => {
                if (!s.isApproved && !s.isRejected && !(s as any).isDraft) {
                    if (mine(s.id)) {
                        const submitter = users.find(u => u.id === s.submittedBy);
                        list.push({
                            projectId: p.id,
                            projectName: p.name,
                            tabId: 'status',
                            tabLabel: language === 'fa' ? 'آخرین وضعیت' : 'Status Updates',
                            itemId: s.id,
                            description: s.description,
                            submitterName: submitter?.username || 'N/A'
                        });
                    }
                }
            });
            // Delay Reasons
            (p.delayReasons || []).forEach(d => {
                if (!d.isApproved && !d.isRejected && !(d as any).isDraft) {
                    if (mine(d.id)) {
                        const submitter = users.find(u => u.id === d.submittedBy);
                        list.push({
                            projectId: p.id,
                            projectName: p.name,
                            tabId: 'delays',
                            tabLabel: language === 'fa' ? 'دلایل تاخیر' : 'Delay Reasons',
                            itemId: d.id,
                            description: d.description,
                            submitterName: submitter?.username || 'N/A'
                        });
                    }
                }
            });
            // Documents
            (p.documents || []).forEach(doc => {
                if (!doc.isApproved && !doc.isRejected && !(doc as any).isDraft) {
                    if (mine(doc.id)) {
                        const submitter = users.find(u => u.id === doc.submittedBy);
                        list.push({
                            projectId: p.id,
                            projectName: p.name,
                            tabId: 'docs',
                            tabLabel: language === 'fa' ? 'مستندات' : 'Documents',
                            itemId: doc.id,
                            description: doc.name + (doc.description ? ` (${doc.description})` : ''),
                            submitterName: submitter?.username || 'N/A'
                        });
                    }
                }
            });
            // Contracts, their addenda and invoices: the backend's workflow says which are waiting and for whom.
            const waitingForMe = (item: {
                id: string;
                isPending?: boolean;
            }) => !!item.isPending && mine(item.id);
            const submitterOf = (id?: string) => users.find(u => u.id === id)?.username || 'N/A';
            (p.contracts || []).forEach(c => {
                if (waitingForMe(c)) {
                    list.push({
                        projectId: p.id, projectName: p.name, tabId: 'contracts', tabLabel: language === 'fa' ? 'قراردادها' : 'Contracts',
                        itemId: c.id, description: `${c.contractNumber} - ${c.title}`, submitterName: submitterOf(c.submittedBy)
                    });
                }
                (c.amendments || []).forEach(a => {
                    if (waitingForMe(a)) {
                        list.push({
                            projectId: p.id, projectName: p.name, tabId: 'amendments', tabLabel: language === 'fa' ? 'الحاقیه‌های قرارداد' : 'Contract Addenda',
                            itemId: a.id, description: `${c.title} - ${language === 'fa' ? 'الحاقیه' : 'Addendum'} ${a.amendmentNumber}`, submitterName: submitterOf(c.submittedBy)
                        });
                    }
                });
            });
            (p.invoices || []).forEach(i => {
                if (waitingForMe(i)) {
                    list.push({
                        projectId: p.id, projectName: p.name, tabId: 'invoices', tabLabel: language === 'fa' ? 'صورتحساب‌ها' : 'Invoices',
                        itemId: i.id, description: `${i.invoiceNumber} - ${i.title}`, submitterName: submitterOf(i.submittedBy)
                    });
                }
            });
        });
        return list;
    }, [projects, users, currentUser, language, governance]);
    // The approval of a register item is the backend's workflow: it records the decision, moves to the next step or finishes, and checks
    // that the signed-in user is the one who may decide - the verification of a risk's response report included.
    const registerKindOfTab: Record<string, RegisterKind> = { risks: 'risk', stakeholders: 'stakeholder', status: 'status', delays: 'delay', docs: 'document' };
    /** A risk-response report is decided in the backend's approval workflow, like every other register item. */
    const verifyRisk = async (projectId: string, riskId: string, approve: boolean, comment?: string) => {
        const reportId = projects.find(p => p.id === projectId)?.risks?.find(r => r.id === riskId)?.verificationReportId;
        if (!reportId)
            return;
        const outcome = await registers.decide('riskResponse', projectId, reportId, approve, comment);
        if (!outcome.ok)
            void appAlert(outcome.message || (language === 'fa' ? 'انجام نشد.' : 'The decision could not be recorded.'));
    };
    const decideTabItem = async (projectId: string, tabId: string, itemId: string, approve: boolean, comment?: string) => {
        const kind = registerKindOfTab[tabId];
        if (kind) {
            const outcome = await registers.decide(kind, projectId, itemId, approve, comment);
            if (!outcome.ok)
                void appAlert(outcome.message || (language === 'fa' ? 'انجام نشد.' : 'The decision could not be recorded.'));
            return;
        }
        if (tabId === 'risk_verification') {
            await verifyRisk(projectId, itemId, approve, comment);
            return;
        }
        if (tabId === 'contracts' || tabId === 'amendments' || tabId === 'invoices') {
            const outcome = await registers.decideContractItem(projectId, itemId, approve, comment);
            if (!outcome.ok)
                void appAlert(outcome.message || (language === 'fa' ? 'انجام نشد.' : 'The decision could not be recorded.'));
        }
    };
    // After a decision the inbox is read again, so the decided item leaves the list at once (no second click on it).
    const handleApproveTabItem = (projectId: string, tabId: string, itemId: string, comment?: string) => void decideTabItem(projectId, tabId, itemId, true, comment).finally(() => void governance.refreshInbox());
    const handleRejectTabItem = (projectId: string, tabId: string, itemId: string, comment?: string) => void decideTabItem(projectId, tabId, itemId, false, comment).finally(() => void governance.refreshInbox());
    const pendingActivityApprovals = useMemo(() => {
        return progressUpdates
            .filter(up => up.status === 'Pending Approval' && up.activityId && mine(up.id))
            .map(up => {
            const project = projects.find(p => p.id === up.projectId);
            if (!project) {
                return null;
            }
            const activity = allProcessedActivities.get(up.activityId!);
            const submitter = users.find(u => u.id === up.submittedBy);
            const processedActivity = allProcessedActivities.get(up.activityId!);
            return {
                ...up,
                projectName: project?.name,
                activityName: activity?.name,
                submitterName: submitter?.username,
                startDate: processedActivity?.startDate,
                endDate: processedActivity?.endDate,
                plannedProgress: processedActivity?.plannedProgress || 0
            };
        })
            .filter((up): up is NonNullable<typeof up> => up !== null);
    }, [progressUpdates, projects, users, allProcessedActivities, currentUser]);
    const pendingKanbanApprovals = useMemo(() => {
        return progressUpdates
            .filter(up => up.status === 'Pending Approval' && up.taskId && up.submittedStatus && mine(up.id))
            .map(up => {
            const project = projects.find(p => p.id === up.projectId);
            if (!project) {
                return null;
            }
            const submitter = users.find(u => u.id === up.submittedBy);
            const task = project.kanbanTasks?.find(t => t.id === up.taskId);
            if (!submitter || !task)
                return null;
            return {
                ...up,
                projectName: project.name,
                taskDescription: task.description,
                submitterName: submitter.username,
            };
        })
            .filter((up): up is NonNullable<typeof up> => up !== null);
    }, [progressUpdates, projects, users, currentUser]);
    // Proposed schedule changes waiting for the user: one approval per saved change set (the whole set is decided as one unit). The inbox
    // names the proposal only by id, so each is read to learn its project.
    const pendingProjectApprovals = useMemo(() => {
        return projects
            .filter(p => p.approvalStatus === 'Pending Approval')
            .filter(p => mine(p.id))
            .map(p => {
            // Who sent it is what the approval itself recorded; only an approval that did not record it falls back to the project's people.
            const sentBy = governance.inbox.find(i => i.subjectType === 'Project' && i.subjectId === p.id)?.submittedByUserId;
            const submitter = sentBy
                ? users.find(u => String(u.id) === String(sentBy))
                : users.find(u => u.id === p.projectManagerId || u.id === p.ownerId);
            return {
                ...p,
                submitterName: submitter?.username || 'N/A',
            };
        });
    }, [projects, currentUser, users, governance.inbox]);
    const pendingActionStatusApprovals = useMemo(() => {
        return progressUpdates
            .filter(up => up.status === 'Pending Approval' && up.actionId && mine(up.id))
            .map(up => {
            const action = actions.find(a => a.id === up.actionId);
            if (!action) {
                return null;
            }
            const submitter = users.find(u => u.id === up.submittedBy);
            return { ...up, action, submitterName: submitter?.username };
        })
            .filter((up): up is NonNullable<typeof up> => up !== null);
    }, [progressUpdates, actions, users, currentUser]);
    const pendingCharterApprovals = useMemo(() => {
        return progressUpdates
            .filter(up => up.status === 'Pending Approval' && up.submittedCharter && mine(up.id))
            .map(up => {
            const project = projects.find(p => p.id === up.projectId);
            const submitter = users.find(u => u.id === up.submittedBy);
            return {
                ...up,
                projectName: project?.name || 'N/A',
                submitterName: submitter?.username || 'N/A'
            };
        });
    }, [progressUpdates, projects, users, currentUser]);
    const hasPendingProjects = pendingProjectApprovals.length > 0;
    const hasPendingActivities = pendingActivityApprovals.length > 0;
    const hasPendingKanbanApprovals = pendingKanbanApprovals.length > 0;
    const hasPendingActionStatusApprovals = pendingActionStatusApprovals.length > 0;
    const hasPendingCharterApprovals = pendingCharterApprovals.length > 0;
    const hasPendingTabItems = pendingTabItems.length > 0;
    const isProjectApprover = currentUser.role === 'Admin' || pendingProjectApprovals.length > 0;
    const kanbanStatusTranslations: Record<KanbanStatus, TranslationKey> = { 'To-Do': 'toDo', 'Doing': 'doing', 'Done': 'done' };
    const workStatusTranslations: Record<WorkStatus, TranslationKey> = { 'Planning': 'planning', 'In Progress': 'inProgress', 'On Hold': 'onHold', 'Completed': 'completed' };
    // Unified Approval Item Type
    type ApprovalCenterItem = {
        id: string;
        approvalType: 'project' | 'charter' | 'schedule' | 'waterfall' | 'agile' | 'action' | 'risks' | 'stakeholders' | 'status' | 'delays' | 'docs' | 'contracts' | 'amendments' | 'invoices';
        typeLabel: string;
        projectName: string;
        projectId?: string;
        description: string;
        submitterName: string;
        /** When the approval of this item was submitted (the workflow instance's start - a resubmission starts a new one). */
        submittedAt?: string | null;
        /** The workflow subject whose status the «وضعیت تأیید» button shows; only items that really have a running approval. */
        statusSubject?: { type: string; id: string } | null;
        /** The line as the approval list answered it (when it did): the actions use its own approval. */
        server?: BackendApprovalCenterItem;
        rawItem: any;
    };
    const allApprovalItems = useMemo(() => {
        const list: ApprovalCenterItem[] = [];
        // 0. The lines the approval list described itself.
        const fa = language === 'fa';
        const KIND: Record<string, { type: ApprovalCenterItem['approvalType']; fa: string; en: string }> = {
            Project: { type: 'project', fa: 'پروژه / توجیه‌پذیری', en: 'Project / Feasibility' },
            ProjectSchedule: { type: 'schedule', fa: 'تغییرات زمان‌بندی', en: 'Schedule changes' },
            ProjectCharterChange: { type: 'charter', fa: 'تغییرات منشور پروژه', en: 'Charter changes' },
            ActivityProgress: { type: 'waterfall', fa: 'پیشرفت واقعی فعالیت', en: 'Actual activity progress' },
            Risk: { type: 'risks', fa: 'ریسک‌ها', en: 'Risks' },
            Stakeholder: { type: 'stakeholders', fa: 'ذینفعان', en: 'Stakeholders' },
            ProgressUpdate: { type: 'status', fa: 'آخرین وضعیت', en: 'Status Updates' },
            DelayReason: { type: 'delays', fa: 'دلایل تاخیر', en: 'Delay Reasons' },
            ProjectDocument: { type: 'docs', fa: 'مستندات', en: 'Documents' },
            Contract: { type: 'contracts', fa: 'قراردادها', en: 'Contracts' },
            ContractAddendum: { type: 'amendments', fa: 'الحاقیه‌های قرارداد', en: 'Contract Addenda' },
            ContractInvoice: { type: 'invoices', fa: 'صورتحساب‌ها', en: 'Invoices' }
        };
        (centre.data?.items ?? []).forEach(row => {
            const kind = KIND[row.subjectType];
            if (!kind)
                return;
            list.push({
                id: `srv-${row.instanceId}`,
                approvalType: kind.type,
                typeLabel: fa ? kind.fa : kind.en,
                projectName: row.projectName,
                projectId: row.projectId,
                description: row.title,
                submitterName: row.submittedByName || 'N/A',
                submittedAt: row.submittedAtUtc,
                statusSubject: { type: row.subjectType, id: row.subjectId },
                server: row,
                rawItem: row
            });
        });
        const described = new Set((centre.data?.items ?? []).map(r => r.subjectId.toLowerCase()));
        // 1. Project / Feasibility
        pendingProjectApprovals.forEach(p => {
            list.push({
                id: `proj-${p.id}`,
                approvalType: 'project',
                typeLabel: language === 'fa' ? 'پروژه / توجیه‌پذیری' : 'Project / Feasibility',
                projectName: p.name,
                projectId: p.id,
                description: p.description || p.name,
                submitterName: p.submitterName,
                rawItem: p
            });
        });
        // 2. Charter Changes
        pendingCharterApprovals.forEach(c => {
            list.push({
                id: `charter-${c.id}`,
                approvalType: 'charter',
                typeLabel: language === 'fa' ? 'تغییر منشور' : 'Charter Change',
                projectName: c.projectName,
                projectId: c.projectId,
                description: c.submissionComment || (language === 'fa' ? 'اصلاح منشور پروژه' : 'Charter Revision'),
                submitterName: c.submitterName,
                rawItem: c
            });
        });
        // 3. Waterfall Schedule Updates
        pendingActivityApprovals.forEach(act => {
            list.push({
                id: `act-${act.id}`,
                approvalType: 'waterfall',
                typeLabel: language === 'fa' ? 'زمانبندی آبشاری' : 'Waterfall Schedule',
                projectName: act.projectName || 'N/A',
                projectId: act.projectId,
                description: act.activityName || 'N/A',
                submitterName: act.submitterName || 'N/A',
                rawItem: act
            });
        });
        // 4. Agile Kanban Task Updates
        pendingKanbanApprovals.forEach(kan => {
            list.push({
                id: `kan-${kan.id}`,
                approvalType: 'agile',
                typeLabel: language === 'fa' ? 'زمانبندی چابک' : 'Agile Kanban',
                projectName: kan.projectName,
                projectId: kan.projectId,
                description: kan.taskDescription,
                submitterName: kan.submitterName,
                rawItem: kan
            });
        });
        // 5. Action Items
        pendingActionStatusApprovals.forEach(act => {
            const proj = act.action.projectId ? projects.find(p => p.id === act.action.projectId) : null;
            list.push({
                id: `action-${act.id}`,
                approvalType: 'action',
                typeLabel: language === 'fa' ? 'اقدامات' : 'Actions',
                projectName: proj ? proj.name : (language === 'fa' ? 'عمومی' : 'General'),
                projectId: act.action.projectId,
                description: act.action.title,
                submitterName: act.submitterName || 'N/A',
                rawItem: act
            });
        });
        // 6. Project Tab Items (Risks, Stakeholders, Status Updates, Delay Reasons, Documents)
        pendingTabItems.forEach(tabItem => {
            list.push({
                id: `tab-${tabItem.tabId}-${tabItem.itemId}`,
                approvalType: tabItem.tabId as any,
                typeLabel: tabItem.tabLabel,
                projectName: tabItem.projectName,
                projectId: tabItem.projectId,
                description: tabItem.description,
                submitterName: tabItem.submitterName,
                rawItem: tabItem
            });
        });
        // The submission date and the workflow subject come from the inbox the page already holds (no request per row).
        const SUBJECT_TYPES: Record<string, string[]> = { project: ['Project'], schedule: ['ProjectSchedule'], risks: ['Risk', 'RiskResponse'], stakeholders: ['Stakeholder'], status: ['ProgressUpdate'], delays: ['DelayReason'], docs: ['ProjectDocument'],
            contracts: ['Contract'], amendments: ['ContractAddendum'], invoices: ['ContractInvoice'], risk_verification: ['RiskResponseStatus'],
            waterfall: ['ActivityProgress', 'WaterfallActivity'], agile: ['AgileTaskStatus', 'AgileTask'] };
        const instanceByKey = new Map<string, (typeof governance.inbox)[number]>(governance.inbox.map(i => [`${i.subjectType}:${i.subjectId}`.toLowerCase(), i]));
        list.forEach(item => {
            if (item.server)
                return;
            const subjectId = item.approvalType === 'schedule' ? item.rawItem.revisionId
                : item.approvalType === 'project' || item.approvalType === 'waterfall' || item.approvalType === 'agile' ? item.rawItem.id
                    : (item.approvalType as string) === 'risk_verification' ? item.rawItem?.subjectId : item.rawItem?.itemId;
            const types = SUBJECT_TYPES[item.approvalType];
            const found = types && subjectId ? types.map(type => ({ type, instance: instanceByKey.get(`${type}:${subjectId}`.toLowerCase()) })).find(x => x.instance) : undefined;
            if (subjectId && described.has(String(subjectId).toLowerCase())) {
                // The approval list already printed this one.
                (item as any).dropped = true;
                return;
            }
            item.submittedAt = found?.instance?.createdAtUtc ?? item.rawItem?.submissionDate ?? null;
            // Not in the user's own inbox (an administrator, a submitter): a kind with one subject type is still known from the row itself.
            item.statusSubject = !item.projectId || !subjectId ? null
                : found ? { type: found.type, id: String(subjectId) }
                    : types?.length === 1 ? { type: types[0], id: String(subjectId) } : null;
        });
        return list.filter(item => !(item as any).dropped);
    }, [centre.data, governance.inbox, pendingProjectApprovals, users, pendingCharterApprovals, pendingActivityApprovals, pendingKanbanApprovals, pendingActionStatusApprovals, pendingTabItems, projects, language]);
    const availableProjects = useMemo(() => {
        const set = new Set<string>();
        allApprovalItems.forEach(item => {
            if (item.projectName)
                set.add(item.projectName);
        });
        return Array.from(set);
    }, [allApprovalItems]);
    const availableSubmitters = useMemo(() => {
        const set = new Set<string>();
        allApprovalItems.forEach(item => {
            if (item.submitterName)
                set.add(item.submitterName);
        });
        return Array.from(set);
    }, [allApprovalItems]);
    const availableTypes = useMemo(() => {
        const set = new Set<string>();
        allApprovalItems.forEach(item => {
            if (item.typeLabel)
                set.add(item.typeLabel);
        });
        return Array.from(set);
    }, [allApprovalItems]);
    // Filter Items
    const filteredApprovalItems = useMemo(() => {
        return allApprovalItems.filter(item => {
            if (filterText) {
                const search = filterText.toLowerCase();
                const matchDesc = item.description.toLowerCase().includes(search);
                const matchProj = item.projectName.toLowerCase().includes(search);
                const matchSub = item.submitterName.toLowerCase().includes(search);
                if (!matchDesc && !matchProj && !matchSub)
                    return false;
            }
            if (projectFilter !== 'all' && item.projectName !== projectFilter) {
                return false;
            }
            if (typeFilter !== 'all' && item.typeLabel !== typeFilter) {
                return false;
            }
            if (submitterFilter !== 'all' && item.submitterName !== submitterFilter) {
                return false;
            }
            return true;
        });
    }, [allApprovalItems, filterText, projectFilter, typeFilter, submitterFilter]);
    // Grouping helper
    const getGroupKeyAndLabel = (item: ApprovalCenterItem, criterion: string) => {
        switch (criterion) {
            case 'project':
                return { key: item.projectName || 'other', label: item.projectName || (language === 'fa' ? 'سایر' : 'Other') };
            case 'tab':
            case 'type':
                return { key: item.approvalType, label: item.typeLabel };
            case 'submitter':
                return { key: item.submitterName || 'unknown', label: item.submitterName || (language === 'fa' ? 'نامشخص' : 'Unknown') };
            default:
                return { key: 'all', label: language === 'fa' ? 'همه موارد' : 'All Items' };
        }
    };
    // 2-Level Grouped Approval Data computation
    const groupedApprovalData = useMemo(() => {
        if (groupByLevel1 === 'none') {
            return [{
                    key: 'all',
                    label: language === 'fa' ? 'همه موارد در انتظار تایید' : 'All Pending Approvals',
                    totalCount: filteredApprovalItems.length,
                    subgroups: [{
                            key: 'all',
                            label: '',
                            count: filteredApprovalItems.length,
                            items: filteredApprovalItems
                        }]
                }];
        }
        const l1Map = new Map<string, {
            label: string;
            items: ApprovalCenterItem[];
        }>();
        filteredApprovalItems.forEach(item => {
            const { key: l1Key, label: l1Label } = getGroupKeyAndLabel(item, groupByLevel1);
            if (!l1Map.has(l1Key)) {
                l1Map.set(l1Key, { label: l1Label, items: [] });
            }
            l1Map.get(l1Key)!.items.push(item);
        });
        const result: {
            key: string;
            label: string;
            totalCount: number;
            subgroups: {
                key: string;
                label: string;
                count: number;
                items: ApprovalCenterItem[];
            }[];
        }[] = [];
        l1Map.forEach(({ label: l1Label, items: l1Items }, l1Key) => {
            if (groupByLevel2 === 'none' || groupByLevel2 === groupByLevel1) {
                result.push({
                    key: l1Key,
                    label: l1Label,
                    totalCount: l1Items.length,
                    subgroups: [{
                            key: 'all',
                            label: '',
                            count: l1Items.length,
                            items: l1Items
                        }]
                });
            }
            else {
                const l2Map = new Map<string, {
                    label: string;
                    items: ApprovalCenterItem[];
                }>();
                l1Items.forEach(item => {
                    const { key: l2Key, label: l2Label } = getGroupKeyAndLabel(item, groupByLevel2);
                    if (!l2Map.has(l2Key)) {
                        l2Map.set(l2Key, { label: l2Label, items: [] });
                    }
                    l2Map.get(l2Key)!.items.push(item);
                });
                const subgroups: {
                    key: string;
                    label: string;
                    count: number;
                    items: ApprovalCenterItem[];
                }[] = [];
                l2Map.forEach(({ label: l2Label, items: l2Items }, l2Key) => {
                    subgroups.push({
                        key: l2Key,
                        label: l2Label,
                        count: l2Items.length,
                        items: l2Items
                    });
                });
                result.push({
                    key: l1Key,
                    label: l1Label,
                    totalCount: l1Items.length,
                    subgroups
                });
            }
        });
        return result;
    }, [filteredApprovalItems, groupByLevel1, groupByLevel2, language]);
    // Group toggle helpers
    const toggleGroup = (groupKey: string) => {
        setOpenGroups(prev => ({
            ...prev,
            [groupKey]: prev[groupKey] === undefined ? false : !prev[groupKey]
        }));
    };
    const isGroupOpen = (groupKey: string) => {
        return openGroups[groupKey] !== false; // Open by default
    };
    const handleExpandAll = () => {
        const nextState: Record<string, boolean> = {};
        groupedApprovalData.forEach(l1 => {
            const l1Key = `l1-${l1.key}`;
            nextState[l1Key] = true;
            l1.subgroups.forEach(sg => {
                const l2Key = `${l1Key}-l2-${sg.key}`;
                nextState[l2Key] = true;
            });
        });
        setOpenGroups(nextState);
    };
    const handleCollapseAll = () => {
        const nextState: Record<string, boolean> = {};
        groupedApprovalData.forEach(l1 => {
            const l1Key = `l1-${l1.key}`;
            nextState[l1Key] = false;
            l1.subgroups.forEach(sg => {
                const l2Key = `${l1Key}-l2-${sg.key}`;
                nextState[l2Key] = false;
            });
        });
        setOpenGroups(nextState);
    };
    /** A line of the approval list: decided by its own approval (no project or register has to be loaded for it). */
    const decideLine = async (instanceId: string, approve: boolean, comment?: string) => {
        const outcome = approve ? await approvals.approve(instanceId, comment ?? null) : await approvals.reject(instanceId, comment ?? null);
        if (!outcome.ok)
            void appAlert(outcome.error?.message || (language === 'fa' ? 'انجام نشد.' : 'The decision could not be recorded.'));
        await loadCentre(true);
    };
    const renderServerActions = (item: ApprovalCenterItem) => {
        const row = item.server!;
        const review = (status: 'Approved' | 'Rejected') => setPendingTabItemReview({ projectId: row.projectId, tabId: item.approvalType, itemId: 0, status, title: item.description, typeLabel: item.typeLabel, instanceId: row.instanceId, reasonRequired: row.subjectType === 'ProjectCharterChange' || row.subjectType === 'ActivityProgress' });
        const decisions = row.canDecide ? React.createElement(Fragment, null,
            React.createElement("button", { onClick: () => review('Approved'), className: "approve-btn" } as React.HTMLAttributes<HTMLButtonElement>, t('approve')),
            React.createElement("button", { onClick: () => review('Rejected'), className: "reject-btn" } as React.HTMLAttributes<HTMLButtonElement>, t('reject'))) : null;
        if (item.approvalType === 'project') {
            return React.createElement(Fragment, null,
                React.createElement("button", { onClick: () => handleViewProject({ id: row.projectId, name: row.projectName, type: row.projectType } as Project), className: "action-icon view", title: t('viewProject') } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "visibility")),
                decisions);
        }
        if (row.subjectType === 'ProjectCharterChange') {
            // An amendment of the approved charter: the approver compares the official charter with the proposed version (read on demand) and sees the
            // approval's own status window; the project's other sections are not involved.
            const personName = (id: string | null) => { const person = id ? users.find(u => String(u.id) === id) : undefined; return person ? (person.name || person.username) : undefined; };
            const lookups = {
                userName: (id: string) => personName(id),
                unitName: (id: string) => directory.unitPathById.get(id),
                calendarName: (id: string) => directory.calendars.find(c => String(c.id) === id)?.name
            };
            const context = { projectId: row.projectId, subjectType: 'ProjectCharterChange', subjectId: row.subjectId, subjectTitle: row.title,
                details: [{ label: 'پروژه', value: row.projectName }] };
            return React.createElement(Fragment, null,
                React.createElement(CharterCompareButton, { projectId: row.projectId, projectName: row.projectName, revisionId: row.subjectId, lookups, personName }),
                React.createElement(ApprovalStatusButton, { context, className: 'action-icon', compact: true }), decisions);
        }
        if (row.subjectType === 'ActivityProgress') {
            // The shared status window with the report's figures: official and proposed progress, the difference, the comment and the date.
            const report = progressUpdates.find(u => u.id === row.subjectId);
            const fa = language === 'fa';
            const num = (v?: number) => (v === undefined ? '—' : `${toPersianDigits(Math.round(v * 100) / 100)}٪`);
            const delta = report && report.submittedProgress !== undefined && report.officialProgressAtSubmission !== undefined ? report.submittedProgress - report.officialProgressAtSubmission : undefined;
            const context = {
                projectId: row.projectId, subjectType: 'ActivityProgress', subjectId: row.subjectId, subjectTitle: row.title,
                details: [
                    { label: fa ? 'پروژه' : 'Project', value: row.projectName },
                    ...(report ? [
                        { label: 'پیشرفت رسمی فعلی', value: num(report.officialProgressAtSubmission) },
                        { label: 'پیشرفت پیشنهادی', value: num(report.submittedProgress) },
                        { label: 'اختلاف', value: delta === undefined ? '—' : `${delta > 0 ? '+' : ''}${num(delta)}` },
                        ...(report.submissionComment ? [{ label: 'توضیح', value: report.submissionComment }] : []),
                        { label: 'تاریخ ارسال', value: formatDateTime(report.submissionDate, language) }
                    ] : [])
                ]
            };
            return React.createElement(Fragment, null, React.createElement(ApprovalStatusButton, { context, className: 'action-icon', compact: true }), decisions);
        }
        return decisions;
    };
    const renderApprovalSubgroupTable = (items: ApprovalCenterItem[]) => {
        return React.createElement("div", { className: "table-responsive" }, React.createElement("table", { className: "users-table ac-table" }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", null, t('projectNameColumn')), React.createElement("th", null, language === 'fa' ? 'بخش / نوع' : 'Type / Tab'), React.createElement("th", null, t('submitter')), React.createElement("th", null, language === 'fa' ? 'تاریخ ارسال' : 'Submitted'), React.createElement("th", null, language === 'fa' ? 'شرح / عنوان' : 'Description / Title'), React.createElement("th", null, t('actions')))), React.createElement("tbody", null, items.map(item => {
            return React.createElement("tr", { key: item.id }, React.createElement("td", null, item.projectName), React.createElement("td", null, React.createElement("span", { className: "badge badge-info ac-type" }, item.typeLabel)), React.createElement("td", null, item.submitterName), React.createElement("td", { className: "ac-date" }, item.submittedAt ? React.createElement("bdi", { dir: "ltr" }, formatDateTime(item.submittedAt, language)) : '—'), React.createElement("td", { className: "ac-desc" }, item.description), React.createElement("td", { className: "action-cell" }, item.statusSubject && item.projectId && React.createElement(ApprovalStatusButton, { context: { projectId: item.projectId, subjectType: item.statusSubject.type, subjectId: item.statusSubject.id, subjectTitle: item.description }, className: "ac-status-btn" }), item.server ? renderServerActions(item) : item.approvalType === 'project' ? (React.createElement(Fragment, null, React.createElement("button", { onClick: () => handleViewProject(item.rawItem), className: "action-icon view", title: t('viewProject') } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "visibility")), React.createElement("button", { onClick: () => setHistoryModalInfo({ type: 'project', id: item.rawItem.id, project: item.rawItem }), className: "action-icon history", title: t('history') } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "history")),
            // The charter's approval: decided by the step's approver (the backend checks who may, and refuses the submitter).
            (governance.waitingForMe(item.rawItem.id) || currentUser.role === 'Admin') && React.createElement(Fragment, null,
                React.createElement("button", { onClick: () => setApprovalCommentModalState({ type: 'project', id: item.rawItem.id, status: 'Approved' }), className: "approve-btn" } as React.HTMLAttributes<HTMLButtonElement>, t('approve')),
                React.createElement("button", { onClick: () => setApprovalCommentModalState({ type: 'project', id: item.rawItem.id, status: 'Rejected' }), className: "reject-btn" } as React.HTMLAttributes<HTMLButtonElement>, t('reject'))))) : item.approvalType === 'charter' ? ((() => {
                const proj = projects.find(p => p.id === item.rawItem.projectId);
                return proj ? null : null;
            })()) : item.approvalType === 'waterfall' ? (React.createElement(Fragment, null, React.createElement("button", { onClick: () => setHistoryModalInfo({ type: 'activity', id: item.rawItem.activityId!, projectId: item.rawItem.projectId }), className: "action-icon history", title: t('history') } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "history")), React.createElement("button", { onClick: () => setApprovalCommentModalState({ type: 'progress', id: item.rawItem.id, status: 'Approved' }), className: "approve-btn" } as React.HTMLAttributes<HTMLButtonElement>, t('approve')), React.createElement("button", { onClick: () => setApprovalCommentModalState({ type: 'progress', id: item.rawItem.id, status: 'Rejected' }), className: "reject-btn" } as React.HTMLAttributes<HTMLButtonElement>, t('reject')))) : item.approvalType === 'agile' ? (React.createElement(Fragment, null, React.createElement("button", { onClick: () => setHistoryModalInfo({ type: 'kanban', id: item.rawItem.id, taskId: item.rawItem.taskId, projectId: item.rawItem.projectId }), className: "action-icon history", title: t('history') } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "history")), React.createElement("button", { onClick: () => setApprovalCommentModalState({ type: 'progress', id: item.rawItem.id, status: 'Approved' }), className: "approve-btn" } as React.HTMLAttributes<HTMLButtonElement>, t('approve')), React.createElement("button", { onClick: () => setApprovalCommentModalState({ type: 'progress', id: item.rawItem.id, status: 'Rejected' }), className: "reject-btn" } as React.HTMLAttributes<HTMLButtonElement>, t('reject')))) : item.approvalType === 'action' ? (React.createElement(Fragment, null, React.createElement("button", { onClick: () => setHistoryModalInfo({ type: 'action', id: item.rawItem.id, actionId: item.rawItem.actionId }), className: "action-icon history", title: t('history') } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "history")), React.createElement("button", { onClick: () => setApprovalCommentModalState({ type: 'progress', id: item.rawItem.id, status: 'Approved' }), className: "approve-btn" } as React.HTMLAttributes<HTMLButtonElement>, t('approve')), React.createElement("button", { onClick: () => setApprovalCommentModalState({ type: 'progress', id: item.rawItem.id, status: 'Rejected' }), className: "reject-btn" } as React.HTMLAttributes<HTMLButtonElement>, t('reject')))) : (React.createElement(Fragment, null, React.createElement("button", {
                onClick: () => {
                    const p = projects.find(proj => proj.id === item.rawItem.projectId);
                    let rawObj: any;
                    if (p) {
                        if (item.rawItem.tabId === 'risks' || item.rawItem.tabId === 'risk_verification')
                            rawObj = (p.risks || []).find(r => r.id === item.rawItem.itemId);
                        else if (item.rawItem.tabId === 'stakeholders')
                            rawObj = (p.stakeholders || []).find(s => s.id === item.rawItem.itemId);
                        else if (item.rawItem.tabId === 'status')
                            rawObj = (p.statusUpdates || []).find(s => s.id === item.rawItem.itemId);
                        else if (item.rawItem.tabId === 'delays')
                            rawObj = (p.delayReasons || []).find(d => d.id === item.rawItem.itemId);
                        else if (item.rawItem.tabId === 'docs')
                            rawObj = (p.documents || []).find(d => d.id === item.rawItem.itemId);
                        else if (item.rawItem.tabId === 'contracts')
                            rawObj = (p.contracts || []).find(c => c.id === item.rawItem.itemId);
                        else if (item.rawItem.tabId === 'amendments')
                            rawObj = (p.contracts || []).flatMap(c => c.amendments || []).find(a => a.id === item.rawItem.itemId);
                        else if (item.rawItem.tabId === 'invoices')
                            rawObj = (p.invoices || []).find(i => i.id === item.rawItem.itemId);
                    }
                    setPendingTabItemHistory({
                        title: item.description,
                        typeLabel: item.typeLabel,
                        history: item.rawItem.tabId === 'risk_verification' ? (rawObj?.verificationHistory || rawObj?.approvalHistory) : rawObj?.approvalHistory,
                        submittedBy: rawObj?.submittedBy,
                        isApproved: item.rawItem.tabId === 'risk_verification' ? (rawObj?.verificationStatus === 'Approved') : rawObj?.isApproved,
                        isRejected: item.rawItem.tabId === 'risk_verification' ? (rawObj?.verificationStatus === 'Rejected') : rawObj?.isRejected
                    });
                },
                className: "action-icon history",
                title: t('history')
            } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "history")), React.createElement("button", {
                onClick: () => setPendingTabItemReview({
                    projectId: item.rawItem.projectId,
                    tabId: item.rawItem.tabId,
                    itemId: item.rawItem.itemId,
                    status: 'Approved',
                    title: item.description,
                    typeLabel: item.typeLabel
                }),
                className: "approve-btn"
            } as React.HTMLAttributes<HTMLButtonElement>, t('approve')), React.createElement("button", {
                onClick: () => setPendingTabItemReview({
                    projectId: item.rawItem.projectId,
                    tabId: item.rawItem.tabId,
                    itemId: item.rawItem.itemId,
                    status: 'Rejected',
                    title: item.description,
                    typeLabel: item.typeLabel
                }),
                className: "reject-btn"
            } as React.HTMLAttributes<HTMLButtonElement>, t('reject'))))));
        }))));
    };
    return (React.createElement("div", { className: "content-container" }, historyModalInfo?.type === 'activity' && historyModalInfo.projectId && (React.createElement(ActivityHistoryModal, {
        activityId: historyModalInfo.id as string,
        projectId: historyModalInfo.projectId,
        users: users,
        progressUpdates: progressUpdates,
        onClose: () => setHistoryModalInfo(null)
    })), historyModalInfo?.type === 'project' && historyModalInfo.project && (React.createElement(ProjectHistoryModal, {
        project: historyModalInfo.project,
        onClose: () => setHistoryModalInfo(null)
    })), historyModalInfo?.type === 'kanban' && historyModalInfo.taskId && historyModalInfo.projectId && (React.createElement(KanbanHistoryModal, {
        taskId: historyModalInfo.taskId as number,
        projectId: historyModalInfo.projectId,
        users,
        progressUpdates,
        projects,
        onClose: () => setHistoryModalInfo(null)
    })), historyModalInfo?.type === 'action' && historyModalInfo.actionId && (React.createElement(ActionHistoryModal, {
        actionId: historyModalInfo.actionId as number,
        users,
        progressUpdates,
        actions,
        onClose: () => setHistoryModalInfo(null)
    })), pendingTabItemHistory && (React.createElement(TabItemHistoryModal, {
        itemTitle: pendingTabItemHistory.title,
        itemTypeLabel: pendingTabItemHistory.typeLabel,
        approvalHistory: pendingTabItemHistory.history,
        submittedBy: pendingTabItemHistory.submittedBy,
        isApproved: pendingTabItemHistory.isApproved,
        isRejected: pendingTabItemHistory.isRejected,
        users: users,
        onClose: () => setPendingTabItemHistory(null)
    })), pendingTabItemReview && (React.createElement(ApprovalCommentModal, {
        title: `${language === 'fa' ? 'ثبت نظر و علت' : 'Review & Reason'} (${pendingTabItemReview.status === 'Approved' ? (language === 'fa' ? 'تایید' : 'Approve') : (language === 'fa' ? 'عدم تایید' : 'Reject')}) - ${pendingTabItemReview.typeLabel}`,
        initialComment: '',
        reasonRequired: pendingTabItemReview.tabId === 'waterfall' || !!pendingTabItemReview.reasonRequired,
        status: pendingTabItemReview.status,
        onSave: async (comment, overrideStatus) => {
            const finalStatus = overrideStatus || pendingTabItemReview.status;
            if (pendingTabItemReview.instanceId) {
                await decideLine(pendingTabItemReview.instanceId, finalStatus === 'Approved', comment);
            }
            else if (finalStatus === 'Approved') {
                handleApproveTabItem(pendingTabItemReview.projectId, pendingTabItemReview.tabId, pendingTabItemReview.itemId, comment);
            }
            else {
                handleRejectTabItem(pendingTabItemReview.projectId, pendingTabItemReview.tabId, pendingTabItemReview.itemId, comment);
            }
            setPendingTabItemReview(null);
        },
        onClose: () => setPendingTabItemReview(null)
    })), isApprovalHistoryModalOpen && (React.createElement(ApprovalHistoryModal, {
        progressUpdates: progressUpdates,
        projects: projects,
        actions: actions,
        users: users,
        allProcessedActivities: allProcessedActivities,
        onClose: () => setIsApprovalHistoryModalOpen(false)
    })), null,
    // PAGE HEADER WITH TOOLBAR
    React.createElement("div", { className: "page-header ac-header" }, React.createElement("div", { className: "ac-title" }, React.createElement("span", { className: "material-symbols-outlined ac-title-icon", "aria-hidden": "true" }, "fact_check"), React.createElement("div", null, React.createElement("h2", null, t('approvalCenter')), React.createElement("p", null, language === 'fa' ? 'مدیریت و رسیدگی به درخواست‌های نیازمند تأیید' : 'Manage and handle requests awaiting approval'))), React.createElement("div", { className: "page-header-actions ac-toolbar" }, React.createElement("button", {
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
    }, React.createElement("span", { className: "material-symbols-outlined" }, "schema")), React.createElement("button", { onClick: handleExpandAll, className: "action-icon", title: t('expandAll') } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "unfold_more")), React.createElement("button", { onClick: handleCollapseAll, className: "action-icon", title: t('collapseAll') } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "unfold_less")), React.createElement("button", { onClick: () => setIsApprovalHistoryModalOpen(true), className: "action-button" } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "history"), t('history')))),
    // FILTERS PANEL
    isFilterOpen && React.createElement("div", { className: "dashboard-filters portfolio-filters", style: { padding: '1rem', backgroundColor: 'var(--secondary-color)', marginBottom: '1rem', borderRadius: '8px', display: 'flex', flexWrap: 'wrap', gap: '1rem' } }, React.createElement("div", { className: "form-group" }, React.createElement("label", { htmlFor: "apprSearchFilter" }, language === 'fa' ? 'جستجوی عنوان / شرح' : 'Search Title / Description'), React.createElement("input", {
        type: "text",
        id: "apprSearchFilter",
        placeholder: t('filterPlaceholder'),
        value: filterText,
        onChange: e => setFilterText(e.target.value)
    })), React.createElement("div", { className: "form-group" }, React.createElement("label", { htmlFor: "apprProjectFilter" }, language === 'fa' ? 'پروژه' : 'Project'), React.createElement("select", {
        id: "apprProjectFilter",
        value: projectFilter,
        onChange: e => setProjectFilter(e.target.value)
    }, React.createElement("option", { value: "all" }, language === 'fa' ? 'همه پروژه‌ها' : 'All Projects'), availableProjects.map(pName => (React.createElement("option", { key: pName, value: pName }, pName))))), React.createElement("div", { className: "form-group" }, React.createElement("label", { htmlFor: "apprTypeFilter" }, language === 'fa' ? 'نوع / بخش' : 'Type / Section'), React.createElement("select", {
        id: "apprTypeFilter",
        value: typeFilter,
        onChange: e => setTypeFilter(e.target.value)
    }, React.createElement("option", { value: "all" }, language === 'fa' ? 'همه بخش‌ها' : 'All Sections'), availableTypes.map(tLabel => (React.createElement("option", { key: tLabel, value: tLabel }, tLabel))))), React.createElement("div", { className: "form-group" }, React.createElement("label", { htmlFor: "apprSubmitterFilter" }, language === 'fa' ? 'ارسال‌کننده' : 'Submitter'), React.createElement("select", {
        id: "apprSubmitterFilter",
        value: submitterFilter,
        onChange: e => setSubmitterFilter(e.target.value)
    }, React.createElement("option", { value: "all" }, language === 'fa' ? 'همه ارسال‌کنندگان' : 'All Submitters'), availableSubmitters.map(sName => (React.createElement("option", { key: sName, value: sName }, sName)))))),
    // GROUPING PANEL
    isGroupingOpen && React.createElement("div", { className: "dashboard-filters portfolio-grouping-controls", style: { padding: '1rem', backgroundColor: 'var(--secondary-color)', marginBottom: '1rem', borderRadius: '8px', display: 'flex', flexWrap: 'wrap', gap: '1rem', border: '1px solid var(--border-color)' } }, React.createElement("div", { className: "form-group" }, React.createElement("label", { htmlFor: "apprGroupByLevel1" }, language === 'fa' ? 'گروه‌بندی سطح ۱' : 'Grouping Level 1'), React.createElement("select", {
        id: "apprGroupByLevel1",
        value: groupByLevel1,
        onChange: e => setGroupByLevel1(e.target.value)
    }, React.createElement("option", { value: "project" }, language === 'fa' ? 'نام پروژه' : 'Project Name'), React.createElement("option", { value: "tab" }, language === 'fa' ? 'نوع / بخش' : 'Type / Tab Section'), React.createElement("option", { value: "submitter" }, language === 'fa' ? 'ارسال‌کننده' : 'Submitter'), React.createElement("option", { value: "none" }, language === 'fa' ? 'بدون گروه‌بندی' : 'No Grouping'))), React.createElement("div", { className: "form-group" }, React.createElement("label", { htmlFor: "apprGroupByLevel2" }, language === 'fa' ? 'گروه‌بندی سطح ۲' : 'Grouping Level 2'), React.createElement("select", {
        id: "apprGroupByLevel2",
        value: groupByLevel2,
        onChange: e => setGroupByLevel2(e.target.value)
    }, React.createElement("option", { value: "tab" }, language === 'fa' ? 'نوع / بخش' : 'Type / Tab Section'), React.createElement("option", { value: "project" }, language === 'fa' ? 'نام پروژه' : 'Project Name'), React.createElement("option", { value: "submitter" }, language === 'fa' ? 'ارسال‌کننده' : 'Submitter'), React.createElement("option", { value: "none" }, language === 'fa' ? 'بدون گروه‌بندی' : 'No Grouping')))), filteredApprovalItems.length === 0 ? (React.createElement("div", { className: "placeholder-content ac-empty" }, React.createElement("span", { className: "material-symbols-outlined", "aria-hidden": "true" }, "task_alt"), language === 'fa' ? 'در حال حاضر درخواست نیازمند تأییدی وجود ندارد.' : t('noApprovals'))) : (React.createElement("div", { className: "approval-center-container" }, groupedApprovalData.map(l1Group => {
        const l1Key = `l1-${l1Group.key}`;
        const isL1Open = isGroupOpen(l1Key);
        return React.createElement("div", { key: l1Key, className: "project-group", style: { marginBottom: '1.5rem' } }, React.createElement("h3", {
            className: "project-group-header",
            onClick: () => toggleGroup(l1Key),
            style: { cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.75rem 1rem', backgroundColor: 'var(--primary-color)', color: '#ffffff', borderRadius: '8px' }
        } as React.HTMLAttributes<HTMLHeadingElement>, React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: '0.5rem' } }, React.createElement("span", { className: "material-symbols-outlined" }, isL1Open ? 'expand_less' : 'expand_more'), React.createElement("span", { style: { fontWeight: 600, fontSize: '1.05rem' } }, l1Group.label)), React.createElement("span", { className: "pb-count", style: { backgroundColor: 'rgba(255,255,255,0.25)', padding: '0.15rem 0.6rem', borderRadius: '12px', fontSize: '0.85rem' } }, language === 'fa' ? `${toPersianDigits(l1Group.totalCount)} مورد` : `${l1Group.totalCount} items`)), isL1Open && React.createElement("div", { style: { padding: '0.75rem 0' } }, l1Group.subgroups.map(subgroup => {
            const l2Key = `${l1Key}-l2-${subgroup.key}`;
            const isL2Open = isGroupOpen(l2Key);
            return React.createElement("div", { key: l2Key, className: "project-sub-group", style: { marginBottom: '1rem', border: '1px solid var(--border-color)', borderRadius: '6px', overflow: 'hidden' } }, groupByLevel2 !== 'none' && React.createElement("div", {
                onClick: () => toggleGroup(l2Key),
                style: { cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.5rem 0.85rem', backgroundColor: 'var(--secondary-color)', borderBottom: isL2Open ? '1px solid var(--border-color)' : 'none' }
            }, React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: '0.4rem' } }, React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '1.1rem' } }, isL2Open ? 'expand_less' : 'expand_more'), React.createElement("h4", { style: { margin: 0, fontSize: '0.95rem', fontWeight: 600 } }, subgroup.label)), React.createElement("span", { className: "pb-count", style: { fontSize: '0.8rem', color: 'var(--text-muted)' } }, language === 'fa' ? `${toPersianDigits(subgroup.count)} مورد` : `${subgroup.count} items`)), (groupByLevel2 === 'none' || isL2Open) && renderApprovalSubgroupTable(subgroup.items));
        })));
    })))));
};
