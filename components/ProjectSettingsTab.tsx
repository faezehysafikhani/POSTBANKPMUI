import { appAlert, appConfirm } from '../tmpb/utils/appDialog';
import React, { useState, useEffect, useMemo, useContext, useRef, ChangeEvent, ReactElement, Fragment } from 'react';
import { LocalizationContext, ThemeContext } from '../context';
import {
    User, Project, ScheduleSnapshot, WorkflowEntityType, DynamicWorkflowSettings,
    ProjectContractPermissions, ProjectInvoicePermissions,
    Calendar, ProjectActivity
} from '../types';
import { formatDate, toPersianDigits } from '../utils';
import { DynamicWorkflowSettingsEditor } from './DynamicWorkflowSettingsEditor';
import { emptyWorkflowSettings, TABS_OF_ENTITY, useGovernance, WORKFLOW_ENTITIES } from '../directory/GovernanceContext';
import { toWaterfallSettingsBody } from '../services/backend/planningMappers';

import { ProjectAccessPanel } from './projectAccess/ProjectAccessPanel';
import { isProjectOperational, LOCKED_TAB_MESSAGE } from '../services/projectReadiness';

/**
 * The settings of a project as the person has them on screen. While the project does not exist on the backend yet (no id) - or has
 * unsaved edits - the page keeps this, so changing tab does not lose it. It is saved only by the toolbar's «به‌روزرسانی پروژه», in one request, with every section together.
 */
export interface SettingsDraft {
    weightingType: Project['weightingType'];
    plannedProgressType: Project['plannedProgressType'];
    timeWeightFactor: number;
    costWeightFactor: number;
    complexityWeightFactor: number;
    enabledTabs: string[];
    tabWorkflows: Record<string, boolean>;
    customWorkflow: DynamicWorkflowSettings;
    contractPermissions: ProjectContractPermissions;
    invoicePermissions: ProjectInvoicePermissions;
    /** What the screen looked like before the person changed anything: a value set back to it is not a change. */
    baseline: string;
}

export const ProjectSettingsTab = ({
    project,
    calendar,
    activities,
    onWeightingSaved,
    onSavingChange,
    scheduleSnapshots,
    onSaveSnapshot,
    onDeleteSnapshot,
    onViewSnapshot,
    currentUser,
    users = [],
    isReadOnly = false,
    saveRef,
    draft,
    onDraftChange
}: {
    project: Project,
    calendar?: Calendar,
    activities?: ProjectActivity[],
    /** The weighting the backend answered a save with: the page shows it at once (nothing is requested again). */
    onWeightingSaved?: (saved: { weighting: number; timeFactor: number; costFactor: number; complexityFactor: number; plannedProgress: number }) => void,
    onSavingChange?: (saving: boolean) => void,
    scheduleSnapshots: ScheduleSnapshot[],
    onSaveSnapshot: (name: string, type: 'Baseline' | 'Progress Information') => void,
    onDeleteSnapshot: (id: string) => void,
    onViewSnapshot: (snapshot: ScheduleSnapshot) => void,
    currentUser?: User | null,
    users?: User[],
    isReadOnly?: boolean,
    /** The toolbar's save button asks this tab to run its own save (the same one its section buttons run). */
    saveRef?: React.MutableRefObject<(() => Promise<void> | void) | null>,
    /** Unsaved settings the page kept for this project (or for the project not yet created). */
    draft?: SettingsDraft | null,
    /** Reports the unsaved settings (null once saved or when nothing differs from what is stored). */
    onDraftChange?: (draft: SettingsDraft | null) => void
}): ReactElement => {
    const { t, language } = useContext(LocalizationContext);
    const { theme } = useContext(ThemeContext);
    const isDark = theme === 'dark';
    const isFa = language === 'fa';

    // Collapsible sections - closed by default
    const [expandedSections, setExpandedSections] = useState<{
        weighting: boolean;
        tabsDisplay: boolean;
        workflows: boolean;
        performance: boolean;
    }>({
        weighting: false,
        tabsDisplay: false,
        workflows: false,
        performance: false
    });

    const toggleSection = (section: 'weighting' | 'tabsDisplay' | 'workflows' | 'performance') => {
        setExpandedSections(prev => ({
            ...prev,
            [section]: !prev[section]
        }));
    };

    const [snapshotName, setSnapshotName] = useState('');
    const [snapshotType, setSnapshotType] = useState<'Baseline' | 'Progress Information'>('Baseline');

    // A progress record is always taken for today (the backend dates it); the name is only a label.
    const sCurveDates: string[] = [];
    const [localWeightingType, setLocalWeightingType] = useState(draft?.weightingType ?? (project.weightingType || 'manual'));
    const [localPlannedProgressType, setLocalPlannedProgressType] = useState(draft?.plannedProgressType ?? (project.plannedProgressType || 'continuous'));
    const [timeWeightFactor, setTimeWeightFactor] = useState(draft?.timeWeightFactor ?? (project.timeWeightFactor || 34));
    const [costWeightFactor, setCostWeightFactor] = useState(draft?.costWeightFactor ?? (project.costWeightFactor || 33));
    const [complexityWeightFactor, setComplexityWeightFactor] = useState(draft?.complexityWeightFactor ?? (project.complexityWeightFactor || 33));
    // Which sections the project shows, who may see its contracts and invoices, and the project's own approval chains are the backend's;
    // they are edited here as a draft and saved together.
    const governance = useGovernance();
    const stored = governance.settingsOf(project.id);
    const ALL_TABS = ['charter', 'schedule', 'team', 'risks', 'stakeholders', 'status', 'delays', 'docs', 'actions', 'contracts', 'invoices'];
    const [localEnabledTabs, setLocalEnabledTabs] = useState<string[]>(draft?.enabledTabs ?? stored.enabledTabs ?? ALL_TABS);
    /** By tab: the project has its own approval chain for it. */
    const [localTabWorkflows, setLocalTabWorkflows] = useState<Record<string, boolean>>(draft?.tabWorkflows ?? {});
    const [localCustomWorkflowSettings, setLocalCustomWorkflowSettings] = useState<DynamicWorkflowSettings>(draft?.customWorkflow ?? (project.id ? emptyWorkflowSettings() : governance.workflow));
    const [contractPermissions, setContractPermissions] = useState<ProjectContractPermissions>(draft?.contractPermissions ?? stored.contractPermissions);
    const [invoicePermissions, setInvoicePermissions] = useState<ProjectInvoicePermissions>(draft?.invoicePermissions ?? stored.invoicePermissions);

    const [activeWorkflowEntity, setActiveWorkflowEntity] = useState<WorkflowEntityType>('charter');
    const [expandedTabId, setExpandedTabId] = useState<string | null>(null);

    const projectOwnerId = project.ownerId || 1;
    const isOwner = !!(currentUser && (String(projectOwnerId) === String(currentUser.id) || currentUser.role === 'Admin'));

    const hasId = !!project.id;
    // The values of this tab as one string: what is on screen now against what was stored when the tab opened.
    const snapshotOf = () => JSON.stringify({
        localWeightingType, localPlannedProgressType, timeWeightFactor, costWeightFactor, complexityWeightFactor,
        localEnabledTabs, localTabWorkflows, localCustomWorkflowSettings, contractPermissions, invoicePermissions
    });
    const baselineRef = useRef<string | null>(draft?.baseline ?? null);
    const [ready, setReady] = useState(!!draft);
    const [rebaseTick, setRebaseTick] = useState(0);
    /** What was just read from the backend is the new "unchanged": taken from the next render, once the values are in place. */
    const rebase = () => { baselineRef.current = null; setRebaseTick(n => n + 1); };
    const currentSnapshot = snapshotOf();
    const dirty = ready && baselineRef.current !== null && currentSnapshot !== baselineRef.current;
    const dirtyRef = useRef(dirty);
    dirtyRef.current = dirty;
    // A value set back to what was stored is not a change.
    useEffect(() => {
        if (ready && baselineRef.current === null) baselineRef.current = currentSnapshot;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [ready, rebaseTick]);
    useEffect(() => {
        if (!ready || baselineRef.current === null || !onDraftChange) return;
        onDraftChange(dirty ? {
            weightingType: localWeightingType, plannedProgressType: localPlannedProgressType, timeWeightFactor, costWeightFactor, complexityWeightFactor,
            enabledTabs: localEnabledTabs, tabWorkflows: localTabWorkflows, customWorkflow: localCustomWorkflowSettings,
            contractPermissions, invoicePermissions, baseline: baselineRef.current
        } : null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentSnapshot, ready]);

    // What the backend holds follows into the screen - except over the person's own unsaved edits.
    useEffect(() => {
        if (dirtyRef.current) return;
        setLocalWeightingType(project.weightingType || 'manual');
        setLocalPlannedProgressType(project.plannedProgressType || 'continuous');
        setTimeWeightFactor(project.timeWeightFactor || 34);
        setCostWeightFactor(project.costWeightFactor || 33);
        setComplexityWeightFactor(project.complexityWeightFactor || 33);
        rebase();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [project]);

    // The sections / access settings follow what the backend holds for this project. A project not created yet has none: the defaults.
    useEffect(() => {
        if (dirtyRef.current) return;
        const settings = governance.settingsOf(project.id);
        setLocalEnabledTabs(settings.enabledTabs ?? ALL_TABS);
        setContractPermissions(settings.contractPermissions);
        setInvoicePermissions(settings.invoicePermissions);
        rebase();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [project.id, governance.projectSettings]);

    // The approval chains that apply to this project (its own where it has one, otherwise the organisation's), read when the tab opens.
    // Before the project exists there is no project to ask: the organisation's chains are the starting point, and nothing is requested with an empty id.
    useEffect(() => { governance.ensureProjectSettings(project.id ?? ''); }, [project.id]);
    useEffect(() => {
        let cancelled = false;
        if (!project.id) {
            if (!dirtyRef.current) {
                setLocalTabWorkflows({});
                setLocalCustomWorkflowSettings(governance.workflow);
                rebase();
                setReady(true);
            }
            return;
        }
        void governance.loadProjectWorkflow(project.id).then(view => {
            if (cancelled || !view || dirtyRef.current) return;
            setLocalTabWorkflows(view.custom);
            setLocalCustomWorkflowSettings(view.settings);
            rebase();
            setReady(true);
        });
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [project.id, project.id ? 0 : governance.workflow]);

    const totalWeightFactor = timeWeightFactor + costWeightFactor + complexityWeightFactor;

    const tabDefinitions: { id: string; name: string; entityType?: WorkflowEntityType }[] = [
        { id: 'charter', name: t('projectCharter'), entityType: 'charter' },
        { id: 'schedule', name: t('projectSchedule'), entityType: 'activity_progress' },
        { id: 'team', name: t('projectTeam') },
        { id: 'risks', name: t('projectRisks'), entityType: 'risks' },
        { id: 'stakeholders', name: language === 'fa' ? 'ذینفعان پروژه' : 'Project Stakeholders', entityType: 'stakeholders' },
        { id: 'status', name: t('projectStatus'), entityType: 'status_updates' },
        { id: 'delays', name: language === 'fa' ? 'دلایل تاخیر' : 'Reasons for Delay', entityType: 'delay_reasons' },
        { id: 'docs', name: t('projectDocuments'), entityType: 'documents' },
        { id: 'actions', name: t('relatedActions'), entityType: 'activity_progress' },
        { id: 'contracts', name: isFa ? 'اطلاعات قرارداد' : 'Contract Information', entityType: 'contracts' },
        { id: 'invoices', name: isFa ? 'صورتحساب‌ها' : 'Invoices', entityType: 'invoices' },
    ];

    const handleToggleTab = (tabId: string) => {
        if (localEnabledTabs.includes(tabId)) {
            setLocalEnabledTabs(localEnabledTabs.filter(id => id !== tabId));
        } else {
            setLocalEnabledTabs([...localEnabledTabs, tabId]);
        }
    };

    const handleToggleWorkflow = (tabId: string, directValue?: boolean) => {
        setLocalTabWorkflows(prev => ({
            ...prev,
            [tabId]: directValue !== undefined ? directValue : !prev[tabId]
        }));
    };

    /**
     * A chain edited here (a stage added, removed, renamed, its approver changed) is this project's own chain: its
     * section switches to «منحصربفرد پروژه». Only such sections are saved for the project, so an edit made while the
     * section still followed the organisation's chain was dropped on save, with a success message.
     */
    const handleUpdateWorkflowSettings = (next: DynamicWorkflowSettings) => {
        const edited = (Object.keys(next) as WorkflowEntityType[])
            .filter(key => JSON.stringify(next[key] ?? []) !== JSON.stringify(localCustomWorkflowSettings[key] ?? []));
        setLocalCustomWorkflowSettings(next);
        if (edited.length) {
            setLocalTabWorkflows(prev => {
                const updated = { ...prev };
                for (const key of edited) for (const tab of TABS_OF_ENTITY[key] ?? []) updated[tab] = true;
                return updated;
            });
        }
    };

    // The ONE save of this tab (the toolbar's «به‌روزرسانی پروژه»): every section is a part of the same draft, so what changed anywhere goes
    // to the backend in a single request, and nothing is sent while the person is still editing.
    const savingRef = useRef(false);
    const handleSave = async () => {
        if (savingRef.current || !ready || baselineRef.current === null) return;
        const before = JSON.parse(baselineRef.current);
        const now = JSON.parse(currentSnapshot);
        const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
        const weightingChanged = ['localWeightingType', 'localPlannedProgressType', 'timeWeightFactor', 'costWeightFactor', 'complexityWeightFactor'].some(k => !same(before[k], now[k]));
        const sectionsChanged = ['localEnabledTabs', 'contractPermissions', 'invoicePermissions'].some(k => !same(before[k], now[k]));
        const changedChains = WORKFLOW_ENTITIES.filter(key =>
            !same(before.localCustomWorkflowSettings?.[key], now.localCustomWorkflowSettings?.[key])
            || TABS_OF_ENTITY[key].some(tab => !!before.localTabWorkflows?.[tab] !== !!now.localTabWorkflows?.[tab]));
        // Nothing changed: nothing is sent.
        if (!weightingChanged && !sectionsChanged && changedChains.length === 0) {
            void appAlert(isFa ? 'تغییری برای ذخیره وجود ندارد.' : 'There is nothing to save.');
            return;
        }
        // The project is not on the backend yet: nothing can be saved there (no request with an empty id, no hidden project). The edits are
        // kept on this page; this same button saves them once the charter draft has been saved and the project exists.
        if (!project.id) {
            void appAlert(isFa
                ? 'پروژه هنوز در سرور ایجاد نشده است؛ تنظیمات شما ذخیره نشد و فقط در همین صفحه نگه داشته می‌شود. ابتدا پیش‌نویس منشور را ذخیره کنید، سپس با همین دکمه تنظیمات را ثبت کنید.'
                : 'The project does not exist on the server yet, so the settings were NOT saved; they are kept on this page. Save the charter draft first, then save the settings here.');
            return;
        }
        // Client-side checks of everything that changed, before any request. The message says which section is wrong and opens it.
        if (weightingChanged && localWeightingType === 'combined' && totalWeightFactor !== 100) {
            setExpandedSections(prev => ({ ...prev, weighting: true }));
            void appAlert(`${isFa ? 'وزن‌دهی و محاسبه پیشرفت: ' : 'Weighting: '}${t('weightFactorsMustSum100')}`);
            return;
        }
        for (const key of changedChains) {
            if (!TABS_OF_ENTITY[key].some(tab => localTabWorkflows[tab] === true)) continue;
            const bad = (localCustomWorkflowSettings[key] ?? []).find(stage => !String(stage.stageTitle ?? '').trim() || !String(stage.approverId ?? '').trim());
            if (bad) {
                setExpandedSections(prev => ({ ...prev, workflows: true }));
                setActiveWorkflowEntity(key);
                void appAlert(isFa ? 'گردش کار و تاییدات: عنوان و تأییدکننده‌ی همه‌ی مراحل را مشخص کنید.' : 'Workflows: every stage needs a title and an approver.');
                return;
            }
        }
        savingRef.current = true;
        onSavingChange?.(true);
        try {
            const saved = await governance.updateProjectSettings(project.id, {
                ...(changedChains.length ? { workflow: { changed: changedChains, view: { custom: localTabWorkflows, settings: localCustomWorkflowSettings } } } : {}),
                ...(sectionsChanged ? { sections: { enabledTabs: localEnabledTabs, contractPermissions, invoicePermissions } } : {}),
                ...(weightingChanged ? {
                    weighting: toWaterfallSettingsBody({
                        weightingType: localWeightingType, plannedProgressType: localPlannedProgressType,
                        timeWeightFactor, costWeightFactor, complexityWeightFactor
                    })
                } : {})
            });
            // A failure keeps everything the person entered (the draft) and says why; nothing was saved.
            if (!saved.ok) {
                void appAlert(saved.message || (isFa ? 'ذخیره انجام نشد.' : 'The settings could not be saved.'));
                return;
            }
            // What the backend answered is what is stored now: shown as it is (no second read).
            if (saved.workflow) {
                setLocalTabWorkflows(saved.workflow.custom);
                setLocalCustomWorkflowSettings(saved.workflow.settings);
            }
            if (saved.weighting) onWeightingSaved?.(saved.weighting);
            rebase();
            onDraftChange?.(null);
        }
        finally {
            savingRef.current = false;
            onSavingChange?.(false);
        }
    };

    if (saveRef) saveRef.current = handleSave;
    useEffect(() => () => { if (saveRef) saveRef.current = null; }, [saveRef]);

    const handleSaveSnapshotClick = () => {
        if (!snapshotName.trim()) {
            void appAlert(snapshotType === 'Progress Information' && isFa
                ? 'لطفاً یکی از تاریخ‌های نمودار S را انتخاب کنید.'
                : t('snapshotNameRequired')
            );
            return;
        }
        onSaveSnapshot(snapshotName, snapshotType);
        setSnapshotName('');
    };

    const pmUser = users.find(u => String(u.id) === String(project.projectManagerId));
    const ownerUser = users.find(u => String(u.id) === String(project.ownerId));

    return React.createElement("div", { className: "project-settings-tab", style: { display: 'flex', flexDirection: 'column', gap: '1.25rem' } },

        // ==========================================
        // SECTION 1: تنظیمات وزن‌دهی و محاسبه پیشرفت
        // ==========================================
        React.createElement("div", {
            className: "card shadow-sm",
            style: {
                borderRadius: '12px',
                border: '1px solid var(--border-color, #e2f0e8)',
                backgroundColor: 'var(--card-bg-color, #ffffff)',
                overflow: 'hidden'
            }
        },
            // Accordion Header
            React.createElement("div", {
                onClick: () => toggleSection('weighting'),
                style: {
                    padding: '1rem 1.25rem',
                    cursor: 'pointer',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    backgroundColor: expandedSections.weighting ? (isDark ? 'rgba(70, 229, 136, 0.15)' : '#eefff5') : 'transparent',
                    borderBottom: expandedSections.weighting ? '1px solid var(--border-color, #e2f0e8)' : 'none',
                    transition: 'background-color 0.2s ease'
                }
            },
                React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: '0.75rem' } },
                    React.createElement("span", {
                        className: "material-symbols-outlined",
                        style: {
                            color: '#46e588',
                            backgroundColor: isDark ? 'rgba(70, 229, 136, 0.25)' : '#e0ffed',
                            padding: '6px',
                            borderRadius: '8px',
                            fontSize: '1.25rem'
                        }
                    }, "scale"),
                    React.createElement("div", null,
                        React.createElement("h4", { style: { margin: 0, fontSize: '1rem', fontWeight: 700 } },
                            isFa ? 'تنظیمات وزن‌دهی و محاسبه پیشرفت' : 'Weighting & Progress Calculation'
                        ),
                        React.createElement("p", { style: { margin: 0, fontSize: '0.78rem', color: '#648b74' } },
                            isFa ? 'تعیین شیوه وزن‌دهی فعالیت‌ها و فرمول محاسبه پیشرفت برنامه‌ای' : 'Define activity weight allocation and planned progress method'
                        )
                    )
                ),
                React.createElement("span", {
                    className: "material-symbols-outlined",
                    style: { color: '#648b74', transform: expandedSections.weighting ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s ease' }
                }, "expand_more")
            ),

            // Accordion Body
            expandedSections.weighting && React.createElement("div", { style: { padding: '1.25rem' } },
                React.createElement("div", { className: "settings-form" },
                    React.createElement("div", { className: "settings-grid-2col" },
                        React.createElement("div", { className: "form-group" },
                            React.createElement("label", { htmlFor: "weightingType" }, t('weightingType')),
                            React.createElement("select", { id: "weightingType", disabled: isReadOnly, value: localWeightingType, onChange: (e: ChangeEvent<HTMLSelectElement>) => setLocalWeightingType(e.target.value as any) },
                                React.createElement("option", { value: "manual" }, t('manual')),
                                React.createElement("option", { value: "time-based" }, t('timeBased')),
                                React.createElement("option", { value: "cost-based" }, t('costBased')),
                                React.createElement("option", { value: "complexity-based" }, t('complexityBased')),
                                React.createElement("option", { value: "combined" }, t('combined'))
                            )
                        ),
                        React.createElement("div", { className: "form-group" },
                            React.createElement("label", { htmlFor: "plannedProgressCalculation" }, t('plannedProgressCalculation')),
                            React.createElement("select", { id: "plannedProgressCalculation", disabled: isReadOnly, value: localPlannedProgressType, onChange: (e: ChangeEvent<HTMLSelectElement>) => setLocalPlannedProgressType(e.target.value as any) },
                                React.createElement("option", { value: "continuous" }, t('continuousTime')),
                                React.createElement("option", { value: "zero-hundred" }, t('zeroHundred'))
                            )
                        )
                    ),
                    localWeightingType === 'combined' && React.createElement("div", { className: "combined-weight-factors", style: { marginTop: '1rem' } },
                        React.createElement("div", { className: "form-group" },
                            React.createElement("label", { htmlFor: "timeWeightFactor" }, t('timeWeightFactor')),
                            React.createElement("input", { type: "number", id: "timeWeightFactor", disabled: isReadOnly, value: timeWeightFactor, onChange: (e) => setTimeWeightFactor(Number(e.target.value)), min: "0", max: "100" })
                        ),
                        React.createElement("div", { className: "form-group" },
                            React.createElement("label", { htmlFor: "costWeightFactor" }, t('costWeightFactor')),
                            React.createElement("input", { type: "number", id: "costWeightFactor", disabled: isReadOnly, value: costWeightFactor, onChange: (e) => setCostWeightFactor(Number(e.target.value)), min: "0", max: "100" })
                        ),
                        React.createElement("div", { className: "form-group" },
                            React.createElement("label", { htmlFor: "complexityWeightFactor" }, t('complexityWeightFactor')),
                            React.createElement("input", { type: "number", id: "complexityWeightFactor", disabled: isReadOnly, value: complexityWeightFactor, onChange: (e) => setComplexityWeightFactor(Number(e.target.value)), min: "0", max: "100" })
                        ),
                        React.createElement("p", { className: `total-factor ${totalWeightFactor !== 100 ? 'error' : ''}`, style: { gridColumn: '1 / -1', margin: '0.5rem 0' } },
                            `${t('totalWeightFactor')}: ${language === 'fa' ? toPersianDigits(totalWeightFactor) : totalWeightFactor}%`
                        )
                    )
                )
            )
        ),

        // ==========================================
        // SECTION 2: نمایش تب‌ها و بخش‌های پروژه (Tabs Display)
        // ==========================================
        React.createElement("div", {
            className: "card shadow-sm",
            style: {
                borderRadius: '12px',
                border: '1px solid var(--border-color, #e2f0e8)',
                backgroundColor: 'var(--card-bg-color, #ffffff)',
                overflow: 'hidden'
            }
        },
            // Accordion Header
            React.createElement("div", {
                onClick: () => toggleSection('tabsDisplay'),
                style: {
                    padding: '1rem 1.25rem',
                    cursor: 'pointer',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    backgroundColor: expandedSections.tabsDisplay ? (isDark ? 'rgba(16, 185, 129, 0.15)' : '#ecfdf5') : 'transparent',
                    borderBottom: expandedSections.tabsDisplay ? '1px solid var(--border-color, #e2f0e8)' : 'none',
                    transition: 'background-color 0.2s ease'
                }
            },
                React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: '0.75rem' } },
                    React.createElement("span", {
                        className: "material-symbols-outlined",
                        style: {
                            color: '#10b981',
                            backgroundColor: isDark ? 'rgba(16, 185, 129, 0.25)' : '#d1fae5',
                            padding: '6px',
                            borderRadius: '8px',
                            fontSize: '1.25rem'
                        }
                    }, "tab"),
                    React.createElement("div", null,
                        React.createElement("h4", { style: { margin: 0, fontSize: '1rem', fontWeight: 700 } },
                            isFa ? 'نمایش تب‌ها و بخش‌های پروژه' : 'Project Tabs Display'
                        ),
                        React.createElement("p", { style: { margin: 0, fontSize: '0.78rem', color: '#648b74' } },
                            isFa ? 'انتخاب و تعیین تب‌های فعال و قابل مشاهده در پروژه' : 'Configure visible and active tabs in this project'
                        )
                    )
                ),
                React.createElement("span", {
                    className: "material-symbols-outlined",
                    style: { color: '#648b74', transform: expandedSections.tabsDisplay ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s ease' }
                }, "expand_more")
            ),

            // Accordion Body
            expandedSections.tabsDisplay && React.createElement("div", { style: { padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' } },
                React.createElement("div", { className: "tabs-visibility-grid", style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '0.75rem' } },
                    tabDefinitions.map(tab => (
                        React.createElement("label", { key: tab.id, className: "checkbox-label", style: { display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem', cursor: 'pointer' } },
                            React.createElement("input", {
                                type: "checkbox",
                                checked: localEnabledTabs.includes(tab.id),
                                onChange: () => handleToggleTab(tab.id)
                            }),
                            tab.name
                        ))
                    )
                )
            )
        ),

        // ==========================================
        // SECTION 3: گردش‌کار و تأییدیه‌های صفحات پروژه (Approval Workflows)
        // ==========================================
        React.createElement("div", {
            className: "card shadow-sm",
            style: {
                borderRadius: '12px',
                border: '1px solid var(--border-color, #e2f0e8)',
                backgroundColor: 'var(--card-bg-color, #ffffff)',
                overflow: 'hidden'
            }
        },
            // Accordion Header
            React.createElement("div", {
                onClick: () => toggleSection('workflows'),
                style: {
                    padding: '1rem 1.25rem',
                    cursor: 'pointer',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    backgroundColor: expandedSections.workflows ? (isDark ? 'rgba(124, 58, 237, 0.15)' : '#faf5ff') : 'transparent',
                    borderBottom: expandedSections.workflows ? '1px solid var(--border-color, #e2f0e8)' : 'none',
                    transition: 'background-color 0.2s ease'
                }
            },
                React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: '0.75rem' } },
                    React.createElement("span", {
                        className: "material-symbols-outlined",
                        style: {
                            color: '#7c3aed',
                            backgroundColor: isDark ? 'rgba(124, 58, 237, 0.25)' : '#ede9fe',
                            padding: '6px',
                            borderRadius: '8px',
                            fontSize: '1.25rem'
                        }
                    }, "account_tree"),
                    React.createElement("div", null,
                        React.createElement("h4", { style: { margin: 0, fontSize: '1rem', fontWeight: 700 } },
                            isFa ? 'گردش‌کار و تأییدیه‌های صفحات پروژه' : 'Project Pages Approval Workflows'
                        ),
                        React.createElement("p", { style: { margin: 0, fontSize: '0.78rem', color: '#648b74' } },
                            isFa ? 'تنظیم مراحل تأیید و گردش‌کارهای اختصاصی یا عمومی بخش‌های پروژه' : 'Configure dynamic approval stages and custom workflows for project tabs'
                        )
                    )
                ),
                React.createElement("span", {
                    className: "material-symbols-outlined",
                    style: { color: '#648b74', transform: expandedSections.workflows ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s ease' }
                }, "expand_more")
            ),

            // Accordion Body
            expandedSections.workflows && React.createElement("div", { style: { padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' } },
                React.createElement("div", { className: "table-responsive" },
                    React.createElement("table", { className: "users-table", style: { width: '100%', fontSize: '0.85rem' } },
                        React.createElement("thead", null, React.createElement("tr", null,
                            React.createElement("th", null, language === 'fa' ? 'ردیف' : '#'),
                            React.createElement("th", null, isFa ? 'عنوان بخش / صفحه' : 'Page / Section'),
                            React.createElement("th", { style: { textAlign: 'center' } }, isFa ? 'نیاز به گردش کار' : 'Requires Workflow'),
                            React.createElement("th", { style: { textAlign: 'center' } }, isFa ? 'نوع گردش کار' : 'Workflow Type'),
                            React.createElement("th", { style: { textAlign: 'center' } }, isFa ? 'پیکربندی مراحل' : 'Stages Config')
                        )),
                        React.createElement("tbody", null,
                            tabDefinitions.map((tab, idx) => {
                                const entityKey = tab.entityType;
                                const isWorkflowGlobal = !localTabWorkflows[tab.id];
                                const isCustom = !isWorkflowGlobal;
                                const isExpanded = expandedTabId === tab.id;
                                const stageCount = entityKey ? (localCustomWorkflowSettings[entityKey]?.length || 0) : 0;

                                return React.createElement(Fragment, { key: tab.id },
                                    React.createElement("tr", {
                                        style: {
                                            backgroundColor: isExpanded ? (isDark ? 'rgba(124, 58, 237, 0.15)' : '#faf5ff') : undefined,
                                            fontWeight: isExpanded ? 600 : undefined
                                        }
                                    },
                                        React.createElement("td", null, language === 'fa' ? toPersianDigits(idx + 1) : (idx + 1)),
                                        React.createElement("td", { style: { fontWeight: 600 } }, tab.name),
                                        React.createElement("td", { style: { textAlign: 'center' } },
                                            React.createElement("input", {
                                                type: "checkbox",
                                                checked: isCustom,
                                                onChange: () => handleToggleWorkflow(tab.id),
                                                style: { transform: 'scale(1.15)', cursor: 'pointer' },
                                                title: isFa ? 'فعال‌سازی گردش کار اختصاصی برای این پروژه' : 'Enable custom project workflow'
                                            })
                                        ),
                                        React.createElement("td", { style: { textAlign: 'center' } },
                                            isWorkflowGlobal ? (
                                                React.createElement("span", {
                                                    style: {
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '4px',
                                                        backgroundColor: isDark ? 'rgba(70, 229, 136, 0.25)' : '#e0ffed',
                                                        color: isDark ? '#c7fede' : '#30a360',
                                                        padding: '3px 8px',
                                                        borderRadius: '9999px',
                                                        fontSize: '0.75rem',
                                                        fontWeight: 600
                                                    }
                                                },
                                                    React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '0.9rem' } }, "public"),
                                                    isFa ? 'عمومی سیستم' : 'Global System'
                                                )
                                            ) : (
                                                React.createElement("span", {
                                                    style: {
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '4px',
                                                        backgroundColor: isDark ? 'rgba(217, 119, 6, 0.25)' : '#fef3c7',
                                                        color: isDark ? '#fef08a' : '#b45309',
                                                        padding: '3px 8px',
                                                        borderRadius: '9999px',
                                                        fontSize: '0.75rem',
                                                        fontWeight: 600
                                                    }
                                                },
                                                    React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '0.9rem' } }, "star"),
                                                    isFa ? `منحصربفرد پروژه (${toPersianDigits(stageCount)} مرحله)` : `Custom (${stageCount} stages)`
                                                )
                                            )
                                        ),
                                        React.createElement("td", { style: { textAlign: 'center' } },
                                            entityKey ? (
                                                React.createElement("button", {
                                                    type: "button",
                                                    onClick: () => {
                                                        if (isExpanded) {
                                                            setExpandedTabId(null);
                                                        } else {
                                                            setExpandedTabId(tab.id);
                                                            setActiveWorkflowEntity(entityKey);
                                                            if (isWorkflowGlobal && currentUser?.role === 'Admin') {
                                                                handleToggleWorkflow(tab.id, false);
                                                            }
                                                        }
                                                    },
                                                    style: {
                                                        backgroundColor: isExpanded ? '#7c3aed' : (isCustom ? (isDark ? 'rgba(124, 58, 237, 0.25)' : '#f3fff8') : (isDark ? 'rgba(255, 255, 255, 0.05)' : '#f8fcfa')),
                                                        color: isExpanded ? '#ffffff' : (isCustom ? (isDark ? '#ddd6fe' : '#6d28d9') : (isDark ? '#e2f0e8' : '#476955')),
                                                        border: isExpanded ? '1px solid #7c3aed' : (isCustom ? (isDark ? '1px solid #a78bfa' : '1px solid #c4b5fd') : (isDark ? '1px solid #476955' : '1px solid #cbe1d4')),
                                                        borderRadius: '6px',
                                                        padding: '0.3rem 0.65rem',
                                                        fontSize: '0.75rem',
                                                        fontWeight: 600,
                                                        cursor: 'pointer',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '4px'
                                                    }
                                                },
                                                    React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '0.9rem' } },
                                                        isExpanded ? "expand_less" : "tune"
                                                    ),
                                                    isExpanded ? (isFa ? 'بستن' : 'Close') : (isFa ? 'تنظیم مراحل' : 'Configure')
                                                )
                                            ) : '-'
                                        )
                                    ),
                                    isExpanded && entityKey && React.createElement("tr", {
                                        key: `${tab.id}-drawer`,
                                        className: "workflow-drawer-row"
                                    },
                                        React.createElement("td", {
                                            colSpan: 5,
                                            style: {
                                                padding: '1.25rem',
                                                backgroundColor: isDark ? 'rgba(124, 58, 237, 0.1)' : '#faf5ff',
                                                borderBottom: '2px solid #a855f7'
                                            }
                                        },
                                            React.createElement(DynamicWorkflowSettingsEditor, {
                                                settings: localCustomWorkflowSettings,
                                                onUpdateSettings: handleUpdateWorkflowSettings,
                                                users: users || [],
                                                language: language,
                                                isDark: isDark,
                                                activeEntityType: entityKey,
                                                hideEntityTabs: true,
                                                showHeaderBanner: true,
                                                onCloseDrawer: () => setExpandedTabId(null),
                                                projectContext: {
                                                    projectName: project.name,
                                                    pmName: pmUser?.name ? `${pmUser.name} (${pmUser.username})` : pmUser?.username,
                                                    ownerName: ownerUser?.name ? `${ownerUser.name} (${ownerUser.username})` : ownerUser?.username,
                                                    // The editor's wording: true = the tab follows the organisation's chain.
                                                    tabWorkflows: Object.fromEntries(tabDefinitions.map(tabDef => [tabDef.id, !localTabWorkflows[tabDef.id]])),
                                                    onToggleTabWorkflow: (tabKey, isCurrentlyCustom) => {
                                                        handleToggleWorkflow(tabKey, !isCurrentlyCustom);
                                                    }
                                                }
                                            })
                                        )
                                    )
                                );
                            })
                        )
                    )
                )
            )
        ),

        // ==========================================
        // SECTION 4: ذخیره اطلاعات عملکرد
        // ==========================================
        React.createElement("div", {
            className: "card shadow-sm",
            style: {
                borderRadius: '12px',
                border: '1px solid var(--border-color, #e2f0e8)',
                backgroundColor: 'var(--card-bg-color, #ffffff)',
                overflow: 'hidden'
            }
        },
            // Accordion Header
            React.createElement("div", {
                onClick: () => toggleSection('performance'),
                style: {
                    padding: '1rem 1.25rem',
                    cursor: 'pointer',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    backgroundColor: expandedSections.performance ? (isDark ? 'rgba(245, 158, 11, 0.15)' : '#fffbeb') : 'transparent',
                    borderBottom: expandedSections.performance ? '1px solid var(--border-color, #e2f0e8)' : 'none',
                    transition: 'background-color 0.2s ease'
                }
            },
                React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: '0.75rem' } },
                    React.createElement("span", {
                        className: "material-symbols-outlined",
                        style: {
                            color: '#f59e0b',
                            backgroundColor: isDark ? 'rgba(245, 158, 11, 0.25)' : '#fef3c7',
                            padding: '6px',
                            borderRadius: '8px',
                            fontSize: '1.25rem'
                        }
                    }, "save_as"),
                    React.createElement("div", null,
                        React.createElement("h4", { style: { margin: 0, fontSize: '1rem', fontWeight: 700 } },
                            isFa ? 'ذخیره اطلاعات عملکرد' : 'Performance Data Storage'
                        ),
                        React.createElement("p", { style: { margin: 0, fontSize: '0.78rem', color: '#648b74' } },
                            isFa ? 'ثبت خط مبنا (Baseline) و اسنپ‌شات‌های دوره‌ای از پیشرفت پروژه' : 'Record project baselines and historic progress snapshots'
                        )
                    )
                ),
                React.createElement("span", {
                    className: "material-symbols-outlined",
                    style: { color: '#648b74', transform: expandedSections.performance ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s ease' }
                }, "expand_more")
            ),

            // Accordion Body
            expandedSections.performance && !isProjectOperational(project) && React.createElement("div", { style: { padding: '1.25rem' }, role: 'status' },
                React.createElement("p", { style: { margin: 0, color: '#648b74', fontSize: '0.85rem' } }, isFa ? LOCKED_TAB_MESSAGE.fa : LOCKED_TAB_MESSAGE.en)),
            expandedSections.performance && isProjectOperational(project) && React.createElement("div", { style: { padding: '1.25rem' } },
                React.createElement("div", { className: "inline-form snapshot-form", style: { display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' } },
                    false ? (
                        React.createElement("select", {
                            value: snapshotName,
                            onChange: (e: ChangeEvent<HTMLSelectElement>) => setSnapshotName(e.target.value),
                            "aria-label": isFa ? 'انتخاب تاریخ نمودار S' : 'Select S-Curve Date',
                            style: {
                                minWidth: '220px',
                                flex: '1 1 200px',
                                padding: '0.45rem 0.75rem',
                                borderRadius: '6px',
                                border: '1px solid var(--border-color, #cbe1d4)',
                                backgroundColor: isDark ? '#1e3b2a' : '#ffffff',
                                color: 'var(--text-color, #1e3b2a)',
                                fontSize: '0.85rem'
                            }
                        },
                            React.createElement("option", { value: "" }, isFa ? '-- انتخاب تاریخ از نمودار S --' : '-- Select S-Curve Date --'),
                            sCurveDates.map(dateStr => React.createElement("option", { key: dateStr, value: dateStr }, dateStr))
                        )
                    ) : (
                        React.createElement("input", {
                            type: "text",
                            value: snapshotName,
                            onChange: (e: ChangeEvent<HTMLInputElement>) => setSnapshotName(e.target.value),
                            placeholder: t('snapshotName'),
                            "aria-label": t('snapshotName'),
                            style: { minWidth: '200px', flex: '1 1 200px' }
                        })
                    ),
                    React.createElement("select", {
                        value: snapshotType,
                        onChange: (e: ChangeEvent<HTMLSelectElement>) => {
                            const newType = e.target.value as any;
                            setSnapshotType(newType);
                            setSnapshotName(newType === 'Progress Information' ? formatDate(new Date(), language) : '');
                        }
                    },
                        React.createElement("option", { value: "Baseline" }, t('baseline')),
                        React.createElement("option", { value: "Progress Information" }, t('progressInfo'))
                    ),
                    React.createElement("button", { onClick: handleSaveSnapshotClick, className: "action-button" }, t('save'))
                ),
                React.createElement("h4", { style: { marginTop: '1.5rem', fontSize: '0.95rem' } }, t('savedSnapshots')),
                scheduleSnapshots.length === 0 ? React.createElement("p", { style: { color: '#648b74', fontSize: '0.85rem' } }, t('noSnapshotsSaved')) : (
                    React.createElement("div", { className: "table-responsive", style: { marginTop: '0.75rem' } },
                        React.createElement("table", { className: "users-table", style: { width: '100%', fontSize: '0.85rem' } },
                            React.createElement("thead", null, React.createElement("tr", null,
                                React.createElement("th", null, language === 'fa' ? 'ردیف' : '#'),
                                React.createElement("th", null, t('snapshotName')),
                                React.createElement("th", null, t('snapshotType')),
                                React.createElement("th", null, t('snapshotDate')),
                                React.createElement("th", null, t('actions'))
                            )),
                            React.createElement("tbody", null,
                                scheduleSnapshots.map((snapshot, idx) => (
                                    React.createElement("tr", { key: snapshot.id },
                                        React.createElement("td", null, language === 'fa' ? toPersianDigits(idx + 1) : (idx + 1)),
                                        React.createElement("td", { style: { fontWeight: 600 } },
                                            React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
                                                React.createElement("span", null, snapshot.name),
                                                snapshot.type === 'Progress Information' && snapshot.actualProgress !== undefined && React.createElement("span", {
                                                    style: {
                                                        fontSize: '0.75rem',
                                                        backgroundColor: 'rgba(239, 68, 68, 0.12)',
                                                        color: '#ef4444',
                                                        padding: '2px 6px',
                                                        borderRadius: '4px',
                                                        fontWeight: 700
                                                    }
                                                }, `${language === 'fa' ? `پیشرفت: ${toPersianDigits(snapshot.actualProgress)}٪` : `Progress: ${snapshot.actualProgress}%`}`)
                                            )
                                        ),
                                        React.createElement("td", null, t(snapshot.type === 'Baseline' ? 'baseline' : 'progressInfo')),
                                        React.createElement("td", null, formatDate(snapshot.date, language)),
                                        React.createElement("td", { className: "action-cell" },
                                            React.createElement("button", { onClick: () => onViewSnapshot(snapshot), className: "action-icon view", title: t('viewSnapshot') }, React.createElement("span", { className: "material-symbols-outlined" }, "visibility")),
                                            React.createElement("button", { onClick: () => onDeleteSnapshot(snapshot.id), className: "action-icon delete", title: t('delete') }, React.createElement("span", { className: "material-symbols-outlined" }, "delete"))
                                        )
                                    )
                                ))
                            )
                        )
                    )
                )
            )
        ),
        // What each project role may do in this project (shown only where project roles are on).
        // Roles are assigned in a project that exists.
        !isReadOnly && hasId && React.createElement(ProjectAccessPanel, { projectId: project.id })
    );
};
