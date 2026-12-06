import { appAlert, appConfirm } from '../tmpb/utils/appDialog';
import React, { useState, useMemo, useEffect, useContext, useCallback, ChangeEvent, FormEvent, ReactElement, Fragment, useRef } from 'react';
import { LocalizationContext, ThemeContext } from '../context';
import { User, Project, ProjectRisk, ProjectStakeholder, getStakeholderStrategy, ProjectStatusUpdate, ProjectDelayReason, ProjectDocument, ProjectActivity, KanbanTask, ProgressUpdate, TranslationKey, KanbanStatus, ActionItem, WorkStatus, PlannedProgressType, ScheduleSnapshot, TaskPriority, WorkflowEntityType, RiskProbabilityImpactDefinitions, RiskLevelThresholdDefinition, DEFAULT_RISK_DEFINITIONS, StakeholderStrategies, DEFAULT_STAKEHOLDER_STRATEGIES, Calendar, ProjectApprovalRecord, ProjectContractPermissions, ProjectInvoicePermissions, ProjectContract, ProjectInvoice } from '../types';
import { pickCalendar, getISODateString, calculateScheduleTreeAndProgress, formatDate, formatDateTime, toPersianDigits, exportDashboardToLandscapePdf } from '../utils';
import { ActivityDetailsModal, GanttChartModal, WBSModal, ProgressChartModal, KanbanTaskModal, KanbanHistoryModal, TabItemHistoryModal, ApprovalCommentModal, ActionModal, AgileProgressChartModal } from './Modals';
import { ProgressBar } from './Indicators';
import { SchedulePublishModal } from './SchedulePublishModal';
import type { BackendSchedulePublication, BackendActivityState } from '../services/backend/planning';
import { ProgressReportStatusButton, latestReportsByActivity } from './approvalStatus/ProgressReportStatus';
import { ActivityStatusBadge, UnsentChangesMarker, ChildrenSummary } from './ActivityStatusBadge';
import { MsProjectImportModal } from './MsProjectImportModal';
import { MsProjectExportModal } from './MsProjectExportModal';
import { createPortal } from 'react-dom';
import { useProjects } from '../directory/ProjectsContext';
import { toUiPlan } from '../services/backend/planningMappers';
import { addActivity as addWorkingActivity, applyChangeSet, buildChangeSet, createWorkingCopy, isDirty as isWorkingCopyDirty, mergeProgress, recalculate, removeActivity as removeWorkingActivity } from '../services/schedule/scheduleWorkingCopy';
import type { WorkingCopy } from '../services/schedule/scheduleWorkingCopy';
import { applyUiEdit, EDITABLE_FIELDS } from '../services/schedule/uiEdits';
export { ProjectContractsTab, ProjectInvoicesTab, ContractModal, InvoiceModal } from './ProjectContractInvoicesTabs';
export { ProjectSettingsTab } from './ProjectSettingsTab';

const EYE_LEVEL: Record<string, [string, string]> = { low: ['کم', 'Low'], medium: ['متوسط', 'Medium'], high: ['زیاد', 'High'] };
/** An eye button beside the row actions: a read-only overview of the row's content (shown even to people who cannot edit). */
const ItemEye = ({ kind, item, users = [] }: { kind: string; item: any; users?: User[] }): ReactElement => {
    const { language, t } = useContext(LocalizationContext);
    const fa = language === 'fa';
    const [open, setOpen] = useState(false);
    const lvl = (v?: string) => v ? (EYE_LEVEL[String(v).toLowerCase()]?.[fa ? 0 : 1] ?? v) : v;
    const who = (id?: any) => { if (id === undefined || id === null || id === '') return undefined; const u = users.find(x => String(x.id) === String(id)); return u ? u.name : String(id); };
    const whoFull = (id?: any) => { if (id === undefined || id === null || id === '') return undefined; const u = users.find(x => String(x.id) === String(id)); return u ? (u.name ? `${u.name} (${u.username})` : u.username) : undefined; };
    const day = (d?: string) => d ? formatDate(d, language) : d;
    const docTypes: Record<string, TranslationKey> = { Report: 'report', Letter: 'letter', 'Meeting Minutes': 'meetingMinutes', Other: 'other' };
    const approval = item.isDraft ? (fa ? 'پیش‌نویس' : 'Draft') : item.isRejected ? (fa ? 'عدم تایید' : 'Rejected') : item.isApproved ? (fa ? 'تأیید شده' : 'Approved') : (fa ? 'در انتظار تأیید' : 'Pending approval');
    const common: [string, any][] = [[fa ? 'ثبت‌کننده' : 'Submitted by', who(item.submittedBy)], [fa ? 'وضعیت تأیید' : 'Approval status', approval], [fa ? 'تأییدکننده' : 'Approver', item.isDraft ? undefined : whoFull(item.isApproved === false && !item.isRejected ? item.currentApproverId : item.approvalHistory?.slice().reverse().find((h: any) => h.action !== 'Submitted')?.actorId)]];
    const spec: Record<string, { title: string; rows: [string, any][] }> = {
        risk: { title: fa ? 'مشاهده‌ی ریسک' : 'View risk', rows: [[fa ? 'شرح ریسک' : 'Description', item.description], [fa ? 'احتمال' : 'Probability', lvl(item.probability)], [fa ? 'اثر' : 'Impact', lvl(item.impact)], [fa ? 'برنامه پاسخ' : 'Response plan', item.responsePlan], [fa ? 'مسئول' : 'Assigned to', who(item.assignedTo)]] },
        sh: { title: fa ? 'مشاهده‌ی ذینفع' : 'View stakeholder', rows: [[fa ? 'نام' : 'Name', item.name], [fa ? 'قدرت' : 'Power', lvl(item.power)], [fa ? 'علاقه' : 'Interest', lvl(item.interest)], [fa ? 'استراتژی' : 'Strategy', item.strategy], [fa ? 'نیازمندی‌ها' : 'Requirements', item.requirements]] },
        update: { title: fa ? 'مشاهده‌ی گزارش وضعیت' : 'View status update', rows: [[fa ? 'تاریخ' : 'Date', day(item.date)], [fa ? 'شرح' : 'Description', item.description]] },
        reason: { title: fa ? 'مشاهده‌ی علت تأخیر' : 'View delay reason', rows: [[fa ? 'تاریخ' : 'Date', day(item.date)], [fa ? 'شرح' : 'Description', item.description]] },
        doc: { title: fa ? 'مشاهده‌ی سند' : 'View document', rows: [[fa ? 'نام' : 'Name', item.name], [fa ? 'نوع' : 'Type', docTypes[item.type] ? t(docTypes[item.type]) : item.type], [fa ? 'تاریخ' : 'Date', day(item.date)], [fa ? 'فایل' : 'File', item.fileName], [fa ? 'شرح' : 'Description', item.description]] },
    };
    const sp = spec[kind];
    const rows = [...(sp?.rows ?? []), ...common].filter(([, v]) => v !== undefined && v !== null && String(v) !== '');
    return React.createElement(Fragment, null,
        React.createElement("button", { type: "button", onClick: () => setOpen(true), className: "action-icon", title: fa ? 'مشاهده' : 'View', "aria-label": fa ? 'مشاهده' : 'View' } as React.HTMLAttributes<HTMLButtonElement>, React.createElement("span", { className: "material-symbols-outlined" }, "visibility")),
        open && createPortal(React.createElement("div", { onClick: () => setOpen(false), style: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100001 } },
            React.createElement("div", { onClick: (e: React.MouseEvent) => e.stopPropagation(), dir: fa ? 'rtl' : 'ltr', style: { background: 'var(--card-bg, #fff)', color: 'var(--text-color, #111)', borderRadius: 12, padding: '1.25rem', width: 'min(520px, 92vw)', maxHeight: '80vh', overflow: 'auto', boxShadow: '0 10px 30px rgba(0,0,0,0.3)' } },
                React.createElement("h3", { style: { margin: '0 0 1rem' } }, sp?.title),
                rows.map(([k, v], i) => React.createElement("div", { key: i, style: { marginBottom: '0.75rem' } }, React.createElement("div", { style: { fontSize: '0.8rem', opacity: 0.7 } }, k), React.createElement("div", { style: { whiteSpace: 'pre-wrap' } }, String(v)))),
                React.createElement("div", { style: { textAlign: 'end', marginTop: '1rem' } }, React.createElement("button", { type: "button", onClick: () => setOpen(false), className: "btn btn-secondary" }, fa ? 'بستن' : 'Close')))), document.body));
};

export const ProjectActionsTab = ({ projectId, actions, users, onNavigate, isReadOnly = false }: {
    projectId: string;
    actions: ActionItem[];
    users: User[];
    onNavigate: (page: string, context: any) => void;
    isReadOnly?: boolean;
}): ReactElement => {
    const { t, language } = useContext(LocalizationContext);
    const relatedActions = useMemo(() => actions.filter(a => a.projectId === projectId), [actions, projectId]);
    const workStatusTranslations: Record<WorkStatus, TranslationKey> = { 'Planning': 'planning', 'In Progress': 'inProgress', 'On Hold': 'onHold', 'Completed': 'completed' };
    return React.createElement("div", null, !isReadOnly && React.createElement("h4", null, t('relatedActions')), relatedActions.length === 0
        ? React.createElement("p", { style: { marginTop: '1rem' } }, t('noActionsAssigned'))
        : React.createElement("div", { className: "table-responsive" }, React.createElement("table", { className: "users-table" }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", null, language === 'fa' ? 'ردیف' : '#'), React.createElement("th", null, t('actionTitleColumn')), React.createElement("th", null, t('responsiblePerson')), React.createElement("th", null, t('status')), React.createElement("th", null, t('endDate')), !isReadOnly && React.createElement("th", null, t('actions')))), React.createElement("tbody", null, relatedActions.map((action, index) => {
            const responsibleUser = users.find(u => u.id === action.responsibleUserId);
            return React.createElement("tr", { key: action.id }, React.createElement("td", null, language === 'fa' ? toPersianDigits(index + 1) : index + 1), React.createElement("td", null, action.title), React.createElement("td", null, responsibleUser?.username || 'N/A'), React.createElement("td", null, t(workStatusTranslations[action.status])), React.createElement("td", null, formatDate(action.endDate, language)), !isReadOnly && React.createElement("td", { className: "action-cell" }, React.createElement("button", {
                onClick: () => onNavigate('define_action', { action }),
                className: "action-icon edit",
                "aria-label": t('edit')
            }, React.createElement("span", { className: "material-symbols-outlined" }, "edit"))));
        })))));
};
export const ProjectTeamTab = ({ allUsers, teamMemberIds, onSaveTeam, isReadOnly = false }: {
    allUsers: User[];
    teamMemberIds: number[];
    onSaveTeam: (ids: number[]) => void;
    isReadOnly?: boolean;
}): ReactElement => {
    const { t, language } = useContext(LocalizationContext);
    const [localTeamIds, setLocalTeamIds] = useState(teamMemberIds);
    useEffect(() => {
        setLocalTeamIds(teamMemberIds);
    }, [teamMemberIds]);
    const teamMembers = useMemo(() => allUsers.filter(u => localTeamIds.includes(u.id)), [allUsers, localTeamIds]);
    const availableUsers = useMemo(() => allUsers.filter(u => !localTeamIds.includes(u.id) && u.isActive), [allUsers, localTeamIds]);
    const addUserToTeam = (userId: number) => {
        if (!localTeamIds.includes(userId)) {
            const next = [...localTeamIds, userId];
            setLocalTeamIds(next);
            onSaveTeam(next);
        }
    };
    const removeUserFromTeam = (userId: number) => {
        const next = localTeamIds.filter(id => id !== userId);
        setLocalTeamIds(next);
        onSaveTeam(next);
    };
    if (isReadOnly) {
        return React.createElement("div", { className: "table-responsive" }, React.createElement("table", { className: "users-table" }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", null, language === 'fa' ? 'ردیف' : '#'), React.createElement("th", null, t('username')), React.createElement("th", null, t('role')))), React.createElement("tbody", null, teamMembers.length > 0
            ? teamMembers.map((user, index) => (React.createElement("tr", { key: user.id }, React.createElement("td", null, language === 'fa' ? toPersianDigits(index + 1) : index + 1), React.createElement("td", null, user.username), React.createElement("td", null, t(user.role === 'Admin' ? 'admin' : user.role === 'Project Manager' ? 'projectManagerRole' : 'projectTeamRole')))))
            : React.createElement("tr", null, React.createElement("td", { colSpan: 3, style: { textAlign: 'center' } }, t('noTeamMembers'))))));
    }
    return (React.createElement(Fragment, null, React.createElement("div", { className: "tab-section-header", style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.75rem' } }, React.createElement("h4", { style: { margin: 0 } }, language === 'fa' ? 'مدیریت و تخصیص اعضای تیم پروژه' : t('projectTeam'))), React.createElement("div", { className: "team-management-grid" }, React.createElement("div", { className: "team-list-container" }, React.createElement("h4", null, t('availableUsers')), React.createElement("ul", { className: "team-list" }, availableUsers.map(user => (React.createElement("li", { key: user.id }, React.createElement("span", null, `${user.username} (${t(user.role === 'Admin' ? 'admin' : user.role === 'Project Manager' ? 'projectManagerRole' : 'projectTeamRole')})`), React.createElement("button", { onClick: () => addUserToTeam(user.id), className: "add-team-member-btn", "aria-label": t('addUserToTeam', { user: user.username }) }, React.createElement("span", { className: "material-symbols-outlined" }, "add_circle"))))))), React.createElement("div", { className: "team-list-container" }, React.createElement("h4", null, t('projectTeamMembers')), React.createElement("ul", { className: "team-list" }, teamMembers.length > 0
        ? teamMembers.map(user => (React.createElement("li", { key: user.id }, React.createElement("span", null, `${user.username} (${t(user.role === 'Admin' ? 'admin' : user.role === 'Project Manager' ? 'projectManagerRole' : 'projectTeamRole')})`), React.createElement("button", { onClick: () => removeUserFromTeam(user.id), className: "action-icon remove-team-member-btn", "aria-label": t('removeUserFromTeam', { user: user.username }) }, React.createElement("span", { className: "material-symbols-outlined" }, "remove_circle")))))
        : React.createElement("li", { className: "empty-list-item" }, t('noTeamMembers')))))));
};
export const RiskLevelBadge = ({ level, isFa }: {
    level: string;
    isFa: boolean;
}) => {
    const norm = String(level || 'Medium').toLowerCase();
    let config = {
        bg: '#fef3c7',
        color: '#b45309',
        border: '#fde68a',
        icon: 'drag_handle',
        labelFa: 'متوسط',
        labelEn: 'Medium'
    };
    if (norm === 'high' || norm.includes('زیاد') || norm.includes('بالا')) {
        config = {
            bg: '#fee2e2',
            color: '#b91c1c',
            border: '#fca5a5',
            icon: 'warning',
            labelFa: 'بالا',
            labelEn: 'High'
        };
    }
    else if (norm === 'low' || norm.includes('کم') || norm.includes('پایین')) {
        config = {
            bg: '#dcfce7',
            color: '#15803d',
            border: '#86efac',
            icon: 'arrow_downward',
            labelFa: 'پایین',
            labelEn: 'Low'
        };
    }
    return (React.createElement("span", {
        className: "risk-level-badge risk-tag",
        style: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.3rem',
            padding: '3px 10px',
            borderRadius: '20px',
            fontSize: '0.78rem',
            fontWeight: 700,
            backgroundColor: config.bg,
            color: config.color,
            border: `1px solid ${config.border}`,
            whiteSpace: 'nowrap',
            boxShadow: '0 1px 2px rgba(0,0,0,0.05)'
        }
    }, React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '0.95rem', lineHeight: 1 } }, config.icon), React.createElement("span", null, isFa ? config.labelFa : config.labelEn)));
};
export type RiskCellColor = 'red' | 'yellow' | 'green';
export const INITIAL_RISK_MATRIX_COLORS: Record<string, RiskCellColor> = {
    'Low-Low': 'green',
    'Low-Medium': 'green',
    'Medium-Low': 'green',
    'Low-High': 'yellow',
    'Medium-Medium': 'yellow',
    'High-Low': 'yellow',
    'Medium-High': 'red',
    'High-Medium': 'red',
    'High-High': 'red'
};
export const normalizeRiskLevel = (val?: string): 'Low' | 'Medium' | 'High' => {
    if (!val)
        return 'Medium';
    const s = String(val).toLowerCase().trim();
    if (s.includes('high') || s.includes('زیاد') || s.includes('بالا'))
        return 'High';
    if (s.includes('low') || s.includes('کم') || s.includes('پایین'))
        return 'Low';
    return 'Medium';
};
export const RiskProbabilityImpactMatrix = ({ risks = [], language, cellColors, onCellClick, onResetAllToRed, selectedFilter, onSelectFilter, matrixClickMode = 'color', onSetMatrixClickMode }: {
    risks: ProjectRisk[];
    language: string;
    cellColors: Record<string, RiskCellColor>;
    onCellClick: (prob: 'Low' | 'Medium' | 'High', impact: 'Low' | 'Medium' | 'High') => void;
    onResetAllToRed: () => void;
    selectedFilter?: {
        probability: 'Low' | 'Medium' | 'High';
        impact: 'Low' | 'Medium' | 'High';
    } | null;
    onSelectFilter?: (filter: {
        probability: 'Low' | 'Medium' | 'High';
        impact: 'Low' | 'Medium' | 'High';
    } | null) => void;
    matrixClickMode?: 'color' | 'filter';
    onSetMatrixClickMode?: (mode: 'color' | 'filter') => void;
}): ReactElement => {
    const isFa = language === 'fa';
    const probList: ('Low' | 'Medium' | 'High')[] = ['Low', 'Medium', 'High'];
    const impactList: ('High' | 'Medium' | 'Low')[] = ['High', 'Medium', 'Low'];
    const probLabels: Record<'Low' | 'Medium' | 'High', string> = {
        Low: isFa ? 'کم' : 'Low',
        Medium: isFa ? 'متوسط' : 'Medium',
        High: isFa ? 'زیاد' : 'High'
    };
    const impactLabels: Record<'High' | 'Medium' | 'Low', string> = {
        High: isFa ? 'زیاد' : 'High',
        Medium: isFa ? 'متوسط' : 'Medium',
        Low: isFa ? 'کم' : 'Low'
    };
    return React.createElement("div", { className: "risk-matrix-card" }, React.createElement("div", { className: "risk-matrix-header" }, React.createElement("h5", { className: "risk-matrix-title" }, React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '1.25rem', color: '#25eb77' } }, "grid_view"), React.createElement("span", null, isFa ? 'ماتریس احتمال و اثر ریسک' : 'Risk Probability & Impact Matrix')), React.createElement("button", {
        type: "button",
        className: "risk-matrix-reset-btn",
        onClick: onResetAllToRed,
        title: isFa ? 'بازنشانی به رنگ‌های پیش‌فرض' : 'Reset to default colors'
    }, React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '0.9rem' } }, "restart_alt"), React.createElement("span", null, isFa ? 'پیش‌فرض' : 'Default'))),
    // Mode Switch
    React.createElement("div", {
        style: {
            display: 'flex',
            justifyContent: 'flex-end',
            alignItems: 'center',
            padding: '0.5rem 1rem',
            backgroundColor: 'var(--card-bg-color, #f8fcfa)',
            borderBottom: '1px solid var(--border-color, #e2f0e8)',
            flexWrap: 'wrap',
            gap: '0.5rem',
            fontSize: '0.8rem'
        }
    }, React.createElement("div", { className: "risk-def-switch-tabs" }, React.createElement("button", {
        type: "button",
        className: `risk-def-tab-btn ${matrixClickMode === 'color' ? 'active' : ''}`,
        onClick: () => {
            onSetMatrixClickMode?.('color');
            onSelectFilter?.(null);
        }
    }, React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '0.9rem' } }, "palette"), React.createElement("span", null, isFa ? 'تغییر رنگ سلول' : 'Change Color')), React.createElement("button", {
        type: "button",
        className: `risk-def-tab-btn ${matrixClickMode === 'filter' ? 'active' : ''}`,
        onClick: () => onSetMatrixClickMode?.('filter')
    }, React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '0.9rem' } }, "filter_alt"), React.createElement("span", null, isFa ? 'فیلتر گرید ریسک' : 'Filter Grid')))), React.createElement("div", { className: "risk-matrix-grid-wrapper" },
    /* Vertical Axis (Impact / اثر) */
    React.createElement("div", { className: "risk-matrix-y-axis" }, React.createElement("span", { className: "risk-matrix-axis-title-v" }, isFa ? 'اثر (Impact) ↑' : 'Impact (اثر) ↑')), React.createElement("div", { className: "risk-matrix-table-container" }, React.createElement("table", { className: "risk-matrix-grid" }, React.createElement("tbody", null,
    /* 3 rows for Impact (High, Medium, Low) */
    impactList.map(impact => React.createElement("tr", { key: impact }, React.createElement("th", { className: "row-label" }, impactLabels[impact]), probList.map(prob => {
        const key = `${prob}-${impact}`;
        const color = cellColors[key] || 'red';
        const matchingRisks = risks.filter(r => normalizeRiskLevel(r.probability) === prob &&
            normalizeRiskLevel(r.impact) === impact);
        const count = matchingRisks.length;
        const isFilterActive = matrixClickMode === 'filter' && selectedFilter && selectedFilter.probability === prob && selectedFilter.impact === impact;
        const tooltip = matrixClickMode === 'color'
            ? (isFa
                ? `احتمال: ${probLabels[prob]} | اثر: ${impactLabels[impact]} | تعداد ریسک‌ها: ${toPersianDigits(count)} مورد (کلیک برای تغییر رنگ به ${color === 'red' ? 'زرد' : color === 'yellow' ? 'سبز' : 'قرمز'})`
                : `Probability: ${probLabels[prob]} | Impact: ${impactLabels[impact]} | Risks: ${count} (Click to change color)`)
            : (isFa
                ? `احتمال: ${probLabels[prob]} | اثر: ${impactLabels[impact]} | تعداد ریسک‌ها: ${toPersianDigits(count)} مورد (کلیک برای ${isFilterActive ? 'لغو فیلتر' : 'فیلتر گرید'})`
                : `Probability: ${probLabels[prob]} | Impact: ${impactLabels[impact]} | Risks: ${count} (Click to filter)`);
        return React.createElement("td", {
            key: key,
            className: `risk-matrix-cell cell-color-${color} ${isFilterActive ? 'cell-selected' : ''}`,
            onClick: () => {
                if (matrixClickMode === 'color') {
                    onCellClick(prob, impact);
                }
                else {
                    if (isFilterActive) {
                        onSelectFilter?.(null);
                    }
                    else {
                        onSelectFilter?.({ probability: prob, impact: impact });
                    }
                }
            },
            title: tooltip
        }, React.createElement("div", { className: "risk-matrix-cell-content" },
        /* Blue circle displaying the count of corresponding risks */
        React.createElement("div", { className: "risk-matrix-count-circle" }, isFa ? toPersianDigits(count) : count)));
    }))),
    /* Probability Labels Row at the BOTTOM of the matrix */
    React.createElement("tr", { className: "risk-matrix-prob-label-row" }, React.createElement("th", { className: "corner-empty-cell" }), probList.map(prob => React.createElement("th", { key: prob, className: "prob-col-label" }, probLabels[prob]))))),
    /* Horizontal Axis Title (Probability / احتمال) at the very bottom */
    React.createElement("div", { className: "risk-matrix-axis-title-h" }, isFa ? '← احتمال (Probability) →' : '← Probability (احتمال) →'))),
    /* Matrix Legend */
    React.createElement("div", { className: "risk-matrix-legend" }, React.createElement("div", { className: "risk-matrix-legend-item" }, React.createElement("span", { className: "risk-matrix-legend-dot dot-blue" }), React.createElement("span", null, isFa ? 'تعداد ریسک در سلول' : 'Risk Count')), React.createElement("div", { className: "risk-matrix-legend-item" }, React.createElement("span", { className: "risk-matrix-legend-dot dot-red" }), React.createElement("span", null, isFa ? 'قرمز' : 'Red')), React.createElement("div", { className: "risk-matrix-legend-item" }, React.createElement("span", { className: "risk-matrix-legend-dot dot-yellow" }), React.createElement("span", null, isFa ? 'زرد' : 'Yellow')), React.createElement("div", { className: "risk-matrix-legend-item" }, React.createElement("span", { className: "risk-matrix-legend-dot dot-green" }), React.createElement("span", null, isFa ? 'سبز' : 'Green'))));
};
export const RiskDefinitionsCard = ({ definitions, onSaveDefinitions, language, isReadOnly = false }: {
    definitions?: RiskProbabilityImpactDefinitions;
    onSaveDefinitions?: (defs: RiskProbabilityImpactDefinitions) => void;
    language: string;
    isReadOnly?: boolean;
}): ReactElement => {
    const isFa = language === 'fa';
    const [activeType, setActiveType] = useState<'probability' | 'impact'>('probability');
    const [isEditing, setIsEditing] = useState(false);
    const [localDefs, setLocalDefs] = useState<RiskProbabilityImpactDefinitions>(definitions || DEFAULT_RISK_DEFINITIONS);
    useEffect(() => {
        if (definitions) {
            setLocalDefs(definitions);
        }
    }, [definitions]);
    const currentTypeDefs = localDefs[activeType] || DEFAULT_RISK_DEFINITIONS[activeType];
    const handleThresholdChange = (level: 'high' | 'medium' | 'low', field: keyof RiskLevelThresholdDefinition, value: string) => {
        setLocalDefs(prev => ({
            ...prev,
            [activeType]: {
                ...prev[activeType],
                [level]: {
                    ...prev[activeType][level],
                    [field]: value
                }
            }
        }));
    };
    const handleSave = () => {
        onSaveDefinitions?.(localDefs);
        setIsEditing(false);
    };
    const handleCancel = () => {
        setLocalDefs(definitions || DEFAULT_RISK_DEFINITIONS);
        setIsEditing(false);
    };
    const handleResetDefaults = async () => {
        if (await appConfirm(isFa ? 'آیا مایل به بازنشانی مقادیر به پیش‌فرض (بالای ۶۰٪، ۳۰-۶۰٪، کمتر از ۳۰٪) هستید؟' : 'Reset definitions to defaults?')) {
            setLocalDefs(DEFAULT_RISK_DEFINITIONS);
            onSaveDefinitions?.(DEFAULT_RISK_DEFINITIONS);
            setIsEditing(false);
        }
    };
    const levels: ('high' | 'medium' | 'low')[] = ['high', 'medium', 'low'];
    const getLevelBadge = (lvl: 'high' | 'medium' | 'low') => {
        const labels: Record<'high' | 'medium' | 'low', {
            fa: string;
            en: string;
            cls: string;
        }> = {
            high: { fa: 'زیاد (High)', en: 'High', cls: 'badge-high' },
            medium: { fa: 'متوسط (Medium)', en: 'Medium', cls: 'badge-medium' },
            low: { fa: 'کم (Low)', en: 'Low', cls: 'badge-low' }
        };
        const item = labels[lvl];
        return React.createElement("span", { className: `risk-def-level-badge ${item.cls}` }, isFa ? item.fa : item.en);
    };
    return React.createElement("div", { className: "risk-definitions-card" }, React.createElement("div", { className: "risk-def-header" }, React.createElement("h5", { className: "risk-def-title" }, React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '1.25rem', color: '#02c754' } }, "tune"), React.createElement("span", null, isFa ? 'جدول تعاریف احتمال و اثر' : 'Probability & Impact Definitions')), React.createElement("div", { className: "risk-def-actions" }, React.createElement("div", { className: "risk-def-switch-tabs" }, React.createElement("button", {
        type: "button",
        className: `risk-def-tab-btn ${activeType === 'probability' ? 'active' : ''}`,
        onClick: () => setActiveType('probability')
    }, React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '1rem' } }, "percent"), React.createElement("span", null, isFa ? 'احتمال (Probability)' : 'Probability')), React.createElement("button", {
        type: "button",
        className: `risk-def-tab-btn ${activeType === 'impact' ? 'active' : ''}`,
        onClick: () => setActiveType('impact')
    }, React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '1rem' } }, "bolt"), React.createElement("span", null, isFa ? 'اثر (Impact)' : 'Impact'))), !isReadOnly && onSaveDefinitions && (isEditing ? React.createElement(Fragment, null, React.createElement("button", { type: "button", className: "risk-def-btn primary", onClick: handleSave }, React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '0.9rem' } }, "save"), React.createElement("span", null, isFa ? 'ذخیره' : 'Save')), React.createElement("button", { type: "button", className: "risk-def-btn secondary", onClick: handleCancel }, React.createElement("span", null, isFa ? 'انصراف' : 'Cancel'))) : React.createElement(Fragment, null, React.createElement("button", { type: "button", className: "risk-def-btn secondary", onClick: () => setIsEditing(true) }, React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '0.9rem' } }, "edit"), React.createElement("span", null, isFa ? 'ویرایش تعاریف' : 'Edit')), React.createElement("button", { type: "button", className: "risk-def-btn reset", onClick: handleResetDefaults, title: isFa ? 'بازنشانی به مقادیر پیش‌فرض' : 'Reset to defaults' }, React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '0.9rem' } }, "restart_alt")))))), React.createElement("div", { style: { overflowX: 'auto' } }, React.createElement("table", { className: "risk-def-table" }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", { style: { width: '130px' } }, isFa ? 'سطح' : 'Level'), React.createElement("th", { style: { width: '140px' } }, isFa ? 'بازه درصد / مقدار' : 'Range / Value'), React.createElement("th", null, isFa ? 'شرح و معیار ارزیابی' : 'Description & Criteria'))), React.createElement("tbody", null, levels.map(lvl => {
        const item = currentTypeDefs[lvl];
        return React.createElement("tr", { key: lvl }, React.createElement("td", null, getLevelBadge(lvl)), React.createElement("td", null, isEditing ? React.createElement("input", {
            type: "text",
            className: "risk-def-input",
            value: item.range || '',
            placeholder: lvl === 'high' ? (isFa ? 'مثلاً > ۶۰٪' : '> 60%') : lvl === 'medium' ? (isFa ? 'مثلاً ۳۰٪ تا ۶۰٪' : '30% - 60%') : (isFa ? 'مثلاً < ۳۰٪' : '< 30%'),
            onChange: (e: ChangeEvent<HTMLInputElement>) => handleThresholdChange(lvl, 'range', e.target.value)
        }) : React.createElement("span", { className: "risk-def-range-text" }, isFa ? toPersianDigits(item.range) : item.range)), React.createElement("td", null, isEditing ? React.createElement("input", {
            type: "text",
            className: "risk-def-input",
            value: item.description || '',
            placeholder: isFa ? 'شرح معیار...' : 'Description...',
            onChange: (e: ChangeEvent<HTMLInputElement>) => handleThresholdChange(lvl, 'description', e.target.value)
        }) : React.createElement("span", { style: { color: 'var(--text-color, #335541)', lineHeight: 1.4 } }, item.description || '-')));
    })))));
};
export const ProjectRisksTab = ({ risks, users = [], onEdit, onDelete, isReadOnly = false, canEdit = true, canDelete = true, isPMOrAdmin = false, isManager = false, onApprove, onReject, onSubmit, currentUserId, requiresWorkflow = true, hideApprovalStatus = false, project, onUpdateRisks, onUpdateRiskDefinitions, onUpdateRiskMatrixColors, onSaveAction, calendars = [], projects = [], owningUnits = [], currentUser }: {
    risks: ProjectRisk[];
    users?: User[];
    onEdit: (risk: ProjectRisk) => void;
    onDelete: (id: string) => void;
    isReadOnly?: boolean;
    /** Whether this person may change / remove an item (project roles); true where that is not decided per person. */
    canEdit?: boolean;
    canDelete?: boolean;
    isPMOrAdmin?: boolean;
    /** Manager-level (ManageAll, the project's manager or owner): may decide items without being the named approver. */
    isManager?: boolean;
    onApprove?: (id: string, comment?: string) => void;
    /** Sends a saved draft for approval. */
    onSubmit?: (id: string) => void;
    onReject?: (id: string, comment?: string) => void;
    currentUserId?: string;
    requiresWorkflow?: boolean;
    hideApprovalStatus?: boolean;
    project?: Project;
    onUpdateRisks?: (newRisks: ProjectRisk[]) => void;
    onUpdateRiskDefinitions?: (definitions: RiskProbabilityImpactDefinitions) => void;
    onUpdateRiskMatrixColors?: (colors: Record<string, RiskCellColor>) => void;
    onSaveAction?: (action: ActionItem) => void;
    calendars?: Calendar[];
    projects?: Project[];
    owningUnits?: string[];
    currentUser?: User | null;
}): ReactElement => {
    const { t, language } = useContext(LocalizationContext);
    const isFa = language === 'fa';
    const [historyModalInfo, setHistoryModalInfo] = useState<{
        title: string;
        typeLabel: string;
        history?: any[];
        submittedBy?: number;
        isApproved?: boolean;
        isRejected?: boolean;
    } | null>(null);
    const [commentModalState, setCommentModalState] = useState<{
        id: string;
        status: 'Approved' | 'Rejected';
        title: string;
    } | null>(null);
    const [convertActionItem, setConvertActionItem] = useState<Partial<ActionItem> | null>(null);
    // Matrix cell colors state (Default: updated risk matrix colors)
    const [cellColors, setCellColors] = useState<Record<string, RiskCellColor>>(project?.riskMatrixColors || INITIAL_RISK_MATRIX_COLORS);
    // The colours are the project's own setting on the backend: follow it when it is read back.
    useEffect(() => {
        if (project?.riskMatrixColors)
            setCellColors(project.riskMatrixColors);
    }, [project?.riskMatrixColors]);
    const [selectedFilter, setSelectedFilter] = useState<{
        probability: 'Low' | 'Medium' | 'High';
        impact: 'Low' | 'Medium' | 'High';
    } | null>(null);
    const [matrixClickMode, setMatrixClickMode] = useState<'color' | 'filter'>('color');
    const [isMatrixSectionExpanded, setIsMatrixSectionExpanded] = useState(false);
    const probLabels: Record<'Low' | 'Medium' | 'High', string> = {
        Low: isFa ? 'کم' : 'Low',
        Medium: isFa ? 'متوسط' : 'Medium',
        High: isFa ? 'زیاد' : 'High'
    };
    const impactLabels: Record<'High' | 'Medium' | 'Low', string> = {
        High: isFa ? 'زیاد' : 'High',
        Medium: isFa ? 'متوسط' : 'Medium',
        Low: isFa ? 'کم' : 'Low'
    };
    const handleConvertToRiskAction = (risk: ProjectRisk) => {
        const assignedUser = users?.find(u => u.username === risk.assignedTo || u.name === risk.assignedTo);
        const assignedUserId = assignedUser ? assignedUser.id : (currentUser?.id || project?.projectManagerId || null);
        const actionData: Partial<ActionItem> = {
            title: risk.responsePlan || (isFa ? `برنامه پاسخ به ریسک: ${risk.description}` : `Risk Response: ${risk.description}`),
            description: isFa
                ? `برنامه پاسخ به ریسک: ${risk.responsePlan}\nشرح ریسک: ${risk.description}\nاحتمال: ${probLabels[normalizeRiskLevel(risk.probability)]} | اثر: ${impactLabels[normalizeRiskLevel(risk.impact)]}\nمسئول در ریسک: ${risk.assignedTo}`
                : `Risk Response: ${risk.responsePlan}\nRisk Description: ${risk.description}\nAssigned in Risk: ${risk.assignedTo}`,
            projectId: project?.id,
            responsibleUserId: assignedUserId,
            ownerUserId: currentUser?.id || project?.projectManagerId || null,
            calendarId: project?.calendarId || '1',
            owningUnit: project?.owningUnit || (owningUnits?.[0] || ''),
            startDate: project?.startDate || getISODateString(),
            endDate: project?.endDate || getISODateString(),
            status: 'Planning',
            sourceType: 'risk',
            sourceRiskId: risk.id,
            sourceInfo: {
                type: 'risk',
                projectName: project?.name,
                riskTitle: risk.description,
                riskPlan: risk.responsePlan
            },
            workflowType: 'risks'
        };
        setConvertActionItem(actionData);
    };
    const handleCellClick = (prob: 'Low' | 'Medium' | 'High', impact: 'Low' | 'Medium' | 'High') => {
        const key = `${prob}-${impact}`;
        const current = cellColors[key] || 'red';
        const next: RiskCellColor = current === 'red' ? 'yellow' : (current === 'yellow' ? 'green' : 'red');
        const updated = { ...cellColors, [key]: next };
        setCellColors(updated);
        if (!isReadOnly)
            onUpdateRiskMatrixColors?.(updated);
    };
    const handleResetAllToRed = () => {
        setCellColors(INITIAL_RISK_MATRIX_COLORS);
        setSelectedFilter(null);
        if (!isReadOnly)
            onUpdateRiskMatrixColors?.(INITIAL_RISK_MATRIX_COLORS);
    };
    const filteredRisks = useMemo(() => {
        if (!selectedFilter)
            return risks || [];
        return (risks || []).filter(r => normalizeRiskLevel(r.probability) === selectedFilter.probability &&
            normalizeRiskLevel(r.impact) === selectedFilter.impact);
    }, [risks, selectedFilter]);
    return (React.createElement("div", null, historyModalInfo && React.createElement(TabItemHistoryModal, {
        itemTitle: historyModalInfo.title,
        itemTypeLabel: historyModalInfo.typeLabel,
        approvalHistory: historyModalInfo.history,
        submittedBy: historyModalInfo.submittedBy,
        isApproved: historyModalInfo.isApproved,
        isRejected: historyModalInfo.isRejected,
        users: users || [],
        onClose: () => setHistoryModalInfo(null)
    }), commentModalState && React.createElement(ApprovalCommentModal, {
        title: `${language === 'fa' ? 'ثبت نظر و علت' : 'Review & Reason'} (${commentModalState.status === 'Approved' ? (language === 'fa' ? 'تایید' : 'Approve') : (language === 'fa' ? 'عدم تایید' : 'Reject')}) - ${language === 'fa' ? 'ریسک' : 'Risk'}`,
        initialComment: '',
        status: commentModalState.status,
        onSave: (comment, overrideStatus) => {
            const finalStatus = overrideStatus || commentModalState.status;
            if (finalStatus === 'Approved') {
                onApprove?.(commentModalState.id, comment);
            }
            else {
                onReject?.(commentModalState.id, comment);
            }
            setCommentModalState(null);
        },
        onClose: () => setCommentModalState(null)
    }), project && onUpdateRisks && null, convertActionItem && React.createElement(ActionModal, {
        initialAction: convertActionItem,
        users: users || [],
        calendars: calendars || [],
        projects: projects && projects.length > 0 ? projects : (project ? [project] : []),
        owningUnits: owningUnits || (project?.owningUnit ? [project.owningUnit] : []),
        currentUser: currentUser,
        isProjectLocked: true,
        onSave: (savedAction) => {
            onSaveAction?.(savedAction);
            setConvertActionItem(null);
        },
        onClose: () => setConvertActionItem(null)
    }), React.createElement("div", { className: "risk-tab-layout" },
    /* 1. Risk Register Table (Full Width on Top) */
    React.createElement("div", { className: "risk-table-section" }, !isReadOnly && React.createElement("div", { className: "tab-section-header", style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' } }, React.createElement("h4", { style: { margin: 0 } }, t('riskRegister')), project && onUpdateRisks && null), selectedFilter && React.createElement("div", { className: "risk-filter-active-banner" }, React.createElement("span", null, isFa
        ? `فیلتر فعال براساس ماتریس: احتمال «${probLabels[selectedFilter.probability]}» و اثر «${impactLabels[selectedFilter.impact]}» (${toPersianDigits(filteredRisks.length)} مورد)`
        : `Active Filter: Probability "${probLabels[selectedFilter.probability]}" & Impact "${impactLabels[selectedFilter.impact]}" (${filteredRisks.length} items)`), React.createElement("button", { type: "button", className: "risk-filter-clear-btn", onClick: () => setSelectedFilter(null) }, React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '1rem' } }, "close"), React.createElement("span", null, isFa ? 'حذف فیلتر و نمایش همه' : 'Clear Filter'))), React.createElement("table", { className: "tab-table font-compact-table", style: { fontSize: '0.8rem' } }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", null, language === 'fa' ? 'ردیف' : '#'), React.createElement("th", null, language === 'fa' ? 'عنوان ریسک' : t('riskDescription')), React.createElement("th", null, t('probability')), React.createElement("th", null, t('impact')), React.createElement("th", null, t('responsePlan')), React.createElement("th", null, t('assignedTo')), React.createElement("th", null, language === 'fa' ? 'ثبت‌کننده' : 'Submitter'), React.createElement("th", null, language === 'fa' ? 'تاییدکننده' : 'Approver'), !hideApprovalStatus && React.createElement("th", { style: { textAlign: 'center' } }, language === 'fa' ? 'وضعیت تایید' : 'Approval Status'), React.createElement("th", null, t('actions')))), React.createElement("tbody", null, filteredRisks.length > 0
        ? filteredRisks.map((risk, index) => {
            const isDraft = !!risk.isDraft;
            const isPending = risk.isApproved === false && !(risk as any).isRejected && !isDraft;
            const isRejected = risk.isApproved === false && !!(risk as any).isRejected;
            // While pending: whoever the step waits for. Once decided: who decided it (accepted without a chain: nobody).
            const effectiveApproverId = isPending ? (risk.currentApproverId ?? project?.projectManagerId) : risk.approvalHistory?.slice().reverse().find(h => h.action !== 'Submitted')?.actorId;
            const approverUser = users?.find(u => String(u.id) === String(effectiveApproverId));
            const approverDisplay = approverUser
                ? (approverUser.name ? `${approverUser.name} (${approverUser.username})` : approverUser.username)
                : '-';
            const isCurrentApprover = currentUserId && String(effectiveApproverId) === String(currentUserId);
            // The one who sent it never decides it (the backend refuses it too): no buttons for them.
            const canApproveThisRisk = (isManager || isCurrentApprover) && String(risk.submittedBy ?? '') !== String(currentUserId ?? '');
            // Dynamic Row Highlighting based on Probability & Impact matrix cell color
            const normProb = normalizeRiskLevel(risk.probability);
            const normImpact = normalizeRiskLevel(risk.impact);
            const cellKey = `${normProb}-${normImpact}`;
            const rowColor = cellColors[cellKey] || 'red';
            return React.createElement("tr", {
                key: risk.id,
                className: `risk-row risk-row-color-${rowColor}`
            }, React.createElement("td", null, language === 'fa' ? toPersianDigits(index + 1) : index + 1), React.createElement("td", null, risk.description), React.createElement("td", null, React.createElement(RiskLevelBadge, { level: risk.probability, isFa: language === 'fa' })), React.createElement("td", null, React.createElement(RiskLevelBadge, { level: risk.impact, isFa: language === 'fa' })), React.createElement("td", { style: { fontWeight: 500 } }, risk.responsePlan), React.createElement("td", null, risk.assignedTo), React.createElement("td", null, users?.find(u => String(u.id) === String(risk.submittedBy))?.username || '-'), React.createElement("td", null, approverDisplay), !hideApprovalStatus && React.createElement("td", { style: { textAlign: 'center' } }, isDraft && React.createElement("span", { className: "badge", style: { display: 'inline-block', fontSize: '0.75rem', padding: '4px 10px', borderRadius: '9999px', backgroundColor: '#e5e7eb', color: '#374151', fontWeight: 500, whiteSpace: 'nowrap' } }, language === 'fa' ? 'پیش‌نویس' : 'Draft'), isPending && React.createElement("span", { className: "badge badge-yellow", style: { display: 'inline-block', fontSize: '0.75rem', padding: '4px 10px', borderRadius: '9999px', backgroundColor: '#fef3c7', color: '#d97706', fontWeight: 500, whiteSpace: 'nowrap' } }, language === 'fa' ? 'در انتظار تایید' : 'Pending Approval'), isRejected && React.createElement("span", { className: "badge badge-red", style: { display: 'inline-block', fontSize: '0.75rem', padding: '4px 10px', borderRadius: '9999px', backgroundColor: '#fee2e2', color: '#dc2626', fontWeight: 500, whiteSpace: 'nowrap' } }, language === 'fa' ? 'عدم تایید' : 'Rejected'), (!isPending && !isRejected && !isDraft) && React.createElement("span", { className: "badge badge-green", style: { display: 'inline-block', fontSize: '0.75rem', padding: '4px 10px', borderRadius: '9999px', backgroundColor: '#dcfce7', color: '#15803d', fontWeight: 500, whiteSpace: 'nowrap' } }, language === 'fa' ? 'تایید شده' : 'Approved')), React.createElement("td", { className: "action-cell" }, React.createElement(ItemEye, { kind: "risk", item: risk as any, users: users as any }), React.createElement("button", {
                onClick: () => setHistoryModalInfo({
                    title: risk.description,
                    typeLabel: language === 'fa' ? 'ریسک' : 'Risk',
                    history: risk.approvalHistory,
                    submittedBy: risk.submittedBy,
                    isApproved: risk.isApproved,
                    isRejected: (risk as any).isRejected
                }),
                className: "action-icon history",
                title: t('history')
            }, React.createElement("span", { className: "material-symbols-outlined" }, "history")), !isReadOnly && isDraft && onSubmit && (!risk.submittedBy || risk.submittedBy === currentUserId) && React.createElement("button", { type: "button", onClick: () => onSubmit(risk.id), className: "action-icon", style: { color: 'var(--primary-color, #02c754)' }, title: language === 'fa' ? 'ارسال برای تأیید' : 'Submit for approval' }, React.createElement("span", { className: "material-symbols-outlined" }, "send")), !isReadOnly && isPending && canApproveThisRisk && onApprove && onReject && React.createElement(Fragment, null, React.createElement("button", { onClick: () => setCommentModalState({ id: risk.id, status: 'Approved', title: risk.description }), className: "action-icon edit", style: { color: 'green' }, title: language === 'fa' ? 'تایید' : 'Approve' }, React.createElement("span", { className: "material-symbols-outlined" }, "check")), React.createElement("button", { onClick: () => setCommentModalState({ id: risk.id, status: 'Rejected', title: risk.description }), className: "action-icon delete", style: { color: 'red' }, title: language === 'fa' ? 'عدم تایید' : 'Reject' }, React.createElement("span", { className: "material-symbols-outlined" }, "close"))), !isReadOnly && onSaveAction && React.createElement("button", {
                type: "button",
                onClick: () => handleConvertToRiskAction(risk),
                className: "action-icon",
                style: { color: 'var(--primary-color, #02c754)' },
                title: isFa ? 'تبدیل برنامه پاسخ به اقدام پروژه' : 'Convert Response Plan to Action Item'
            }, React.createElement("span", { className: "material-symbols-outlined" }, "add_task")), !isReadOnly && !isPending && ((!requiresWorkflow) || risk.isApproved || (currentUserId && risk.submittedBy === currentUserId) || isPMOrAdmin) && (isPMOrAdmin || !risk.submittedBy || risk.submittedBy === currentUserId) && React.createElement(Fragment, null, canEdit && React.createElement("button", { onClick: () => onEdit(risk), className: "action-icon edit", "aria-label": t('editRisk') }, React.createElement("span", { className: "material-symbols-outlined" }, "edit")), canDelete && React.createElement("button", { onClick: () => onDelete(risk.id), className: "action-icon delete", "aria-label": t('deleteRisk') }, React.createElement("span", { className: "material-symbols-outlined" }, "delete")))));
        })
        : React.createElement("tr", null, React.createElement("td", { colSpan: 9 + (hideApprovalStatus ? 0 : 1), style: { textAlign: 'center' } }, t('noRisksDefined')))))),
    /* 2. Collapsible Side-by-side Risk Matrix and Risk Definitions Card (Closed by default) */
    React.createElement("div", {
        style: {
            marginTop: '1.5rem',
            borderRadius: '12px',
            border: '1px solid var(--border-color, #e2f0e8)',
            backgroundColor: 'var(--card-bg-color, #ffffff)',
            overflow: 'hidden',
            boxShadow: '0 2px 8px rgba(0, 0, 0, 0.04)'
        }
    }, React.createElement("div", {
        onClick: () => setIsMatrixSectionExpanded(prev => !prev),
        style: {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0.9rem 1.25rem',
            cursor: 'pointer',
            backgroundColor: isMatrixSectionExpanded ? 'var(--hover-bg-color, rgba(37, 235, 119, 0.05))' : 'var(--card-bg-color, #ffffff)',
            borderBottom: isMatrixSectionExpanded ? '1px solid var(--border-color, #e2f0e8)' : 'none',
            userSelect: 'none',
            transition: 'background-color 0.2s ease'
        }
    }, React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: '0.6rem' } }, React.createElement("span", { className: "material-symbols-outlined", style: { color: '#25eb77', fontSize: '1.35rem' } }, "grid_view"), React.createElement("span", { style: { fontWeight: 700, fontSize: '0.92rem', color: 'var(--text-color, #1e3b2a)' } }, isFa ? 'ماتریس و جدول احتمال و اثر ریسک' : 'Risk Probability & Impact Matrix & Definitions'), React.createElement("span", {
        style: {
            fontSize: '0.72rem',
            padding: '2px 8px',
            borderRadius: '9999px',
            backgroundColor: isMatrixSectionExpanded ? '#dbfeea' : '#f1f9f4',
            color: isMatrixSectionExpanded ? '#1dd86b' : '#648b74',
            fontWeight: 600
        }
    }, isMatrixSectionExpanded ? (isFa ? 'باز' : 'Expanded') : (isFa ? 'بسته' : 'Collapsed'))), React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: '0.4rem', color: '#25eb77', fontSize: '0.82rem', fontWeight: 600 } }, React.createElement("span", null, isMatrixSectionExpanded ? (isFa ? 'بستن ماتریس و جدول' : 'Collapse') : (isFa ? 'نمایش ماتریس و جدول احتمال و اثر' : 'Show Matrix & Table')), React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '1.25rem' } }, isMatrixSectionExpanded ? 'expand_less' : 'expand_more'))), isMatrixSectionExpanded && React.createElement("div", { style: { padding: '1.25rem' } }, React.createElement("div", { className: "risk-tab-bottom-grid", style: { marginTop: 0 } }, React.createElement(RiskProbabilityImpactMatrix, {
        risks: risks || [],
        language: language,
        cellColors: cellColors,
        onCellClick: handleCellClick,
        onResetAllToRed: handleResetAllToRed,
        selectedFilter: selectedFilter,
        onSelectFilter: setSelectedFilter,
        matrixClickMode: matrixClickMode,
        onSetMatrixClickMode: setMatrixClickMode
    }), React.createElement(RiskDefinitionsCard, {
        definitions: project?.riskDefinitions,
        onSaveDefinitions: onUpdateRiskDefinitions,
        language: language,
        isReadOnly: isReadOnly || !isPMOrAdmin
    })))))));
};
export const StakeholderAnalysisMatrix = ({ stakeholders = [], language, strategies, selectedFilter, onSelectFilter }: {
    stakeholders: ProjectStakeholder[];
    language: string;
    strategies?: StakeholderStrategies;
    selectedFilter?: {
        power: 'Low' | 'High';
        interest: 'Low' | 'High';
    } | null;
    onSelectFilter?: (filter: {
        power: 'Low' | 'High';
        interest: 'Low' | 'High';
    } | null) => void;
}): ReactElement => {
    const isFa = language === 'fa';
    const totalCount = stakeholders.length;
    const powerList: ('High' | 'Low')[] = ['High', 'Low'];
    const interestList: ('Low' | 'High')[] = ['Low', 'High'];
    const powerLabels: Record<'High' | 'Low', string> = {
        High: isFa ? 'زیاد' : 'High',
        Low: isFa ? 'کم' : 'Low'
    };
    const interestLabels: Record<'Low' | 'High', string> = {
        Low: isFa ? 'کم' : 'Low',
        High: isFa ? 'زیاد' : 'High'
    };
    const effectiveStrategies = strategies || DEFAULT_STAKEHOLDER_STRATEGIES;
    return React.createElement("div", { className: "stakeholder-matrix-card" }, React.createElement("div", { className: "stakeholder-matrix-header" }, React.createElement("h5", { className: "stakeholder-matrix-title" }, React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '1.25rem', color: '#ea580c' } }, "group_work"), React.createElement("span", null, isFa ? 'ماتریس تحلیل ذینفعان (قدرت / علاقه)' : 'Stakeholder Analysis Matrix (Power / Interest)')), selectedFilter && React.createElement("button", {
        type: "button",
        className: "risk-matrix-reset-btn",
        onClick: () => onSelectFilter?.(null),
        title: isFa ? 'حذف فیلتر ماتریس' : 'Clear filter'
    }, React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '0.9rem' } }, "filter_alt_off"), React.createElement("span", null, isFa ? 'نمایش همه' : 'Show All'))), React.createElement("div", { className: "stakeholder-matrix-grid-wrapper" },
    /* Vertical Axis: Power (قدرت) */
    React.createElement("div", { className: "stakeholder-matrix-y-axis" }, React.createElement("span", { className: "stakeholder-matrix-axis-title-v" }, isFa ? 'قدرت (Power) ↑' : 'Power (قدرت) ↑')), React.createElement("div", { className: "stakeholder-matrix-table-container" }, React.createElement("table", { className: "stakeholder-matrix-grid" }, React.createElement("tbody", null,
    /* 2 Rows for Power: High (Row 1), Low (Row 2) */
    powerList.map(p => React.createElement("tr", { key: p }, React.createElement("th", { className: "row-label" }, powerLabels[p]), interestList.map(i => {
        const matchingStakeholders = stakeholders.filter(s => {
            const sp = s.power === 'Low' ? 'Low' : 'High';
            const si = s.interest === 'Low' ? 'Low' : 'High';
            return sp === p && si === i;
        });
        const count = matchingStakeholders.length;
        const pct = totalCount > 0 ? Math.round((count / totalCount) * 100) : 0;
        const strat = getStakeholderStrategy(p, i, language, effectiveStrategies);
        const isFilterActive = selectedFilter && selectedFilter.power === p && selectedFilter.interest === i;
        const level = (p === 'High' && i === 'High') ? 4 : (p === 'High' && i === 'Low') ? 3 : (p === 'Low' && i === 'High') ? 2 : 1;
        const tooltip = isFa
            ? `قدرت: ${powerLabels[p]} | علاقه: ${interestLabels[i]} | استراتژی: ${strat} | تعداد: ${toPersianDigits(count)} نفر (${toPersianDigits(pct)}٪)`
            : `Power: ${powerLabels[p]} | Interest: ${interestLabels[i]} | Strategy: ${strat} | Count: ${count} (${pct}%)`;
        return React.createElement("td", {
            key: `${p}-${i}`,
            className: `stakeholder-matrix-cell level-${level} ${isFilterActive ? 'cell-selected' : ''}`,
            onClick: () => {
                if (onSelectFilter) {
                    if (isFilterActive) {
                        onSelectFilter(null);
                    }
                    else {
                        onSelectFilter({ power: p, interest: i });
                    }
                }
            },
            title: tooltip
        }, React.createElement("div", { className: "stakeholder-matrix-cell-content" },
        /* Spectrum circle displaying stakeholder count */
        React.createElement("div", { className: "stakeholder-matrix-count-circle" }, isFa ? toPersianDigits(count) : count),
        /* Strategy Title in cell */
        React.createElement("span", { className: "stakeholder-matrix-cell-label" }, strat)));
    }))),
    /* Interest (علاقه) Columns at bottom of matrix: Low, High */
    React.createElement("tr", { className: "stakeholder-matrix-col-label-row" }, React.createElement("th", { className: "corner-empty-cell" }), interestList.map(i => React.createElement("th", { key: i, className: "col-label" }, interestLabels[i]))))),
    /* Horizontal Axis Title: Interest (علاقه) */
    React.createElement("div", { className: "stakeholder-matrix-axis-title-h" }, isFa ? '← علاقه (Interest) →' : '← Interest (علاقه) →'))));
};
export const StakeholderStrategiesCard = ({ strategies, onSaveStrategies, language, isReadOnly = false }: {
    strategies?: StakeholderStrategies;
    onSaveStrategies?: (strats: StakeholderStrategies) => void;
    language: string;
    isReadOnly?: boolean;
}): ReactElement => {
    const isFa = language === 'fa';
    const [isEditing, setIsEditing] = useState(false);
    const [localStrategies, setLocalStrategies] = useState<StakeholderStrategies>(strategies || DEFAULT_STAKEHOLDER_STRATEGIES);
    useEffect(() => {
        if (strategies) {
            setLocalStrategies(strategies);
        }
    }, [strategies]);
    const handleSave = () => {
        onSaveStrategies?.(localStrategies);
        setIsEditing(false);
    };
    const handleCancel = () => {
        setLocalStrategies(strategies || DEFAULT_STAKEHOLDER_STRATEGIES);
        setIsEditing(false);
    };
    const handleResetDefaults = async () => {
        if (await appConfirm(isFa ? 'آیا مایل به بازنشانی استراتژی‌ها به مقادیر پیش‌فرض هستید؟' : 'Reset strategies to defaults?')) {
            setLocalStrategies(DEFAULT_STAKEHOLDER_STRATEGIES);
            onSaveStrategies?.(DEFAULT_STAKEHOLDER_STRATEGIES);
            setIsEditing(false);
        }
    };
    const quadrantConfigs: {
        key: keyof StakeholderStrategies;
        power: 'High' | 'Low';
        interest: 'High' | 'Low';
        titleFa: string;
        titleEn: string;
        badgeCls: string;
    }[] = [
        {
            key: 'highPower_highInterest',
            power: 'High',
            interest: 'High',
            titleFa: 'قدرت زیاد / علاقه زیاد',
            titleEn: 'High Power / High Interest',
            badgeCls: 'stakeholder-strategy-closely'
        },
        {
            key: 'highPower_lowInterest',
            power: 'High',
            interest: 'Low',
            titleFa: 'قدرت زیاد / علاقه کم',
            titleEn: 'High Power / Low Interest',
            badgeCls: 'stakeholder-strategy-satisfied'
        },
        {
            key: 'lowPower_highInterest',
            power: 'Low',
            interest: 'High',
            titleFa: 'قدرت کم / علاقه زیاد',
            titleEn: 'Low Power / High Interest',
            badgeCls: 'stakeholder-strategy-informed'
        },
        {
            key: 'lowPower_lowInterest',
            power: 'Low',
            interest: 'Low',
            titleFa: 'قدرت کم / علاقه کم',
            titleEn: 'Low Power / Low Interest',
            badgeCls: 'stakeholder-strategy-monitor'
        }
    ];
    return React.createElement("div", { className: "stakeholder-strategies-card" }, React.createElement("div", { className: "risk-def-header" }, React.createElement("h5", { className: "risk-def-title" }, React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '1.25rem', color: '#02c754' } }, "psychology"), React.createElement("span", null, isFa ? 'استراتژی‌های ماتریس ذینفعان' : 'Stakeholder Strategies Definition')), !isReadOnly && onSaveStrategies && (isEditing ? React.createElement("div", { className: "risk-def-actions" }, React.createElement("button", { type: "button", className: "risk-def-btn primary", onClick: handleSave }, React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '0.9rem' } }, "save"), React.createElement("span", null, isFa ? 'ذخیره' : 'Save')), React.createElement("button", { type: "button", className: "risk-def-btn secondary", onClick: handleCancel }, React.createElement("span", null, isFa ? 'انصراف' : 'Cancel'))) : React.createElement("div", { className: "risk-def-actions" }, React.createElement("button", { type: "button", className: "risk-def-btn secondary", onClick: () => setIsEditing(true) }, React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '0.9rem' } }, "edit"), React.createElement("span", null, isFa ? 'ویرایش استراتژی‌ها' : 'Edit')), React.createElement("button", { type: "button", className: "risk-def-btn reset", onClick: handleResetDefaults, title: isFa ? 'بازنشانی به پیش‌فرض' : 'Reset defaults' }, React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '0.9rem' } }, "restart_alt"))))), React.createElement("div", { className: "stakeholder-strat-grid" }, quadrantConfigs.map(q => {
        const currentVal = localStrategies[q.key] || DEFAULT_STAKEHOLDER_STRATEGIES[q.key];
        return React.createElement("div", { key: q.key, className: "stakeholder-strat-item" }, React.createElement("div", { className: "stakeholder-strat-item-header" }, React.createElement("span", null, isFa ? q.titleFa : q.titleEn), React.createElement("span", { className: `stakeholder-strategy-badge ${q.badgeCls}`, style: { fontSize: '0.7rem', padding: '1px 6px' } }, isFa ? 'الگوی ماتریس' : 'Matrix Rule')), isEditing ? React.createElement("input", {
            type: "text",
            className: "risk-def-input",
            value: currentVal,
            onChange: (e: ChangeEvent<HTMLInputElement>) => {
                const val = e.target.value;
                setLocalStrategies(prev => ({ ...prev, [q.key]: val }));
            }
        }) : React.createElement("div", { className: "stakeholder-strat-item-title" }, currentVal));
    })));
};
export const ProjectStakeholdersTab = ({ stakeholders = [], users = [], onEdit, onDelete, isReadOnly = false, canEdit = true, canDelete = true, isPMOrAdmin = false, isManager = false, onApprove, onReject, onSubmit, currentUserId, requiresWorkflow = true, hideApprovalStatus = false, project, onUpdateStakeholders, onUpdateStakeholderStrategies, onSaveAction, calendars = [], projects = [], owningUnits = [], currentUser }: {
    stakeholders?: ProjectStakeholder[];
    users?: User[];
    onEdit: (stakeholder: ProjectStakeholder) => void;
    onDelete: (id: string) => void;
    isReadOnly?: boolean;
    /** Whether this person may change / remove an item (project roles); true where that is not decided per person. */
    canEdit?: boolean;
    canDelete?: boolean;
    isPMOrAdmin?: boolean;
    /** Manager-level (ManageAll, the project's manager or owner): may decide items without being the named approver. */
    isManager?: boolean;
    onApprove?: (id: string, comment?: string) => void;
    /** Sends a saved draft for approval. */
    onSubmit?: (id: string) => void;
    onReject?: (id: string, comment?: string) => void;
    currentUserId?: string;
    requiresWorkflow?: boolean;
    hideApprovalStatus?: boolean;
    project?: Project;
    onUpdateStakeholders?: (newStakeholders: ProjectStakeholder[]) => void;
    onUpdateStakeholderStrategies?: (strategies: StakeholderStrategies) => void;
    onSaveAction?: (action: ActionItem) => void;
    calendars?: Calendar[];
    projects?: Project[];
    owningUnits?: string[];
    currentUser?: User | null;
}): ReactElement => {
    const { t, language } = useContext(LocalizationContext);
    const isFa = language === 'fa';
    const [historyModalInfo, setHistoryModalInfo] = useState<{
        title: string;
        typeLabel: string;
        history?: any[];
        submittedBy?: number;
        isApproved?: boolean;
        isRejected?: boolean;
    } | null>(null);
    const [commentModalState, setCommentModalState] = useState<{
        id: string;
        status: 'Approved' | 'Rejected';
        title: string;
    } | null>(null);
    const [convertActionItem, setConvertActionItem] = useState<Partial<ActionItem> | null>(null);
    const [selectedFilter, setSelectedFilter] = useState<{
        power: 'Low' | 'High';
        interest: 'Low' | 'High';
    } | null>(null);
    const [isMatrixSectionExpanded, setIsMatrixSectionExpanded] = useState(false);
    const effectiveStrategies = project?.stakeholderStrategies || DEFAULT_STAKEHOLDER_STRATEGIES;
    const filteredStakeholders = useMemo(() => {
        if (!selectedFilter)
            return stakeholders || [];
        return (stakeholders || []).filter(s => {
            const sp = s.power === 'Low' ? 'Low' : 'High';
            const si = s.interest === 'Low' ? 'Low' : 'High';
            return sp === selectedFilter.power && si === selectedFilter.interest;
        });
    }, [stakeholders, selectedFilter]);
    const powerLabels: Record<'High' | 'Low', string> = {
        High: isFa ? 'زیاد' : 'High',
        Low: isFa ? 'کم' : 'Low'
    };
    const interestLabels: Record<'Low' | 'High', string> = {
        Low: isFa ? 'کم' : 'Low',
        High: isFa ? 'زیاد' : 'High'
    };
    const handleConvertToStakeholderAction = (sh: ProjectStakeholder) => {
        const pVal = sh.power === 'Low' ? 'Low' : 'High';
        const iVal = sh.interest === 'Low' ? 'Low' : 'High';
        const strategyText = sh.strategy || getStakeholderStrategy(pVal, iVal, language, effectiveStrategies);
        const actionData: Partial<ActionItem> = {
            title: isFa ? `اقدام تعامل با ذینفع: ${sh.name} (${strategyText})` : `Stakeholder Action: ${sh.name} (${strategyText})`,
            description: isFa
                ? `نام ذینفع: ${sh.name}\nقدرت: ${powerLabels[pVal]} | علاقه: ${interestLabels[iVal]}\nاستراتژی برخورد: ${strategyText}\nنیازمندی‌ها و الزامات: ${sh.requirements || '-'}`
                : `Stakeholder: ${sh.name}\nPower: ${powerLabels[pVal]} | Interest: ${interestLabels[iVal]}\nStrategy: ${strategyText}\nRequirements: ${sh.requirements || '-'}`,
            projectId: project?.id,
            responsibleUserId: project?.projectManagerId || currentUser?.id || null,
            ownerUserId: currentUser?.id || project?.projectManagerId || null,
            calendarId: project?.calendarId || '1',
            owningUnit: project?.owningUnit || (owningUnits?.[0] || ''),
            startDate: project?.startDate || getISODateString(),
            endDate: project?.endDate || getISODateString(),
            status: 'Planning',
            sourceType: 'stakeholder',
            sourceStakeholderId: sh.id,
            sourceInfo: {
                type: 'stakeholder',
                projectName: project?.name,
                stakeholderName: sh.name,
                stakeholderStrategy: strategyText
            },
            workflowType: 'stakeholders'
        };
        setConvertActionItem(actionData);
    };
    return (React.createElement("div", null, historyModalInfo && React.createElement(TabItemHistoryModal, {
        itemTitle: historyModalInfo.title,
        itemTypeLabel: historyModalInfo.typeLabel,
        approvalHistory: historyModalInfo.history,
        submittedBy: historyModalInfo.submittedBy,
        isApproved: historyModalInfo.isApproved,
        isRejected: historyModalInfo.isRejected,
        users: users || [],
        onClose: () => setHistoryModalInfo(null)
    }), commentModalState && React.createElement(ApprovalCommentModal, {
        title: `${isFa ? 'ثبت نظر و علت' : 'Review & Reason'} (${commentModalState.status === 'Approved' ? (isFa ? 'تایید' : 'Approve') : (isFa ? 'عدم تایید' : 'Reject')}) - ${isFa ? 'ذینفع' : 'Stakeholder'}`,
        initialComment: '',
        status: commentModalState.status,
        onSave: (comment, overrideStatus) => {
            const finalStatus = overrideStatus || commentModalState.status;
            if (finalStatus === 'Approved') {
                onApprove?.(commentModalState.id, comment);
            }
            else {
                onReject?.(commentModalState.id, comment);
            }
            setCommentModalState(null);
        },
        onClose: () => setCommentModalState(null)
    }), project && onUpdateStakeholders && null, convertActionItem && React.createElement(ActionModal, {
        initialAction: convertActionItem,
        users: users || [],
        calendars: calendars || [],
        projects: projects && projects.length > 0 ? projects : (project ? [project] : []),
        owningUnits: owningUnits || (project?.owningUnit ? [project.owningUnit] : []),
        currentUser: currentUser,
        isProjectLocked: true,
        onSave: (savedAction) => {
            onSaveAction?.(savedAction);
            setConvertActionItem(null);
        },
        onClose: () => setConvertActionItem(null)
    }), !isReadOnly && React.createElement("div", { className: "tab-section-header", style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' } }, React.createElement("h4", { style: { margin: 0 } }, isFa ? 'شناسایی و مدیریت ذینفعان پروژه' : 'Stakeholder Register & Management'), project && onUpdateStakeholders && null), selectedFilter && React.createElement("div", { className: "risk-filter-active-banner", style: { background: 'rgba(234, 88, 12, 0.08)', borderColor: 'rgba(234, 88, 12, 0.3)', color: '#c2410c' } }, React.createElement("span", null, isFa
        ? `فیلتر فعال براساس ماتریس: قدرت «${powerLabels[selectedFilter.power]}» و علاقه «${interestLabels[selectedFilter.interest]}» (${toPersianDigits(filteredStakeholders.length)} نفر)`
        : `Active Filter: Power "${powerLabels[selectedFilter.power]}" & Interest "${interestLabels[selectedFilter.interest]}" (${filteredStakeholders.length} stakeholders)`), React.createElement("button", { type: "button", className: "risk-filter-clear-btn", onClick: () => setSelectedFilter(null) }, React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '1rem' } }, "close"), React.createElement("span", null, isFa ? 'حذف فیلتر و نمایش همه' : 'Clear Filter'))), React.createElement("div", { className: "table-responsive" }, React.createElement("table", { className: "tab-table font-compact-table stakeholder-tab-table", style: { fontSize: '0.8rem' } }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", { style: { width: '40px' } }, isFa ? 'ردیف' : '#'), React.createElement("th", null, isFa ? 'ذینفع' : 'Stakeholder'), React.createElement("th", { style: { width: '85px', textAlign: 'center' } }, isFa ? 'قدرت' : 'Power'), React.createElement("th", { style: { width: '85px', textAlign: 'center' } }, isFa ? 'علاقه' : 'Interest'), React.createElement("th", { style: { width: '200px' } }, isFa ? 'استراتژی برخورد' : 'Engagement Strategy'), React.createElement("th", null, isFa ? 'نیازمندی‌ها و الزامات فنی و ارتباطی' : 'Technical & Communication Requirements'), React.createElement("th", null, isFa ? 'ثبت‌کننده' : 'Submitter'), React.createElement("th", null, isFa ? 'تایید‌کننده' : 'Approver'), !hideApprovalStatus && React.createElement("th", { style: { textAlign: 'center' } }, isFa ? 'وضعیت تایید' : 'Approval Status'), React.createElement("th", { style: { width: '100px' } }, t('actions')))), React.createElement("tbody", null, filteredStakeholders && filteredStakeholders.length > 0
        ? filteredStakeholders.map((sh, index) => {
            const isDraft = !!sh.isDraft;
            const isPending = sh.isApproved === false && !(sh as any).isRejected && !isDraft;
            const isRejected = sh.isApproved === false && !!(sh as any).isRejected;
            // While pending: whoever the step waits for. Once decided: who decided it (accepted without a chain: nobody).
            const effectiveApproverId = isPending ? (sh.currentApproverId ?? project?.projectManagerId) : sh.approvalHistory?.slice().reverse().find(h => h.action !== 'Submitted')?.actorId;
            const approverUser = users?.find(u => String(u.id) === String(effectiveApproverId));
            const approverDisplay = approverUser ? (approverUser.name ? `${approverUser.name} (${approverUser.username})` : approverUser.username) : '-';
            const canApproveThisItem = currentUserId && (String(effectiveApproverId) === String(currentUserId) || isManager) && String(sh.submittedBy ?? '') !== String(currentUserId);
            const pVal = sh.power === 'Low' ? 'Low' : 'High';
            const iVal = sh.interest === 'Low' ? 'Low' : 'High';
            const strategyText = sh.strategy || getStakeholderStrategy(pVal, iVal, language, effectiveStrategies);
            const pBadgeClass = pVal === 'High' ? 'stakeholder-badge-power-high' : 'stakeholder-badge-power-low';
            const pBadgeLabel = pVal === 'High' ? (isFa ? 'زیاد' : 'High') : (isFa ? 'کم' : 'Low');
            const iBadgeClass = iVal === 'High' ? 'stakeholder-badge-interest-high' : 'stakeholder-badge-interest-low';
            const iBadgeLabel = iVal === 'High' ? (isFa ? 'زیاد' : 'High') : (isFa ? 'کم' : 'Low');
            const strategyClass = (pVal === 'High' && iVal === 'High')
                ? 'stakeholder-strategy-closely'
                : (pVal === 'High' && iVal === 'Low')
                    ? 'stakeholder-strategy-satisfied'
                    : (pVal === 'Low' && iVal === 'High')
                        ? 'stakeholder-strategy-informed'
                        : 'stakeholder-strategy-monitor';
            return React.createElement("tr", { key: sh.id }, React.createElement("td", { style: { color: 'var(--text-muted, #648b74)' } }, isFa ? toPersianDigits(index + 1) : index + 1), React.createElement("td", { style: { fontWeight: 600 } }, sh.name), React.createElement("td", { style: { textAlign: 'center' } }, React.createElement("span", { className: pBadgeClass }, pBadgeLabel)), React.createElement("td", { style: { textAlign: 'center' } }, React.createElement("span", { className: iBadgeClass }, iBadgeLabel)), React.createElement("td", null, React.createElement("span", { className: `stakeholder-strategy-badge ${strategyClass}` }, strategyText)), React.createElement("td", { style: { lineHeight: 1.4, color: 'var(--text-color, #1e3b2a)' } }, sh.requirements || '-'), React.createElement("td", null, users?.find(u => String(u.id) === String(sh.submittedBy))?.username || '-'), React.createElement("td", null, approverDisplay), !hideApprovalStatus && React.createElement("td", { style: { textAlign: 'center' } }, isDraft && React.createElement("span", { className: "badge", style: { display: 'inline-block', fontSize: '0.75rem', padding: '4px 10px', borderRadius: '9999px', backgroundColor: '#e5e7eb', color: '#374151', fontWeight: 500, whiteSpace: 'nowrap' } }, language === 'fa' ? 'پیش‌نویس' : 'Draft'), isPending && React.createElement("span", { className: "badge badge-yellow", style: { display: 'inline-block', fontSize: '0.75rem', padding: '4px 10px', borderRadius: '9999px', backgroundColor: '#fef3c7', color: '#d97706', fontWeight: 500, whiteSpace: 'nowrap' } }, isFa ? 'در انتظار تایید' : 'Pending Approval'), isRejected && React.createElement("span", { className: "badge badge-red", style: { display: 'inline-block', fontSize: '0.75rem', padding: '4px 10px', borderRadius: '9999px', backgroundColor: '#fee2e2', color: '#dc2626', fontWeight: 500, whiteSpace: 'nowrap' } }, isFa ? 'عدم تایید' : 'Rejected'), (!isPending && !isRejected && !isDraft) && React.createElement("span", { className: "badge badge-green", style: { display: 'inline-block', fontSize: '0.75rem', padding: '4px 10px', borderRadius: '9999px', backgroundColor: '#dcfce7', color: '#15803d', fontWeight: 500, whiteSpace: 'nowrap' } }, isFa ? 'تایید شده' : 'Approved')), React.createElement("td", { className: "action-cell" }, React.createElement(ItemEye, { kind: "sh", item: sh as any, users: users as any }), React.createElement("button", {
                onClick: () => setHistoryModalInfo({
                    title: sh.name,
                    typeLabel: isFa ? 'ذینفع' : 'Stakeholder',
                    history: sh.approvalHistory,
                    submittedBy: sh.submittedBy,
                    isApproved: sh.isApproved,
                    isRejected: (sh as any).isRejected
                }),
                className: "action-icon history",
                title: t('history')
            }, React.createElement("span", { className: "material-symbols-outlined" }, "history")), !isReadOnly && isDraft && onSubmit && (!sh.submittedBy || sh.submittedBy === currentUserId) && React.createElement("button", { type: "button", onClick: () => onSubmit(sh.id), className: "action-icon", style: { color: 'var(--primary-color, #02c754)' }, title: language === 'fa' ? 'ارسال برای تأیید' : 'Submit for approval' }, React.createElement("span", { className: "material-symbols-outlined" }, "send")), !isReadOnly && isPending && canApproveThisItem && onApprove && onReject && React.createElement(Fragment, null, React.createElement("button", { onClick: () => setCommentModalState({ id: sh.id, status: 'Approved', title: sh.name }), className: "action-icon edit", style: { color: 'green' }, title: isFa ? 'تایید' : 'Approve' }, React.createElement("span", { className: "material-symbols-outlined" }, "check")), React.createElement("button", { onClick: () => setCommentModalState({ id: sh.id, status: 'Rejected', title: sh.name }), className: "action-icon delete", style: { color: 'red' }, title: isFa ? 'عدم تایید' : 'Reject' }, React.createElement("span", { className: "material-symbols-outlined" }, "close"))), !isReadOnly && onSaveAction && React.createElement("button", {
                type: "button",
                onClick: () => handleConvertToStakeholderAction(sh),
                className: "action-icon",
                style: { color: 'var(--primary-color, #02c754)' },
                title: isFa ? 'تبدیل استراتژی برخورد به اقدام پروژه' : 'Convert Strategy to Action Item'
            }, React.createElement("span", { className: "material-symbols-outlined" }, "add_task")), !isReadOnly && (!requiresWorkflow || !isPending) && (isPMOrAdmin || !sh.submittedBy || sh.submittedBy === currentUserId) && React.createElement(Fragment, null, canEdit && React.createElement("button", { onClick: () => onEdit(sh), className: "action-icon edit", title: t('edit') }, React.createElement("span", { className: "material-symbols-outlined" }, "edit")), canDelete && React.createElement("button", { onClick: () => onDelete(sh.id), className: "action-icon delete", title: t('delete') }, React.createElement("span", { className: "material-symbols-outlined" }, "delete")))));
        })
        : React.createElement("tr", null, React.createElement("td", { colSpan: 10, style: { textAlign: 'center', padding: '1.5rem', color: 'var(--text-muted, #648b74)' } }, isFa ? 'هیچ ذینفعی برای این پروژه ثبت نشده است.' : 'No stakeholders registered for this project.'))))),
    /* Stakeholder Analysis Matrix & Strategies below the grid (Closed by default) */
    React.createElement("div", {
        style: {
            marginTop: '1.5rem',
            borderRadius: '12px',
            border: '1px solid var(--border-color, #e2f0e8)',
            backgroundColor: 'var(--card-bg-color, #ffffff)',
            overflow: 'hidden',
            boxShadow: '0 2px 8px rgba(0, 0, 0, 0.04)'
        }
    }, React.createElement("div", {
        onClick: () => setIsMatrixSectionExpanded(prev => !prev),
        style: {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0.9rem 1.25rem',
            cursor: 'pointer',
            backgroundColor: isMatrixSectionExpanded ? 'var(--hover-bg-color, rgba(234, 88, 12, 0.05))' : 'var(--card-bg-color, #ffffff)',
            borderBottom: isMatrixSectionExpanded ? '1px solid var(--border-color, #e2f0e8)' : 'none',
            userSelect: 'none',
            transition: 'background-color 0.2s ease'
        }
    }, React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: '0.6rem' } }, React.createElement("span", { className: "material-symbols-outlined", style: { color: '#ea580c', fontSize: '1.35rem' } }, "group_work"), React.createElement("span", { style: { fontWeight: 700, fontSize: '0.92rem', color: 'var(--text-color, #1e3b2a)' } }, isFa ? 'ماتریس تحلیل و استراتژی‌های ذینفعان (قدرت / علاقه)' : 'Stakeholder Analysis & Engagement Strategy Matrix'), React.createElement("span", {
        style: {
            fontSize: '0.72rem',
            padding: '2px 8px',
            borderRadius: '9999px',
            backgroundColor: isMatrixSectionExpanded ? '#ffedd5' : '#f1f9f4',
            color: isMatrixSectionExpanded ? '#c2410c' : '#648b74',
            fontWeight: 600
        }
    }, isMatrixSectionExpanded ? (isFa ? 'باز' : 'Expanded') : (isFa ? 'بسته' : 'Collapsed'))), React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: '0.4rem', color: '#ea580c', fontSize: '0.82rem', fontWeight: 600 } }, React.createElement("span", null, isMatrixSectionExpanded ? (isFa ? 'بستن ماتریس و استراتژی‌ها' : 'Collapse') : (isFa ? 'نمایش ماتریس و استراتژی‌های ذینفعان' : 'Show Matrix & Strategies')), React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '1.25rem' } }, isMatrixSectionExpanded ? 'expand_less' : 'expand_more'))), isMatrixSectionExpanded && React.createElement("div", { style: { padding: '1.25rem' } }, React.createElement("div", { className: "stakeholder-tab-bottom-grid", style: { marginTop: 0 } }, React.createElement(StakeholderAnalysisMatrix, {
        stakeholders: stakeholders || [],
        language: language,
        strategies: project?.stakeholderStrategies,
        selectedFilter: selectedFilter,
        onSelectFilter: setSelectedFilter
    }), React.createElement(StakeholderStrategiesCard, {
        strategies: project?.stakeholderStrategies,
        onSaveStrategies: onUpdateStakeholderStrategies,
        language: language,
        isReadOnly: isReadOnly || !isPMOrAdmin
    }))))));
};
export const ProjectStatusTab = ({ statusUpdates, users, onEdit, onDelete, isReadOnly = false, canEdit = true, canDelete = true, isPMOrAdmin = false, isManager = false, onApprove, onReject, onSubmit, currentUserId, requiresWorkflow = true, hideApprovalStatus = false, project }: {
    statusUpdates: ProjectStatusUpdate[];
    users?: User[];
    onEdit: (update: ProjectStatusUpdate) => void;
    onDelete: (id: string) => void;
    isReadOnly?: boolean;
    /** Whether this person may change / remove an item (project roles); true where that is not decided per person. */
    canEdit?: boolean;
    canDelete?: boolean;
    isPMOrAdmin?: boolean;
    /** Manager-level (ManageAll, the project's manager or owner): may decide items without being the named approver. */
    isManager?: boolean;
    onApprove?: (id: string, comment?: string) => void;
    /** Sends a saved draft for approval. */
    onSubmit?: (id: string) => void;
    onReject?: (id: string, comment?: string) => void;
    currentUserId?: string;
    requiresWorkflow?: boolean;
    hideApprovalStatus?: boolean;
    project?: Project;
}): ReactElement => {
    const { t, language } = useContext(LocalizationContext);
    const [historyModalInfo, setHistoryModalInfo] = useState<{
        title: string;
        typeLabel: string;
        history?: any[];
        submittedBy?: number;
        isApproved?: boolean;
        isRejected?: boolean;
    } | null>(null);
    const [commentModalState, setCommentModalState] = useState<{
        id: string;
        status: 'Approved' | 'Rejected';
        title: string;
    } | null>(null);
    return (React.createElement("div", null, historyModalInfo && React.createElement(TabItemHistoryModal, {
        itemTitle: historyModalInfo.title,
        itemTypeLabel: historyModalInfo.typeLabel,
        approvalHistory: historyModalInfo.history,
        submittedBy: historyModalInfo.submittedBy,
        isApproved: historyModalInfo.isApproved,
        isRejected: historyModalInfo.isRejected,
        users: users || [],
        onClose: () => setHistoryModalInfo(null)
    }), commentModalState && React.createElement(ApprovalCommentModal, {
        title: `${language === 'fa' ? 'ثبت نظر و علت' : 'Review & Reason'} (${commentModalState.status === 'Approved' ? (language === 'fa' ? 'تایید' : 'Approve') : (language === 'fa' ? 'عدم تایید' : 'Reject')}) - ${language === 'fa' ? 'آخرین وضعیت' : 'Status Update'}`,
        initialComment: '',
        status: commentModalState.status,
        onSave: (comment, overrideStatus) => {
            const finalStatus = overrideStatus || commentModalState.status;
            if (finalStatus === 'Approved') {
                onApprove?.(commentModalState.id, comment);
            }
            else {
                onReject?.(commentModalState.id, comment);
            }
            setCommentModalState(null);
        },
        onClose: () => setCommentModalState(null)
    }), !isReadOnly && React.createElement("div", { className: "tab-section-header" }, React.createElement("h4", null, t('projectStatus'))), React.createElement("table", { className: "tab-table" }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", null, language === 'fa' ? 'ردیف' : '#'), React.createElement("th", null, language === 'fa' ? 'تاریخ ثبت' : 'Registration Date'), React.createElement("th", null, t('description')), React.createElement("th", null, language === 'fa' ? 'ثبت‌کننده' : 'Submitter'), React.createElement("th", null, language === 'fa' ? 'تایید‌کننده' : 'Approver'), !hideApprovalStatus && React.createElement("th", { style: { textAlign: 'center' } }, language === 'fa' ? 'وضعیت تایید' : 'Approval Status'), React.createElement("th", null, t('actions')))), React.createElement("tbody", null, statusUpdates.length > 0
        ? statusUpdates.map((update, index) => {
            const isDraft = !!update.isDraft;
            const isPending = update.isApproved === false && !(update as any).isRejected && !isDraft;
            const isRejected = update.isApproved === false && !!(update as any).isRejected;
            // While pending: whoever the step waits for. Once decided: who decided it (accepted without a chain: nobody).
            const effectiveApproverId = isPending ? (update.currentApproverId ?? project?.projectManagerId) : update.approvalHistory?.slice().reverse().find(h => h.action !== 'Submitted')?.actorId;
            const approverUser = users?.find(u => String(u.id) === String(effectiveApproverId));
            const approverDisplay = approverUser ? (approverUser.name ? `${approverUser.name} (${approverUser.username})` : approverUser.username) : '-';
            const canApproveThisItem = currentUserId && (String(effectiveApproverId) === String(currentUserId) || isManager) && String(update.submittedBy ?? '') !== String(currentUserId);
            return React.createElement("tr", { key: update.id }, React.createElement("td", null, language === 'fa' ? toPersianDigits(index + 1) : index + 1), React.createElement("td", null, formatDate(update.date, language)), React.createElement("td", null, update.description), React.createElement("td", null, users?.find(u => String(u.id) === String(update.submittedBy))?.username || '-'), React.createElement("td", null, approverDisplay), !hideApprovalStatus && React.createElement("td", { style: { textAlign: 'center' } }, isDraft && React.createElement("span", { className: "badge", style: { display: 'inline-block', fontSize: '0.75rem', padding: '4px 10px', borderRadius: '9999px', backgroundColor: '#e5e7eb', color: '#374151', fontWeight: 500, whiteSpace: 'nowrap' } }, language === 'fa' ? 'پیش‌نویس' : 'Draft'), isPending && React.createElement("span", { className: "badge badge-yellow", style: { display: 'inline-block', fontSize: '0.75rem', padding: '4px 10px', borderRadius: '9999px', backgroundColor: '#fef3c7', color: '#d97706', fontWeight: 500, whiteSpace: 'nowrap' } }, language === 'fa' ? 'در انتظار تایید' : 'Pending Approval'), isRejected && React.createElement("span", { className: "badge badge-red", style: { display: 'inline-block', fontSize: '0.75rem', padding: '4px 10px', borderRadius: '9999px', backgroundColor: '#fee2e2', color: '#dc2626', fontWeight: 500, whiteSpace: 'nowrap' } }, language === 'fa' ? 'عدم تایید' : 'Rejected'), (!isPending && !isRejected && !isDraft) && React.createElement("span", { className: "badge badge-green", style: { display: 'inline-block', fontSize: '0.75rem', padding: '4px 10px', borderRadius: '9999px', backgroundColor: '#dcfce7', color: '#15803d', fontWeight: 500, whiteSpace: 'nowrap' } }, language === 'fa' ? 'تایید شده' : 'Approved')), React.createElement("td", { className: "action-cell" }, React.createElement(ItemEye, { kind: "update", item: update as any, users: users as any }), React.createElement("button", {
                onClick: () => setHistoryModalInfo({
                    title: update.description,
                    typeLabel: language === 'fa' ? 'آخرین وضعیت' : 'Status Update',
                    history: update.approvalHistory,
                    submittedBy: update.submittedBy,
                    isApproved: update.isApproved,
                    isRejected: (update as any).isRejected
                }),
                className: "action-icon history",
                title: t('history')
            }, React.createElement("span", { className: "material-symbols-outlined" }, "history")), !isReadOnly && isDraft && onSubmit && (!update.submittedBy || update.submittedBy === currentUserId) && React.createElement("button", { type: "button", onClick: () => onSubmit(update.id), className: "action-icon", style: { color: 'var(--primary-color, #02c754)' }, title: language === 'fa' ? 'ارسال برای تأیید' : 'Submit for approval' }, React.createElement("span", { className: "material-symbols-outlined" }, "send")), !isReadOnly && isPending && canApproveThisItem && onApprove && onReject && React.createElement(Fragment, null, React.createElement("button", { onClick: () => setCommentModalState({ id: update.id, status: 'Approved', title: update.description }), className: "action-icon edit", style: { color: 'green' }, title: language === 'fa' ? 'تایید' : 'Approve' }, React.createElement("span", { className: "material-symbols-outlined" }, "check")), React.createElement("button", { onClick: () => setCommentModalState({ id: update.id, status: 'Rejected', title: update.description }), className: "action-icon delete", style: { color: 'red' }, title: language === 'fa' ? 'عدم تایید' : 'Reject' }, React.createElement("span", { className: "material-symbols-outlined" }, "close"))), !isReadOnly && !isPending && ((!requiresWorkflow) || update.isApproved || (currentUserId && update.submittedBy === currentUserId) || isPMOrAdmin) && (isPMOrAdmin || !update.submittedBy || update.submittedBy === currentUserId) && React.createElement(Fragment, null, canEdit && React.createElement("button", { onClick: () => onEdit(update), className: "action-icon edit", "aria-label": t('edit') }, React.createElement("span", { className: "material-symbols-outlined" }, "edit")), canDelete && React.createElement("button", { onClick: () => onDelete(update.id), className: "action-icon delete", "aria-label": t('delete') }, React.createElement("span", { className: "material-symbols-outlined" }, "delete")))));
        })
        : React.createElement("tr", null, React.createElement("td", { colSpan: 6 + (hideApprovalStatus ? 0 : 1), style: { textAlign: 'center' } }, t('noStatusUpdates')))))));
};
export const ProjectDelayReasonsTab = ({ delayReasons, users, onEdit, onDelete, isReadOnly = false, canEdit = true, canDelete = true, isPMOrAdmin = false, isManager = false, onApprove, onReject, onSubmit, currentUserId, requiresWorkflow = true, hideApprovalStatus = false, project }: {
    delayReasons: ProjectDelayReason[];
    users?: User[];
    onEdit: (reason: ProjectDelayReason) => void;
    onDelete: (id: string) => void;
    isReadOnly?: boolean;
    /** Whether this person may change / remove an item (project roles); true where that is not decided per person. */
    canEdit?: boolean;
    canDelete?: boolean;
    isPMOrAdmin?: boolean;
    /** Manager-level (ManageAll, the project's manager or owner): may decide items without being the named approver. */
    isManager?: boolean;
    onApprove?: (id: string, comment?: string) => void;
    /** Sends a saved draft for approval. */
    onSubmit?: (id: string) => void;
    onReject?: (id: string, comment?: string) => void;
    currentUserId?: string;
    requiresWorkflow?: boolean;
    hideApprovalStatus?: boolean;
    project?: Project;
}): ReactElement => {
    const { t, language } = useContext(LocalizationContext);
    const [historyModalInfo, setHistoryModalInfo] = useState<{
        title: string;
        typeLabel: string;
        history?: any[];
        submittedBy?: number;
        isApproved?: boolean;
        isRejected?: boolean;
    } | null>(null);
    const [commentModalState, setCommentModalState] = useState<{
        id: string;
        status: 'Approved' | 'Rejected';
        title: string;
    } | null>(null);
    return (React.createElement("div", null, historyModalInfo && React.createElement(TabItemHistoryModal, {
        itemTitle: historyModalInfo.title,
        itemTypeLabel: historyModalInfo.typeLabel,
        approvalHistory: historyModalInfo.history,
        submittedBy: historyModalInfo.submittedBy,
        isApproved: historyModalInfo.isApproved,
        isRejected: historyModalInfo.isRejected,
        users: users || [],
        onClose: () => setHistoryModalInfo(null)
    }), commentModalState && React.createElement(ApprovalCommentModal, {
        title: `${language === 'fa' ? 'ثبت نظر و علت' : 'Review & Reason'} (${commentModalState.status === 'Approved' ? (language === 'fa' ? 'تایید' : 'Approve') : (language === 'fa' ? 'عدم تایید' : 'Reject')}) - ${language === 'fa' ? 'علت تاخیر' : 'Delay Reason'}`,
        initialComment: '',
        status: commentModalState.status,
        onSave: (comment, overrideStatus) => {
            const finalStatus = overrideStatus || commentModalState.status;
            if (finalStatus === 'Approved') {
                onApprove?.(commentModalState.id, comment);
            }
            else {
                onReject?.(commentModalState.id, comment);
            }
            setCommentModalState(null);
        },
        onClose: () => setCommentModalState(null)
    }), !isReadOnly && React.createElement("div", { className: "tab-section-header" }, React.createElement("h4", null, language === 'fa' ? 'دلایل تاخیر پروژه' : 'Project Delay Reasons')), React.createElement("table", { className: "tab-table" }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", null, language === 'fa' ? 'ردیف' : '#'), React.createElement("th", null, language === 'fa' ? 'تاریخ ثبت' : 'Registration Date'), React.createElement("th", null, language === 'fa' ? 'علت تاخیر' : 'Delay Reason'), React.createElement("th", null, language === 'fa' ? 'فعالیت مرتبط' : 'Related activity'), React.createElement("th", null, language === 'fa' ? 'ثبت‌کننده' : 'Submitter'), React.createElement("th", null, language === 'fa' ? 'تایید‌کننده' : 'Approver'), !hideApprovalStatus && React.createElement("th", { style: { textAlign: 'center' } }, language === 'fa' ? 'وضعیت تایید' : 'Approval Status'), React.createElement("th", null, t('actions')))), React.createElement("tbody", null, delayReasons && delayReasons.length > 0
        ? delayReasons.map((reason, index) => {
            const isDraft = !!reason.isDraft;
            const isPending = reason.isApproved === false && !(reason as any).isRejected && !isDraft;
            const isRejected = reason.isApproved === false && !!(reason as any).isRejected;
            // While pending: whoever the step waits for. Once decided: who decided it (accepted without a chain: nobody).
            const effectiveApproverId = isPending ? (reason.currentApproverId ?? project?.projectManagerId) : reason.approvalHistory?.slice().reverse().find(h => h.action !== 'Submitted')?.actorId;
            const approverUser = users?.find(u => String(u.id) === String(effectiveApproverId));
            const approverDisplay = approverUser ? (approverUser.name ? `${approverUser.name} (${approverUser.username})` : approverUser.username) : '-';
            const canApproveThisItem = currentUserId && (String(effectiveApproverId) === String(currentUserId) || isManager) && String(reason.submittedBy ?? '') !== String(currentUserId);
            return React.createElement("tr", { key: reason.id }, React.createElement("td", null, language === 'fa' ? toPersianDigits(index + 1) : index + 1), React.createElement("td", null, formatDate(reason.date, language)), React.createElement("td", null, reason.description), React.createElement("td", null, (project?.schedule?.find(a => a.id === reason.activityId)?.name ?? project?.kanbanTasks?.find(k => k.id === reason.activityId)?.description) || '-'), React.createElement("td", null, users?.find(u => String(u.id) === String(reason.submittedBy))?.username || '-'), React.createElement("td", null, approverDisplay), !hideApprovalStatus && React.createElement("td", { style: { textAlign: 'center' } }, isDraft && React.createElement("span", { className: "badge", style: { display: 'inline-block', fontSize: '0.75rem', padding: '4px 10px', borderRadius: '9999px', backgroundColor: '#e5e7eb', color: '#374151', fontWeight: 500, whiteSpace: 'nowrap' } }, language === 'fa' ? 'پیش‌نویس' : 'Draft'), isPending && React.createElement("span", { className: "badge badge-yellow", style: { display: 'inline-block', fontSize: '0.75rem', padding: '4px 10px', borderRadius: '9999px', backgroundColor: '#fef3c7', color: '#d97706', fontWeight: 500, whiteSpace: 'nowrap' } }, language === 'fa' ? 'در انتظار تایید' : 'Pending Approval'), isRejected && React.createElement("span", { className: "badge badge-red", style: { display: 'inline-block', fontSize: '0.75rem', padding: '4px 10px', borderRadius: '9999px', backgroundColor: '#fee2e2', color: '#dc2626', fontWeight: 500, whiteSpace: 'nowrap' } }, language === 'fa' ? 'عدم تایید' : 'Rejected'), (!isPending && !isRejected && !isDraft) && React.createElement("span", { className: "badge badge-green", style: { display: 'inline-block', fontSize: '0.75rem', padding: '4px 10px', borderRadius: '9999px', backgroundColor: '#dcfce7', color: '#15803d', fontWeight: 500, whiteSpace: 'nowrap' } }, language === 'fa' ? 'تایید شده' : 'Approved')), React.createElement("td", { className: "action-cell" }, React.createElement(ItemEye, { kind: "reason", item: reason as any, users: users as any }), React.createElement("button", {
                onClick: () => setHistoryModalInfo({
                    title: reason.description,
                    typeLabel: language === 'fa' ? 'علت تاخیر' : 'Delay Reason',
                    history: reason.approvalHistory,
                    submittedBy: reason.submittedBy,
                    isApproved: reason.isApproved,
                    isRejected: (reason as any).isRejected
                }),
                className: "action-icon history",
                title: t('history')
            }, React.createElement("span", { className: "material-symbols-outlined" }, "history")), !isReadOnly && isDraft && onSubmit && (!reason.submittedBy || reason.submittedBy === currentUserId) && React.createElement("button", { type: "button", onClick: () => onSubmit(reason.id), className: "action-icon", style: { color: 'var(--primary-color, #02c754)' }, title: language === 'fa' ? 'ارسال برای تأیید' : 'Submit for approval' }, React.createElement("span", { className: "material-symbols-outlined" }, "send")), !isReadOnly && isPending && canApproveThisItem && onApprove && onReject && React.createElement(Fragment, null, React.createElement("button", { onClick: () => setCommentModalState({ id: reason.id, status: 'Approved', title: reason.description }), className: "action-icon edit", style: { color: 'green' }, title: language === 'fa' ? 'تایید' : 'Approve' }, React.createElement("span", { className: "material-symbols-outlined" }, "check")), React.createElement("button", { onClick: () => setCommentModalState({ id: reason.id, status: 'Rejected', title: reason.description }), className: "action-icon delete", style: { color: 'red' }, title: language === 'fa' ? 'عدم تایید' : 'Reject' }, React.createElement("span", { className: "material-symbols-outlined" }, "close"))), !isReadOnly && !isPending && ((!requiresWorkflow) || reason.isApproved || (currentUserId && reason.submittedBy === currentUserId) || isPMOrAdmin) && (isPMOrAdmin || !reason.submittedBy || reason.submittedBy === currentUserId) && React.createElement(Fragment, null, canEdit && React.createElement("button", { onClick: () => onEdit(reason), className: "action-icon edit", "aria-label": t('edit') }, React.createElement("span", { className: "material-symbols-outlined" }, "edit")), canDelete && React.createElement("button", { onClick: () => onDelete(reason.id), className: "action-icon delete", "aria-label": t('delete') }, React.createElement("span", { className: "material-symbols-outlined" }, "delete")))));
        })
        : React.createElement("tr", null, React.createElement("td", { colSpan: 7 + (hideApprovalStatus ? 0 : 1), style: { textAlign: 'center' } }, language === 'fa' ? 'هیچ علت تاخیری ثبت نشده است' : 'No delay reasons registered.'))))));
};
export const ProjectDocumentsTab = ({ documents, users, onEdit, onDelete, isReadOnly = false, canEdit = true, canDelete = true, isPMOrAdmin = false, isManager = false, onApprove, onReject, onSubmit, currentUserId, requiresWorkflow = true, hideApprovalStatus = false, project, onUpdateDocuments, onDownload, onNewVersion }: {
    documents: ProjectDocument[];
    users?: User[];
    onEdit: (doc: ProjectDocument) => void;
    onDelete: (id: string) => void;
    isReadOnly?: boolean;
    /** Whether this person may change / remove an item (project roles); true where that is not decided per person. */
    canEdit?: boolean;
    canDelete?: boolean;
    isPMOrAdmin?: boolean;
    /** Manager-level (ManageAll, the project's manager or owner): may decide items without being the named approver. */
    isManager?: boolean;
    onApprove?: (id: string, comment?: string) => void;
    /** Sends a saved draft for approval. */
    onSubmit?: (id: string) => void;
    onReject?: (id: string, comment?: string) => void;
    currentUserId?: string;
    requiresWorkflow?: boolean;
    hideApprovalStatus?: boolean;
    project?: Project;
    onUpdateDocuments?: (newDocs: ProjectDocument[]) => void;
    /** Saves the uploaded file (from the backend) to the user's computer. */
    onDownload?: (doc: ProjectDocument) => void;
    /** Registers a new file for the document (allowed even while it waits for approval). */
    onNewVersion?: (id: string, file: File) => void;
}): ReactElement => {
    const { t, language } = useContext(LocalizationContext);
    const isFa = language === 'fa';
    const [historyModalInfo, setHistoryModalInfo] = useState<{
        title: string;
        typeLabel: string;
        history?: any[];
        submittedBy?: number;
        isApproved?: boolean;
        isRejected?: boolean;
    } | null>(null);
    const [commentModalState, setCommentModalState] = useState<{
        id: string;
        status: 'Approved' | 'Rejected';
        title: string;
    } | null>(null);
    const docTypeTranslations: Record<ProjectDocument['type'], TranslationKey> = {
        Report: 'report',
        Letter: 'letter',
        'Meeting Minutes': 'meetingMinutes',
        Other: 'other'
    };
    return (React.createElement("div", null, historyModalInfo && React.createElement(TabItemHistoryModal, {
        itemTitle: historyModalInfo.title,
        itemTypeLabel: historyModalInfo.typeLabel,
        approvalHistory: historyModalInfo.history,
        submittedBy: historyModalInfo.submittedBy,
        isApproved: historyModalInfo.isApproved,
        isRejected: historyModalInfo.isRejected,
        users: users || [],
        onClose: () => setHistoryModalInfo(null)
    }), commentModalState && React.createElement(ApprovalCommentModal, {
        title: `${isFa ? 'ثبت نظر و علت' : 'Review & Reason'} (${commentModalState.status === 'Approved' ? (isFa ? 'تایید' : 'Approve') : (isFa ? 'عدم تایید' : 'Reject')}) - ${isFa ? 'مستندات' : 'Document'}`,
        initialComment: '',
        status: commentModalState.status,
        onSave: (comment, overrideStatus) => {
            const finalStatus = overrideStatus || commentModalState.status;
            if (finalStatus === 'Approved') {
                onApprove?.(commentModalState.id, comment);
            }
            else {
                onReject?.(commentModalState.id, comment);
            }
            setCommentModalState(null);
        },
        onClose: () => setCommentModalState(null)
    }), !isReadOnly && React.createElement("div", { className: "tab-section-header" }, React.createElement("h4", null, t('projectDocuments'))), React.createElement("table", { className: "tab-table", style: { marginTop: '1rem' } }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", null, isFa ? 'ردیف' : '#'), React.createElement("th", null, t('fileName')), React.createElement("th", null, t('description')), React.createElement("th", null, t('docType')), React.createElement("th", null, isFa ? 'تاریخ ثبت' : 'Registration Date'), React.createElement("th", null, isFa ? 'ثبت‌کننده' : 'Submitter'), React.createElement("th", null, isFa ? 'تایید‌کننده' : 'Approver'), !hideApprovalStatus && React.createElement("th", { style: { textAlign: 'center' } }, isFa ? 'وضعیت تایید' : 'Approval Status'), React.createElement("th", null, t('actions')))), React.createElement("tbody", null, documents.length > 0
        ? documents.map((doc, index) => {
            const isDraft = !!doc.isDraft;
            const isPending = doc.isApproved === false && !(doc as any).isRejected && !isDraft;
            const isRejected = doc.isApproved === false && !!(doc as any).isRejected;
            // While pending: whoever the step waits for. Once decided: who decided it (accepted without a chain: nobody).
            const effectiveApproverId = isPending ? (doc.currentApproverId ?? project?.projectManagerId) : doc.approvalHistory?.slice().reverse().find(h => h.action !== 'Submitted')?.actorId;
            const approverUser = users?.find(u => String(u.id) === String(effectiveApproverId));
            const approverDisplay = approverUser ? (approverUser.name ? `${approverUser.name} (${approverUser.username})` : approverUser.username) : '-';
            const canApproveThisItem = currentUserId && (String(effectiveApproverId) === String(currentUserId) || isManager) && String(doc.submittedBy ?? '') !== String(currentUserId);
            return React.createElement("tr", { key: doc.id }, React.createElement("td", null, isFa ? toPersianDigits(index + 1) : index + 1), React.createElement("td", { style: { fontWeight: 600 } }, doc.name), React.createElement("td", { style: { maxWidth: '200px' } }, doc.description), React.createElement("td", null, t(docTypeTranslations[doc.type])), React.createElement("td", null, formatDate(doc.date || getISODateString(), language)), React.createElement("td", null, users?.find(u => String(u.id) === String(doc.submittedBy))?.username || '-'), React.createElement("td", null, approverDisplay), !hideApprovalStatus && React.createElement("td", { style: { textAlign: 'center' } }, isDraft && React.createElement("span", { className: "badge", style: { display: 'inline-block', fontSize: '0.75rem', padding: '4px 10px', borderRadius: '9999px', backgroundColor: '#e5e7eb', color: '#374151', fontWeight: 500, whiteSpace: 'nowrap' } }, language === 'fa' ? 'پیش‌نویس' : 'Draft'), isPending && React.createElement("span", { className: "badge badge-yellow", style: { display: 'inline-block', fontSize: '0.75rem', padding: '4px 10px', borderRadius: '9999px', backgroundColor: '#fef3c7', color: '#d97706', fontWeight: 500, whiteSpace: 'nowrap' } }, isFa ? 'در انتظار تایید' : 'Pending Approval'), isRejected && React.createElement("span", { className: "badge badge-red", style: { display: 'inline-block', fontSize: '0.75rem', padding: '4px 10px', borderRadius: '9999px', backgroundColor: '#fee2e2', color: '#dc2626', fontWeight: 500, whiteSpace: 'nowrap' } }, isFa ? 'عدم تایید' : 'Rejected'), (!isPending && !isRejected && !isDraft) && React.createElement("span", { className: "badge badge-green", style: { display: 'inline-block', fontSize: '0.75rem', padding: '4px 10px', borderRadius: '9999px', backgroundColor: '#dcfce7', color: '#15803d', fontWeight: 500, whiteSpace: 'nowrap' } }, isFa ? 'تایید شده' : 'Approved')), React.createElement("td", { className: "action-cell" }, React.createElement(ItemEye, { kind: "doc", item: doc as any, users: users as any }), React.createElement("button", {
                onClick: () => setHistoryModalInfo({
                    title: doc.name,
                    typeLabel: isFa ? 'مستندات' : 'Document',
                    history: doc.approvalHistory,
                    submittedBy: doc.submittedBy,
                    isApproved: doc.isApproved,
                    isRejected: (doc as any).isRejected
                }),
                className: "action-icon history",
                title: t('history')
            }, React.createElement("span", { className: "material-symbols-outlined" }, "history")), !isReadOnly && (isDraft || isRejected) && onSubmit && (!doc.submittedBy || doc.submittedBy === currentUserId) && React.createElement("button", { type: "button", onClick: () => onSubmit(doc.id), className: "action-icon", style: { color: 'var(--primary-color, #02c754)' }, title: language === 'fa' ? 'ارسال برای تأیید' : 'Submit for approval' }, React.createElement("span", { className: "material-symbols-outlined" }, "send")), onDownload && React.createElement("button", { onClick: () => onDownload(doc), className: "action-icon", title: isFa ? 'دریافت فایل' : 'Download', "aria-label": isFa ? 'دریافت فایل' : 'Download' }, React.createElement("span", { className: "material-symbols-outlined" }, "download")), !isReadOnly && onNewVersion && React.createElement("label", { className: "action-icon", style: { cursor: 'pointer' }, title: isFa ? 'ثبت نسخه جدید فایل' : 'New file version' }, React.createElement("span", { className: "material-symbols-outlined" }, "upload_file"), React.createElement("input", { type: "file", style: { display: 'none' }, onChange: (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onNewVersion(doc.id, f); } })), !isReadOnly && isPending && canApproveThisItem && onApprove && onReject && React.createElement(Fragment, null, React.createElement("button", { onClick: () => setCommentModalState({ id: doc.id, status: 'Approved', title: doc.name }), className: "action-icon edit", style: { color: 'green' }, title: isFa ? 'تایید' : 'Approve' }, React.createElement("span", { className: "material-symbols-outlined" }, "check")), React.createElement("button", { onClick: () => setCommentModalState({ id: doc.id, status: 'Rejected', title: doc.name }), className: "action-icon delete", style: { color: 'red' }, title: isFa ? 'عدم تایید' : 'Reject' }, React.createElement("span", { className: "material-symbols-outlined" }, "close"))), !isReadOnly && !isPending && ((!requiresWorkflow) || doc.isApproved || (currentUserId && doc.submittedBy === currentUserId) || isPMOrAdmin) && (isPMOrAdmin || !doc.submittedBy || doc.submittedBy === currentUserId) && React.createElement(Fragment, null, canEdit && React.createElement("button", { onClick: () => onEdit(doc), className: "action-icon edit", "aria-label": t('edit') }, React.createElement("span", { className: "material-symbols-outlined" }, "edit")), canDelete && React.createElement("button", { onClick: () => onDelete(doc.id), className: "action-icon delete", "aria-label": t('delete') }, React.createElement("span", { className: "material-symbols-outlined" }, "delete")))));
        })
        : React.createElement("tr", null, React.createElement("td", { colSpan: 9 + (hideApprovalStatus ? 0 : 1), style: { textAlign: 'center' } }, t('noDocuments')))))));
};
/** The backend sends the status as its name or its number. */
const publicationStatusOf = (p: BackendSchedulePublication): 'Draft' | 'Published' | 'HasUnpublishedChanges' =>
    p.status === 1 || p.status === 'Published' ? 'Published' : p.status === 2 || p.status === 'HasUnpublishedChanges' ? 'HasUnpublishedChanges' : 'Draft';
export const ProjectScheduleTab = ({ project, users, calendars, isReadOnly = false, currentUser, saveRef, publishRef, onDirtyChange, onSavingChange, onPublishingChange }: {
    project: Project;
    users: User[];
    calendars: any[];
    isReadOnly?: boolean;
    currentUser?: User | null;
    /** The toolbar's save button asks this tab to send its pending edits now. */
    saveRef?: React.MutableRefObject<(() => Promise<boolean> | boolean) | null>;
    /** Tells the page whether the working copy holds edits that were not saved (so leaving the tab can warn). */
    onDirtyChange?: (dirty: boolean) => void;
    onSavingChange?: (saving: boolean) => void;
    /** The toolbar's «ارسال» button asks this tab to publish the saved schedule (after saving what is unsaved and confirming). */
    publishRef?: React.MutableRefObject<(() => Promise<boolean> | boolean) | null>;
    onPublishingChange?: (publishing: boolean) => void;
}): ReactElement => {
    const { t, language } = useContext(LocalizationContext);
    // The working copy: every structural edit lives here until the toolbar's save sends them as one change set. `copy` is null until the
    // editing plan (with its version, lock and work calendar) has been read; until then the table shows the project's plan, read-only.
    const [copy, setCopy] = useState<WorkingCopy | null>(null);
    const [loadFailure, setLoadFailure] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [publication, setPublication] = useState<BackendSchedulePublication | null>(null);
    // The status of every activity, from the backend (one request for the whole project); never decided here.
    const [activityStates, setActivityStates] = useState<Map<string, BackendActivityState>>(new Map());
    const [publishPreview, setPublishPreview] = useState<BackendSchedulePublication | null>(null);
    const [publishing, setPublishing] = useState(false);
    const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({ "project-root": true });
    const [selectedWbsLevel, setSelectedWbsLevel] = useState<number>(1);
    const [ganttModalOpen, setGanttModalOpen] = useState(false);
    const [wbsModalOpen, setWbsModalOpen] = useState(false);
    const [progressChartModalOpen, setProgressChartModalOpen] = useState(false);
    const [msProjectModalOpen, setMsProjectModalOpen] = useState(false);
    const [msProjectExportModalOpen, setMsProjectExportModalOpen] = useState(false);
    const [detailsModalActivity, setDetailsModalActivity] = useState<ProjectActivity | null>(null);
    const teamMembers = useMemo(() => {
        const ids = project?.teamMemberIds || [];
        const assignableUsers = users.filter(u => ids.includes(u.id));
        return assignableUsers;
    }, [users, project?.teamMemberIds]);
    const projectCalendar = useMemo(() => {
        return pickCalendar(calendars, project.calendarId)!;
    }, [calendars, project.calendarId]);
    // The plan as the working copy now stands, calculated here with the server's own formulas (dates, floats, weights, WBS codes, progress
    // of every parent and of the project root). A copy that cannot be calculated (a loop in the links) keeps the last good schedule.
    const recalculated = useMemo(() => (copy ? recalculate(copy) : null), [copy]);
    const localSchedule = useMemo<ProjectActivity[]>(
        () => recalculated ? toUiPlan(recalculated.plan).schedule : project.schedule || [],
        [recalculated, project.schedule]);
    const processedSchedule = useMemo(() => {
        const projectWithLocalSchedule = { ...project, schedule: localSchedule };
        const { rootNode } = calculateScheduleTreeAndProgress(projectWithLocalSchedule, projectCalendar, project.weightingType, project.plannedProgressType);
        return rootNode ? [rootNode] : [];
    }, [localSchedule, project, projectCalendar]);
    const maxScheduleLevel = useMemo(() => {
        let maxLvl = 1;
        const findMax = (nodes: ProjectActivity[] | undefined, lvl: number) => {
            if (!nodes || nodes.length === 0)
                return;
            nodes.forEach(n => {
                if (n.id !== 'project-root') {
                    if (lvl > maxLvl)
                        maxLvl = lvl;
                    if (n.children && n.children.length > 0) {
                        findMax(n.children, lvl + 1);
                    }
                }
                else {
                    if (n.children && n.children.length > 0) {
                        findMax(n.children, 1);
                    }
                }
            });
        };
        findMax(processedSchedule, 0);
        return Math.max(1, maxLvl);
    }, [processedSchedule]);
    const applyLevelCollapse = useCallback((targetLevel: number, rootNodeToUse?: ProjectActivity | null) => {
        const root = rootNodeToUse !== undefined ? rootNodeToUse : (processedSchedule[0] || null);
        if (!root) {
            setExpandedRows({ "project-root": true });
            return;
        }
        const newExpanded: Record<string, boolean> = { 'project-root': true };
        const traverse = (node: ProjectActivity, currentLevel: number) => {
            if (node.id !== 'project-root') {
                if (currentLevel < targetLevel) {
                    newExpanded[node.id] = true;
                }
                else {
                    newExpanded[node.id] = false;
                }
            }
            if (node.children && node.children.length > 0) {
                node.children.forEach(child => traverse(child, (node.id === 'project-root') ? 1 : currentLevel + 1));
            }
        };
        traverse(root, 0);
        setExpandedRows(newExpanded);
    }, [processedSchedule]);
    const handleWbsLevelChange = (newLevel: number) => {
        setSelectedWbsLevel(newLevel);
        applyLevelCollapse(newLevel, processedSchedule[0]);
    };
    const registers = useProjects();
    const projectRef = useRef(project);
    projectRef.current = project;
    const copyRef = useRef(copy);
    copyRef.current = copy;
    const dirtyCopy = !!copy && isWorkingCopyDirty(copy);
    // The schedule is saved directly by its owner and manager (the backend refuses anyone else); nothing here waits for approval.
    const structuralReadOnly = isReadOnly || !copy || saving;
    useEffect(() => { onDirtyChange?.(dirtyCopy); }, [dirtyCopy, onDirtyChange]);
    useEffect(() => { onSavingChange?.(saving); }, [saving, onSavingChange]);
    useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
    const report = (outcome: {
        ok: boolean;
        message?: string;
    }) => {
        if (!outcome.ok)
            void appAlert(outcome.message || (language === 'fa' ? 'انجام نشد.' : 'The change could not be made.'));
        return outcome.ok;
    };
    // Reading the editing plan changes nothing and never replaces edits that are waiting in the working copy: only the progress figures
    // (reports approved elsewhere) are merged into a copy that holds edits.
    const loadPlan = useCallback(async () => {
        const loaded = await registers.loadSchedulePlan(projectRef.current.id);
        if (!loaded.ok || !loaded.plan) {
            setLoadFailure(loaded.message || (language === 'fa' ? 'زمان‌بندی پروژه بارگذاری نشد.' : 'The schedule could not be loaded.'));
            return;
        }
        setLoadFailure(null);
        const plan = loaded.plan;
        setCopy(prev => (prev && isWorkingCopyDirty(prev) ? mergeProgress(prev, plan) : createWorkingCopy(plan)));
    }, [registers, language]);
    useEffect(() => { void loadPlan(); }, [project.id]);
    // The project's plan changed elsewhere (a progress report was approved ...): read it again unless it was this tab's own save.
    const ownRefresh = useRef(false);
    const prevScheduleRef = useRef(project.schedule);
    useEffect(() => {
        if (project.schedule === prevScheduleRef.current)
            return;
        prevScheduleRef.current = project.schedule;
        if (ownRefresh.current) {
            ownRefresh.current = false;
            return;
        }
        void loadPlan();
    }, [project.schedule, loadPlan]);
    const handleUpdate = (id: string, field: keyof ProjectActivity, value: any) => {
        // The official actual progress is never edited here: it changes only when a report of the person responsible is approved.
        if (field === 'actualProgress')
            return;
        if (structuralReadOnly || !EDITABLE_FIELDS.includes(field))
            return;
        setCopy(prev => (prev ? applyUiEdit(prev, id, field, value, (project.weightingType ?? 'manual') === 'manual') : prev));
    };
    const handleAddActivity = (parentId: string | null) => {
        if (structuralReadOnly)
            return;
        const count = localSchedule.filter(x => (x.parentId ?? null) === parentId).length;
        const name = `${t('newActivity')} ${language === 'fa' ? toPersianDigits(count + 1) : count + 1}`;
        const manager = projectRef.current.projectManagerId;
        setCopy(prev => {
            if (!prev)
                return prev;
            const added = addWorkingActivity(prev, parentId, name);
            const created = added.activities[added.activities.length - 1];
            return manager ? { ...added, activities: added.activities.map(a => (a.id === created.id ? { ...a, approverUserId: String(manager) } : a)) } : added;
        });
        if (parentId)
            setExpandedRows(prev => ({ ...prev, [parentId]: true }));
    };
    const handleDeleteActivity = async (id: string) => {
        if (structuralReadOnly || !await appConfirm(t('confirmActivityDelete')))
            return;
        setCopy(prev => (prev ? removeWorkingActivity(prev, id) : prev));
    };
    const handleSaveActivityDetails = (updatedActivity: ProjectActivity) => {
        if (structuralReadOnly)
            return;
        const before = localSchedule.find(a => a.id === updatedActivity.id);
        const manual = (project.weightingType ?? 'manual') === 'manual';
        setCopy(prev => {
            if (!prev)
                return prev;
            let next: WorkingCopy = prev;
            for (const field of EDITABLE_FIELDS) {
                if (!before || (before as any)[field] === (updatedActivity as any)[field])
                    continue;
                next = applyUiEdit(next, updatedActivity.id, field, (updatedActivity as any)[field], manual);
            }
            return next;
        });
        setDetailsModalActivity(null);
    };
    const loadPublication = useCallback(async (): Promise<BackendSchedulePublication | null> => {
        const [loaded, states] = await Promise.all([
            registers.loadSchedulePublication(projectRef.current.id),
            registers.loadActivityStates(projectRef.current.id),
        ]);
        if (states.ok && states.states)
            setActivityStates(new Map(states.states.map(state => [state.activityId, state])));
        if (loaded.ok && loaded.publication) {
            setPublication(loaded.publication);
            return loaded.publication;
        }
        return null;
    }, [registers]);
    // The toolbar's save: everything changed since the plan was read goes to the backend as ONE change set. It is saved directly (only the project's
    // owner and manager may; the backend refuses anyone else) - the schedule never goes through the approval workflow.
    // Nothing changed: nothing is sent.
    const saveSchedule = useCallback(async (): Promise<boolean> => {
        const current = copyRef.current;
        if (!current || saving)
            return false;
        const set = buildChangeSet(current);
        if (!set)
            return true;
        const calculation = recalculate(current);
        if (calculation.error) {
            void appAlert(language === 'fa' ? 'زمان‌بندی با این تغییرات قابل محاسبه نیست (مثلاً وابستگی حلقوی). پیش از ذخیره اصلاح کنید.' : calculation.error);
            return false;
        }
        setSaving(true);
        ownRefresh.current = true;
        const outcome = await registers.saveScheduleChanges(projectRef.current.id, set.body);
        setSaving(false);
        if (!outcome.ok || !outcome.response) {
            ownRefresh.current = false;
            void appAlert(outcome.message || (language === 'fa' ? 'ذخیره‌ی زمان‌بندی انجام نشد.' : 'The schedule could not be saved.'));
            // The schedule was locked or changed by someone else meanwhile: read it again for the banner / the new version; the edits stay.
            if (outcome.code === 'schedule.stale')
                void loadPlan();
            return false;
        }
        const result = outcome.response;
        setCopy(createWorkingCopy(result.plan));
        const unchanged = result.outcome === 0 || result.outcome === 'Unchanged';
        void appAlert(unchanged ? 'تغییری برای ذخیره وجود نداشت.' : 'تغییرات زمان‌بندی پروژه با موفقیت ذخیره شد.');
        void loadPublication();
        return true;
    }, [registers, saving, language, loadPlan, loadPublication]);
    if (saveRef)
        saveRef.current = saveSchedule;
    useEffect(() => () => { if (saveRef) saveRef.current = null; }, [saveRef]);
    // ---- publishing («ارسال»): the saved (draft) schedule is handed to the people responsible. Not an approval: nothing here starts a workflow.
    // Also when a report was sent or decided (the register of progress reports changed): the statuses are read again from the backend.
    const progressUpdatesVersion = registers.progressUpdates;
    useEffect(() => { void loadPublication(); }, [project.id, progressUpdatesVersion, loadPublication]);
    useEffect(() => { onPublishingChange?.(publishing); }, [publishing, onPublishingChange]);
    const requestPublish = useCallback(async (): Promise<boolean> => {
        if (publishing)
            return false;
        // Unsaved edits are never sent half-way: they are saved first (or the sending is dropped).
        if (copyRef.current && isWorkingCopyDirty(copyRef.current)) {
            if (!await appConfirm('تغییرات ذخیره‌نشده‌ای در برنامه زمان‌بندی وجود دارد. برای ارسال، ابتدا باید ذخیره شوند. اکنون ذخیره شود؟'))
                return false;
            if (!await saveSchedule())
                return false;
        }
        const current = await loadPublication();
        if (!current) {
            void appAlert('وضعیت ارسال برنامه زمان‌بندی دریافت نشد. دوباره تلاش کنید.');
            return false;
        }
        setPublishPreview(current);
        return true;
    }, [publishing, saveSchedule, loadPublication]);
    const confirmPublish = async () => {
        setPublishing(true);
        const outcome = await registers.publishSchedule(projectRef.current.id);
        setPublishing(false);
        if (!outcome.ok) {
            void appAlert(outcome.message || 'ارسال برنامه زمان‌بندی انجام نشد.');
            return;
        }
        setPublishPreview(null);
        if (outcome.publication)
            setPublication(outcome.publication);
        void appAlert('برنامه زمان‌بندی با موفقیت ارسال شد و فعالیت‌ها در کارتابل وظایف مسئولین قرار گرفتند.');
    };
    if (publishRef)
        publishRef.current = requestPublish;
    useEffect(() => () => { if (publishRef) publishRef.current = null; }, [publishRef]);
    const reloadDiscarding = async () => {
        if (dirtyCopy && !await appConfirm('تغییرات ذخیره‌نشده‌ی شما کنار گذاشته می‌شود و آخرین نسخه‌ی زمان‌بندی بارگذاری می‌شود. ادامه می‌دهید؟'))
            return;
        setCopy(null);
        await loadPlan();
    };
    const flatProcessedSchedule = useMemo(() => {
        const list: ProjectActivity[] = [];
        const dive = (nodes: ProjectActivity[]) => {
            nodes.forEach(node => {
                list.push(node);
                if (node.children)
                    dive(node.children);
            });
        };
        dive(processedSchedule);
        return list;
    }, [processedSchedule]);
    const reportsByActivity = useMemo(() => latestReportsByActivity(registers.progressUpdates, project.id), [registers.progressUpdates, project.id]);
    const activityForModal = useMemo(() => {
        if (!detailsModalActivity)
            return null;
        return flatProcessedSchedule.find(a => a.id === detailsModalActivity.id);
    }, [detailsModalActivity, flatProcessedSchedule]);
    const toggleRow = (id: string) => setExpandedRows(prev => ({ ...prev, [id]: !prev[id] }));
    const renderTaskRows = (): ReactElement[] => {
        const rows: ReactElement[] = [];
        const continuingBranches: number[] = [];
        const renderSiblings = (tasks: ProjectActivity[], depth: number) => tasks.forEach((task, index) => {
            const isExpanded = !!expandedRows[task.id];
            const hasChildren = !!task.children?.length;
            const hasNextSibling = index < tasks.length - 1;
            const isRoot = task.id === 'project-root';
            rows.push(React.createElement("tr", { key: task.id, className: `task-row ${task.isParent ? 'parent-task summary-row' : 'child-task'}` },
                <td className="schedule-hierarchy-cell" style={{ '--wbs-depth': depth } as React.CSSProperties}>
                    <span className={`schedule-hierarchy-guides${depth > 0 ? ' has-branch' : ''}`} aria-hidden="true">
                        {continuingBranches.map(branchDepth => (
                            <span key={branchDepth} className="schedule-hierarchy-line"
                                style={{ '--wbs-line-depth': branchDepth } as React.CSSProperties} />
                        ))}
                        {depth > 0 && (
                            <span className={`schedule-hierarchy-line${hasNextSibling ? '' : ' ends-at-node'}`}
                                style={{ '--wbs-line-depth': depth - 1 } as React.CSSProperties} />
                        )}
                        {isExpanded && hasChildren && <span className="schedule-hierarchy-line starts-at-node" />}
                    </span>
                    <div className="task-name-cell">
                        <span className="schedule-hierarchy-toggle">
                            {hasChildren && (
                                <button type="button" className="expand-collapse-icon" onClick={() => toggleRow(task.id)}
                                    aria-expanded={isExpanded} aria-label={task.name}>
                                    <span className="material-symbols-outlined" aria-hidden="true">
                                        {isExpanded ? 'expand_more' : (language === 'fa' ? 'chevron_left' : 'chevron_right')}
                                    </span>
                                </button>
                            )}
                        </span>
                        {isRoot ? <strong>{task.name}</strong> : (
                            <input type="text" value={task.name} title={task.name}
                                onChange={e => handleUpdate(task.id, 'name', e.target.value)} disabled={structuralReadOnly} />
                        )}
                    </div>
                </td>, React.createElement("td", null, task.id !== 'project-root' && !task.isParent && !structuralReadOnly ?
                    React.createElement("input", {
                        type: language === 'fa' ? "text" : "number",
                        min: 1,
                        value: language === 'fa' ? toPersianDigits(task.duration || '') : (task.duration || ''),
                        onChange: (e: ChangeEvent<HTMLInputElement>) => {
                            const val = e.target.value;
                            const engVal = val.replace(/[۰-۹]/g, d => String(['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'].indexOf(d)));
                            const parsed = parseInt(engVal.replace(/[^0-9]/g, '')) || 0;
                            handleUpdate(task.id, 'duration', Math.max(1, parsed));
                        },
                        className: "short-input",
                        disabled: structuralReadOnly
                    })
                    : (language === 'fa' ? toPersianDigits(task.duration || 0) : (task.duration || 0))), React.createElement("td", null, task.startDate ? formatDate(task.startDate, language) : ''), React.createElement("td", null, task.endDate ? formatDate(task.endDate, language) : ''), React.createElement("td", null, task.id !== 'project-root' && !task.isParent && project.weightingType === 'manual' && !structuralReadOnly ?
                    React.createElement("input", {
                        type: language === 'fa' ? "text" : "number",
                        min: 0,
                        max: 100,
                        value: language === 'fa' ? toPersianDigits(task.weight ?? '') : (task.weight ?? ''),
                        onChange: (e: ChangeEvent<HTMLInputElement>) => {
                            const val = e.target.value;
                            const engVal = val.replace(/[۰-۹]/g, d => String(['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'].indexOf(d)));
                            const parsed = parseInt(engVal.replace(/[^0-9]/g, '')) || 0;
                            if (parsed > 100 || parsed < 0)
                                    void appAlert(language === 'fa' ? 'مقدار باید بین ۰ تا ۱۰۰ باشد؛ به نزدیک‌ترین حد مجاز ثبت شد.' : 'The value must be between 0 and 100; the nearest allowed value was used.');
                                handleUpdate(task.id, 'weight', Math.min(100, Math.max(0, parsed)));
                        },
                        className: "weight-input",
                        style: { width: '50px', textAlign: 'center' },
                        disabled: structuralReadOnly
                    })
                    : (language === 'fa' ? toPersianDigits(Math.round(task.weight || 0)) : Math.round(task.weight || 0))), React.createElement("td", null, task.id !== 'project-root' && !task.isParent && !structuralReadOnly ? React.createElement("select", { value: task.assignedToId || '', onChange: (e: ChangeEvent<HTMLSelectElement>) => handleUpdate(task.id, 'assignedToId', e.target.value || null), disabled: structuralReadOnly }, React.createElement("option", { value: "" }, "-"), teamMembers.map(m => React.createElement("option", { key: m.id, value: m.id }, m.username))) : (teamMembers.find(m => m.id === task.assignedToId)?.username || '-')), React.createElement("td", null, (() => {
                    if (task.id === 'project-root')
                        return '';
                    const effectiveApproverId = task.approver1Id ?? project?.projectManagerId;
                    const approverUser = users?.find(u => String(u.id) === String(effectiveApproverId));
                    return approverUser ? (approverUser.name ? `${approverUser.name} (${approverUser.username})` : approverUser.username) : '-';
                })()), React.createElement("td", null, task.id === 'project-root' ?
                    React.createElement(ProgressBar, { value: task.plannedProgress || 0, type: 'planned' }) :
                    `${language === 'fa' ? toPersianDigits(Math.round(task.plannedProgress || 0)) : Math.round(task.plannedProgress || 0)}%`), React.createElement("td", null, task.id === 'project-root' ?
                    React.createElement(ProgressBar, { value: task.actualProgress || 0, type: 'actual' }) :
                        `${language === 'fa' ? toPersianDigits(Math.round(task.actualProgress || 0)) : Math.round(task.actualProgress || 0)}%`), React.createElement("td", { className: "status-cell", style: { whiteSpace: 'nowrap' } }, task.id !== 'project-root' && (() => {
                    const state = activityStates.get(task.id);
                    if (!state) return null;
                    return React.createElement(Fragment, null, state.isGroup ? React.createElement(ChildrenSummary, { state }) : React.createElement(ActivityStatusBadge, { status: state.status }), state.hasUnpublishedChanges && state.isPublished ? React.createElement(UnsentChangesMarker, null) : null);
                })()), React.createElement("td", { className: "action-cell" }, task.id !== 'project-root' && React.createElement(Fragment, null, React.createElement("button", { onClick: () => setDetailsModalActivity(task), className: "action-icon", title: t('activityDetails') }, React.createElement("span", { className: "material-symbols-outlined" }, "info")), !task.isParent && React.createElement(ProgressReportStatusButton, { key: "report-status", report: reportsByActivity.get(task.id), projectId: project.id, projectName: project.name, activityName: task.name, responsibleName: teamMembers.find(m => m.id === task.assignedToId)?.username }), !structuralReadOnly && React.createElement("button", { onClick: () => handleAddActivity(task.id), className: "action-icon add-sub-item-icon", title: t('addSubActivity') }, React.createElement("span", { className: "material-symbols-outlined" }, "add_task")), !structuralReadOnly && React.createElement("button", { onClick: () => handleDeleteActivity(task.id), className: "action-icon delete", title: t('deleteActivity') }, React.createElement("span", { className: "material-symbols-outlined" }, "delete"))))));
            if (isExpanded && task.children) {
                // A following sibling keeps this branch running through the entire visible subtree.
                if (depth > 0 && hasNextSibling)
                    continuingBranches.push(depth - 1);
                renderSiblings(task.children, depth + 1);
                if (depth > 0 && hasNextSibling)
                    continuingBranches.pop();
            }
        });
        renderSiblings(processedSchedule, 0);
        return rows;
    };
    const banners = [
        loadFailure ? React.createElement("div", { key: "load", className: "info-banner", role: "alert", style: { margin: '0 0 1rem', padding: '0.75rem 1rem', borderRadius: '10px', background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b' } },
            loadFailure, " ", React.createElement("button", { type: "button", className: "action-button", onClick: () => void loadPlan() }, language === 'fa' ? 'تلاش دوباره' : 'Retry')) : null,
        recalculated?.error ? React.createElement("div", { key: "calc", className: "info-banner", role: "alert", style: { margin: '0 0 1rem', padding: '0.75rem 1rem', borderRadius: '10px', background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b' } },
            language === 'fa' ? 'با تغییرات فعلی، زمان‌بندی قابل محاسبه نیست (مثلاً وابستگی حلقوی). پیش از ذخیره اصلاح کنید.' : recalculated.error) : null,
        publication ? React.createElement("div", { key: "publication", className: "info-banner", role: "status", "data-testid": "schedule-publication-status", style: { margin: '0 0 1rem', padding: '0.6rem 1rem', borderRadius: '10px', display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap', ...(publicationStatusOf(publication) === 'HasUnpublishedChanges' ? { background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e' } : publicationStatusOf(publication) === 'Published' ? { background: '#f0fdf4', border: '1px solid #bbf7d0', color: '#166534' } : { background: '#f1f5f9', border: '1px solid #cbd5e1', color: '#334155' }) } },
            React.createElement("strong", null, publicationStatusOf(publication) === 'Draft' ? 'وضعیت برنامه: پیش‌نویس' : publicationStatusOf(publication) === 'Published' ? 'وضعیت برنامه: ارسال‌شده' : 'وضعیت برنامه: دارای تغییرات ارسال‌نشده'),
            publicationStatusOf(publication) === 'HasUnpublishedChanges' ? React.createElement("span", null, 'تغییرات برنامه زمان‌بندی ذخیره شده‌اند، اما هنوز برای مسئولین فعالیت‌ها ارسال نشده‌اند.') : null,
            publicationStatusOf(publication) === 'Draft' ? React.createElement("span", null, 'این برنامه هنوز برای مسئولین فعالیت‌ها ارسال نشده است.') : null,
            publication.publishedAtUtc ? React.createElement("span", null, `آخرین ارسال: ${formatDateTime(publication.publishedAtUtc, 'fa')}`) : null) : null,
        dirtyCopy ? React.createElement("div", { key: "dirty", className: "info-banner", role: "status", style: { margin: '0 0 1rem', padding: '0.5rem 1rem', borderRadius: '10px', background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e40af', display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' } },
            React.createElement("span", null, 'تغییرات زمان‌بندی هنوز ذخیره نشده است؛ با دکمه‌ی ذخیره‌ی بالای صفحه ذخیره کنید.'),
            React.createElement("button", { type: "button", className: "action-button", onClick: () => void reloadDiscarding() }, 'کنار گذاشتن تغییرات')) : null,
    ];
    return (React.createElement("div", null, ...banners, publishPreview && React.createElement(SchedulePublishModal, { publication: publishPreview, busy: publishing, onConfirm: () => void confirmPublish(), onClose: () => setPublishPreview(null) }), activityForModal && React.createElement(ActivityDetailsModal, {
        activity: activityForModal,
        allActivities: flatProcessedSchedule,
        onSave: handleSaveActivityDetails,
        onClose: () => setDetailsModalActivity(null),
        users: users
    }), ganttModalOpen && processedSchedule[0] && React.createElement(GanttChartModal, { activities: processedSchedule, project: project, onClose: () => setGanttModalOpen(false) }), wbsModalOpen && processedSchedule[0] && React.createElement(WBSModal, {
        root: processedSchedule[0],
        onClose: () => setWbsModalOpen(false),
        onNodeClick: (activity) => {
            setDetailsModalActivity(activity);
            setWbsModalOpen(false);
        }
    }), progressChartModalOpen && processedSchedule[0] && React.createElement(ProgressChartModal, {
        activities: processedSchedule,
        project,
        calendar: projectCalendar,
        onClose: () => setProgressChartModalOpen(false)
    }), null, React.createElement(MsProjectImportModal, {
        project,
        isOpen: msProjectModalOpen,
        onClose: () => setMsProjectModalOpen(false),
        onImport: async (file, replaceExisting) => {
            const outcome = await registers.importMsProject(project.id, file, replaceExisting);
            await loadPlan();
            return outcome;
        }
    }), React.createElement(MsProjectExportModal, {
        project,
        isOpen: msProjectExportModalOpen,
        onClose: () => setMsProjectExportModalOpen(false),
        onExport: fileName => registers.exportMsProject(project.id, fileName)
    }), React.createElement("div", { className: "schedule-toolbar", style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' } }, React.createElement("div", { className: "toolbar-actions-left", style: { display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' } }, !structuralReadOnly && React.createElement("button", { className: "action-button", onClick: () => handleAddActivity(null), title: t('createMainActivity'), style: { padding: '0.6rem' } }, React.createElement("span", { className: "material-symbols-outlined" }, "playlist_add")), React.createElement("button", { className: "action-button", onClick: () => setGanttModalOpen(true), title: t('gantt'), style: { padding: '0.6rem' } }, React.createElement("span", { className: "material-symbols-outlined" }, "align_horizontal_left")), React.createElement("button", { className: "action-button", onClick: () => setWbsModalOpen(true), title: t('wbs'), style: { padding: '0.6rem' } }, React.createElement("span", { className: "material-symbols-outlined" }, "toc")), React.createElement("button", { className: "action-button", onClick: () => setProgressChartModalOpen(true), title: language === 'fa' ? 'نمودار پیشرفت برنامه‌ای (S-Curve)' : 'Planned Progress Chart (S-Curve)', style: { padding: '0.6rem' } }, React.createElement("span", { className: "material-symbols-outlined" }, "monitoring")), !structuralReadOnly && React.createElement("button", {
        className: "action-button",
        onClick: () => {
            // The import replaces / adds activities on the backend at once: it never runs over edits that are not saved yet.
            if (dirtyCopy)
                return void appAlert('تغییرات ذخیره‌نشده‌ی زمان‌بندی وجود دارد. ابتدا آن‌ها را ذخیره کنید، سپس ایمپورت را انجام دهید.');
            setMsProjectModalOpen(true);
        },
        title: language === 'fa' ? 'ایمپورت از Microsoft Project (فایل XML)' : 'Import from Microsoft Project (XML)',
        style: { padding: '0.6rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: '#fff' }
    }, React.createElement("span", { className: "material-symbols-outlined" }, "upload_file")), React.createElement("button", {
        className: "action-button",
        onClick: () => setMsProjectExportModalOpen(true),
        title: language === 'fa' ? 'خروجی به Microsoft Project (فایل XML)' : 'Export to Microsoft Project (XML)',
        style: { padding: '0.6rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: '#fff' }
    }, React.createElement("span", { className: "material-symbols-outlined" }, "file_download")), React.createElement("div", {
        className: "wbs-level-combobox-container"
    }, React.createElement("span", {
        className: "material-symbols-outlined wbs-level-icon",
        title: language === 'fa' ? 'سطح ساختار شکست کار (WBS)' : 'WBS Level'
    }, "account_tree"), React.createElement("span", {
        className: "wbs-level-label"
    }, language === 'fa' ? 'سطح نمایش:' : 'Level:'), React.createElement("select", {
        id: "wbs-level-select",
        className: "wbs-level-select",
        "aria-label": language === 'fa' ? 'انتخاب سطح ساختار شکست کار' : 'Select WBS Level',
        value: selectedWbsLevel,
        onChange: (e: ChangeEvent<HTMLSelectElement>) => {
            const lvl = parseInt(e.target.value, 10) || 1;
            handleWbsLevelChange(lvl);
        }
    }, Array.from({ length: maxScheduleLevel }, (_, i) => i + 1).map(lvl => React.createElement("option", { key: lvl, value: lvl }, language === 'fa' ? `سطح ${toPersianDigits(lvl)}` : `Level ${lvl}`))))), !structuralReadOnly && React.createElement("div", { className: "toolbar-actions-right", style: { marginInlineStart: 'auto' } }, null)), React.createElement("div", { className: "schedule-table-container" }, React.createElement("table", { className: "schedule-table" }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", { className: "th-name" }, t('activityName')), React.createElement("th", { className: "th-short" }, t('durationDays')), React.createElement("th", { className: "th-date" }, t('startDate')), React.createElement("th", { className: "th-date" }, t('endDate')), React.createElement("th", { className: "th-weight" }, t('weight')), React.createElement("th", { className: "th-assign" }, t('assignedTo')), React.createElement("th", { className: "th-assign" }, language === 'fa' ? 'تایید‌کننده' : 'Approver'), React.createElement("th", { className: "th-progress" }, t('plannedPercent')), React.createElement("th", { className: "th-progress" }, t('actualPercent')), React.createElement("th", { className: "th-status" }, 'وضعیت'), React.createElement("th", { className: "th-actions" }, t('actions')))), React.createElement("tbody", null, renderTaskRows())))));
};
export const ProjectKanbanTab = ({ project, users, progressUpdates, onAddKanbanStatusUpdate, isReadOnly = false }: {
    project: Project;
    users: User[];
    progressUpdates: ProgressUpdate[];
    onAddKanbanStatusUpdate?: (projectId: string, taskId: string, newStatus: KanbanStatus, comment: string) => void;
    isReadOnly?: boolean;
}): ReactElement => {
    const { t, language } = useContext(LocalizationContext);
    const registers = useProjects();
    const report = (outcome: {
        ok: boolean;
        message?: string;
    }) => {
        if (!outcome.ok)
            void appAlert(outcome.message || (language === 'fa' ? 'انجام نشد.' : 'The change could not be made.'));
        return outcome.ok;
    };
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [agileChartModalOpen, setAgileChartModalOpen] = useState(false);
    const [editingTask, setEditingTask] = useState<Partial<KanbanTask> | null>(null);
    const [historyModalInfo, setHistoryModalInfo] = useState<{
        taskId: string;
        projectId: string;
    } | null>(null);
    const teamMembers = useMemo(() => {
        const ids = project?.teamMemberIds || [];
        const projectManagerId = project?.projectManagerId;
        const assignableUsers = users.filter(u => ids.includes(u.id) ||
            u.id === projectManagerId ||
            u.role === 'Admin');
        return Array.from(new Map(assignableUsers.map(item => [item['id'], item])).values());
    }, [users, project.teamMemberIds, project.projectManagerId]);
    const handleAddTask = (status: KanbanStatus) => {
        if (isReadOnly)
            return;
        setEditingTask({ status: status, priority: 'Medium', sprintNumber: 1, approver1Id: project.projectManagerId, approver2Id: null, approver3Id: null });
        setIsModalOpen(true);
    };
    const handleEditTask = (task: KanbanTask) => {
        setEditingTask(task);
        setIsModalOpen(true);
    };
    const handleDeleteTask = async (taskId: string) => {
        if (await appConfirm(t('confirmTaskDelete'))) {
            report(await registers.deleteKanbanTask(project.id, taskId));
        }
    };
    const handleSaveTask = async (taskData: KanbanTask) => {
        if (!report(await registers.saveKanbanTask(project.id, taskData)))
            return;
        setIsModalOpen(false);
        setEditingTask(null);
    };
    const handleSendForApproval = (taskId: string) => {
        if (onAddKanbanStatusUpdate) {
            onAddKanbanStatusUpdate(project.id, taskId, 'Doing', t('sendForApproval'));
        }
    };
    const columns: KanbanStatus[] = ['To-Do', 'Doing', 'Done'];
    const columnTranslations: Record<KanbanStatus, TranslationKey> = {
        'To-Do': 'toDo',
        'Doing': 'doing',
        'Done': 'done'
    };
    const tasks = project.kanbanTasks || [];
    return (React.createElement("div", null, React.createElement(KanbanTaskModal, {
        isOpen: isModalOpen,
        onClose: () => setIsModalOpen(false),
        onSave: handleSaveTask,
        task: editingTask,
        teamMembers: teamMembers,
        sprintCount: project.sprintCount || 1
    }), historyModalInfo && React.createElement(KanbanHistoryModal, {
        taskId: historyModalInfo.taskId,
        projectId: historyModalInfo.projectId,
        users: users,
        progressUpdates: progressUpdates,
        onClose: () => setHistoryModalInfo(null),
        projects: [project]
    }), null, agileChartModalOpen && React.createElement(AgileProgressChartModal, {
        project,
        users,
        progressUpdates,
        onClose: () => setAgileChartModalOpen(false)
    }), React.createElement("div", { className: "kanban-toolbar", style: { marginBottom: '1.5rem', display: 'flex', justifyContent: 'flex-start', alignItems: 'center', gap: '0.75rem' } }, !isReadOnly ? null : React.createElement("div", null), React.createElement("button", {
        className: "action-button secondary",
        onClick: () => setAgileChartModalOpen(true),
        title: language === 'fa' ? 'نمودار پیشرفت اسپرینت‌ها (Burn-Up / Burn-Down)' : 'Sprint Progress Chart (Burn-Up / Burn-Down)',
        style: { padding: '0.5rem 0.85rem', display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: 600 }
    }, React.createElement("span", { className: "material-symbols-outlined", style: { fontSize: '1.2rem' } }, "monitoring"))), React.createElement("div", { className: "kanban-board", style: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '1.25rem', alignItems: 'start' } }, columns.map(columnStatus => (React.createElement("div", { key: columnStatus, className: "kanban-column" }, React.createElement("div", { className: "kanban-column-header" }, React.createElement("h3", { className: "kanban-column-title" }, t(columnTranslations[columnStatus])), !isReadOnly && columnStatus === 'To-Do' && (React.createElement("button", { onClick: () => handleAddTask(columnStatus), className: "add-task-btn", "aria-label": t('addTaskTo', { status: t(columnTranslations[columnStatus]) }) }, React.createElement("span", { className: "material-symbols-outlined" }, "add")))), React.createElement("div", { className: "kanban-cards" }, tasks.filter(t => t.status === columnStatus).map(task => {
        const isPending = progressUpdates.some(up => up.taskId === task.id && up.status === 'Pending Approval');
        return React.createElement("div", { key: task.id, className: `kanban-card priority-${task.priority.toLowerCase()}` }, React.createElement("div", { className: "kanban-card-header" }, React.createElement("p", { className: "kanban-card-desc" }, task.description), !isReadOnly && React.createElement("div", { className: "kanban-card-actions" }, React.createElement("button", { onClick: () => setHistoryModalInfo({ taskId: task.id, projectId: project.id }), className: "action-icon history", title: t('history') }, React.createElement("span", { className: "material-symbols-outlined" }, "history")), React.createElement("button", { onClick: () => handleEditTask(task), className: "action-icon edit", title: isPending ? t('updateAlreadyPending') : t('edit'), disabled: isPending || isReadOnly }, React.createElement("span", { className: "material-symbols-outlined" }, "edit")), React.createElement("button", { onClick: () => handleDeleteTask(task.id), className: "action-icon delete", title: isPending ? t('updateAlreadyPending') : t('delete'), disabled: isPending || isReadOnly }, React.createElement("span", { className: "material-symbols-outlined" }, "delete")))), React.createElement("div", { className: "kanban-card-footer" }, React.createElement("div", { className: "kanban-card-detail", title: t('dueDate') }, React.createElement("span", { className: "material-symbols-outlined" }, "event"), React.createElement("span", null, formatDate(task.dueDate, language) || 'N/A')), React.createElement("div", { className: "kanban-card-detail", title: t('assignedTo') }, React.createElement("span", { className: "material-symbols-outlined" }, "person"), React.createElement("span", null, users.find(u => u.id === task.assignedToId)?.username || 'N/A')), React.createElement("div", { className: "kanban-card-detail", title: language === 'fa' ? 'تایید‌کننده' : 'Approver' }, React.createElement("span", { className: "material-symbols-outlined" }, "verified_user"), React.createElement("span", null, (() => {
            const effectiveApproverId = task.approver1Id ?? project?.projectManagerId;
            const approverUser = users.find(u => String(u.id) === String(effectiveApproverId));
            return approverUser?.username || 'N/A';
        })()))), isPending && (React.createElement("div", { className: "kanban-card-pending-tag" }, React.createElement("span", { className: "status-badge status-pending" }, t('pendingApproval')))));
    }), tasks.filter(t => t.status === columnStatus).length === 0 && (React.createElement("div", { className: "kanban-card-placeholder" }, t('noTasksHere'))))))))));
};
export const ProjectSprintsTab = ({ project, users }: {
    project: Project;
    users: User[];
}): ReactElement => {
    const { t, language } = useContext(LocalizationContext);
    const sprints = useMemo(() => {
        const sprintMap: Record<number, KanbanTask[]> = {};
        const backlog: KanbanTask[] = [];
        (project.kanbanTasks || []).forEach(task => {
            const sprintNum = task.sprintNumber;
            if (sprintNum && sprintNum > 0) {
                if (!sprintMap[sprintNum]) {
                    sprintMap[sprintNum] = [];
                }
                sprintMap[sprintNum].push(task);
            }
            else {
                backlog.push(task);
            }
        });
        const sortedSprints = Object.entries(sprintMap).sort(([a], [b]) => Number(a) - Number(b));
        if (backlog.length > 0) {
            sortedSprints.unshift(["0", backlog]); // 0 represents the backlog
        }
        return sortedSprints;
    }, [project.kanbanTasks]);
    const taskPriorityTranslations: Record<TaskPriority, TranslationKey> = { 'Low': 'low', 'Medium': 'medium', 'High': 'high' };
    const kanbanStatusTranslations: Record<KanbanStatus, TranslationKey> = { 'To-Do': 'toDo', 'Doing': 'doing', 'Done': 'done' };
    return React.createElement("div", { className: "sprints-container" }, sprints.length > 0 ? sprints.map(([sprintNum, tasks]) => (React.createElement("div", { key: sprintNum, className: "sprint-group" }, React.createElement("h4", null, Number(sprintNum) > 0 ? `${t('sprintNumber')} ${sprintNum}` : t('unassigned')), React.createElement("div", { className: "table-responsive" }, React.createElement("table", { className: "tab-table" }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", null, t('kanbanDesc')), React.createElement("th", null, t('assignedTo')), React.createElement("th", null, t('importance')), React.createElement("th", null, t('status')), React.createElement("th", null, t('dueDate')))), React.createElement("tbody", null, tasks.map(task => {
        const assignee = users.find(u => u.id === task.assignedToId);
        return React.createElement("tr", { key: task.id }, React.createElement("td", null, task.description), React.createElement("td", null, assignee?.username || t('unassigned')), React.createElement("td", null, t(taskPriorityTranslations[task.priority])), React.createElement("td", null, t(kanbanStatusTranslations[task.status])), React.createElement("td", null, formatDate(task.dueDate, language)));
    }))))))) : React.createElement("p", null, t('noTasksHere')));
};
