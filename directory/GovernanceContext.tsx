import { persianText } from '../tmpb/utils/errorMessages';
import * as React from 'react';
import { withOperations } from '../operations/OperationService';
import { GOVERNANCE_OPERATIONS } from '../operations/contextOperations';
import type {
  Delegation, DynamicWorkflowSettings, ProjectContractPermissions, ProjectInvoicePermissions, VisibilitySettings, WorkflowEntityType, WorkflowStage
} from '../types';
import { useAuth } from './AuthContext';
import { useProjects } from './ProjectsContext';
import type { ProjectOutcome } from './ProjectsContext';
import {
  approvalInboxApi, BackendDelegatedItemType, delegationApi, governanceApi, projectSettingsApi, workflowSettingsApi
} from '../services/backend/governance';
import type {
  BackendAccessMatrix, BackendItemDelegation, BackendProjectSettings, BackendProjectSettingsPatch, BackendWorkflowGroup, BackendWorkflowStep
} from '../services/backend/governance';
import type { BackendInstance } from '../services/backend/registers';
import { BackendInstanceStatus } from '../services/backend/registers';

/** The approval chains the editor shows: one per kind of thing approved (the backend's "groups"). */
export const WORKFLOW_ENTITIES: WorkflowEntityType[] = [
  'charter', 'schedule', 'activity_progress', 'risks', 'stakeholders', 'status_updates', 'delay_reasons', 'documents', 'contracts', 'invoices'
];

/** The project screens call a kind of thing by its tabs (the schedule and the actions tab are both about activity progress). */
export const TABS_OF_ENTITY: Record<WorkflowEntityType, string[]> = {
  charter: ['charter'], schedule: ['schedule'], activity_progress: ['schedule', 'actions'], risks: ['risks'], stakeholders: ['stakeholders'], status_updates: ['status'],
  delay_reasons: ['delays'], documents: ['docs'], contracts: ['contracts'], invoices: ['invoices']
};

export interface ProjectGovernanceView {
  /** Sections the project shows; undefined = all of them. */
  enabledTabs?: string[];
  contractPermissions: ProjectContractPermissions;
  invoicePermissions: ProjectInvoicePermissions;
}

export interface ProjectSettingsPatch {
  /** The kinds of thing whose chain changed, and the project's chains as edited (only the changed kinds are sent). */
  workflow?: { changed: WorkflowEntityType[]; view: ProjectWorkflowView };
  sections?: ProjectGovernanceView;
  weighting?: Omit<NonNullable<BackendProjectSettings['weighting']>, 'projectId' | 'isDefault'>;
}

export interface ProjectWorkflowView {
  /** By tab: true when the project has its own approval chain for it, false when it follows the organisation's. */
  custom: Record<string, boolean>;
  /** The chain that applies per kind of thing (the project's own where it has one). */
  settings: DynamicWorkflowSettings;
}

interface GovernanceState {
  loading: boolean;
  /** Reads the approval chains, switches, project settings, hand-overs and inbox the first time a screen needs them (not on sign-in or refresh). */
  ensureLoaded: (refresh?: boolean) => void;
  /** Only the approval chains, switches and per-project settings (which tabs a project has): no inbox, no hand-overs. */
  ensureSettings: () => void;
  /** The chains and switches plus ONE project's own settings (its sections, contract / invoice access): what an editor needs. */
  ensureProjectSettings: (projectId: string) => void;
  /** The approvals waiting for the user, and the hand-overs: for the tabs that show approve / reject. */
  ensureInbox: () => void;
  /** True once the settings and the first read of the approvals inbox have arrived (after ensureLoaded). */
  loaded: boolean;
  /** True once the approvals inbox itself has been read (it is read only when a screen needs it). */
  inboxLoaded: boolean;
  /** Approvals waiting for the signed-in user - their own and those of the people they stand in for - as the backend lists them. */
  inbox: BackendInstance[];
  /** True when the approval of this subject (the id of the risk, report, contract ...) is waiting for the signed-in user to decide. */
  waitingForMe: (subjectId: string | null | undefined) => boolean;
  refreshInbox: () => Promise<void>;

  /** The organisation's approval chain per kind of thing; a kind nobody has set up shows the standard chain (see `configured`). */
  workflow: DynamicWorkflowSettings;
  /** Whether the backend holds a chain for the kind. Without one, approvals of that kind are not required. */
  configured: Record<WorkflowEntityType, boolean>;
  saveWorkflow: (settings: DynamicWorkflowSettings) => Promise<ProjectOutcome>;
  /** Switches the approval of one kind on (the backend's standard chain) or off (no chain: those things are approved at once). */
  setWorkflowEnabled: (entity: WorkflowEntityType, enabled: boolean) => Promise<ProjectOutcome>;
  applyWorkflowDefaults: () => Promise<ProjectOutcome>;
  loadProjectWorkflow: (projectId: string) => Promise<ProjectWorkflowView | null>;

  /** The organisation's switches. */
  visibility: VisibilitySettings;
  allowApprovedProgress: boolean;
  saveSwitches: (visibility: VisibilitySettings, allowApprovedProgress: boolean) => Promise<ProjectOutcome>;

  projectSettings: Map<string, ProjectGovernanceView>;
  /** A project's settings; one nobody has changed has every section and the backend's default access. */
  settingsOf: (projectId: string) => ProjectGovernanceView;
  /**
   * Saves what changed in a project's settings - approval chains, sections and access, weighting - in ONE request. Only the parts given are
   * sent; the backend checks all of them and saves all or none. What it answers is applied here (no second read).
   */
  updateProjectSettings: (projectId: string, patch: ProjectSettingsPatch) => Promise<ProjectOutcome & { workflow?: ProjectWorkflowView; weighting?: NonNullable<BackendProjectSettings['weighting']> }>;

  delegations: Delegation[];
  /** Reads the signed-in user's hand-overs (one request): for a screen that shows them only when asked to. */
  loadDelegations: () => Promise<void>;
  delegate: (type: Delegation['type'], itemId: string, projectId: string | undefined, delegateeId: string) => Promise<ProjectOutcome>;
  /** Ends a hand-over (and those made after it); resolves with whom the item goes back to. */
  endDelegation: (id: string) => Promise<ProjectOutcome & { restoreToUserId?: string }>;
}

const GovernanceContext = React.createContext<GovernanceState>(null as unknown as GovernanceState);

const fail = (message?: string, code?: string): ProjectOutcome => ({ ok: false, message: persianText(message), code });

const DEFAULT_ACCESS: ProjectContractPermissions = { viewByAdmin: true, viewByPM: true, viewByTeam: true, manageByAdmin: true, manageByPM: true };

const ALL_ON: VisibilitySettings = {
  viewByOwner: true, viewByManagerOrResponsible: true, viewByApprovers: true, viewByResources: true, viewByOrgHeads: true
};

/** A stage's approver as the server's approver key, and back: project roles and the organization chart. */
const KEY_OF_STAGE: Record<string, string> = { ROLE_PM: 'Manager', ROLE_OWNER: 'Owner', ORG_MANAGER: 'OrgManager', ORG_MANAGER2: 'OrgManager2' };
const STAGE_OF_KEY: Record<string, string> = Object.fromEntries(Object.entries(KEY_OF_STAGE).map(([stage, key]) => [key, stage]));

export const approverKeyOf = (approverId: WorkflowStage['approverId']): string | null => {
  const id = String(approverId);
  if (KEY_OF_STAGE[id]) return KEY_OF_STAGE[id];
  if (id.startsWith('POST:')) return 'Post:' + id.slice(5);
  if (id.startsWith('POS:')) return 'Pos:' + id.slice(4);
  return null;
};

const stageApproverOf = (key: string | null | undefined): WorkflowStage['approverId'] => {
  if (!key) return 'ROLE_PM';
  if (STAGE_OF_KEY[key]) return STAGE_OF_KEY[key];
  if (key.startsWith('Post:')) return 'POST:' + key.slice(5);
  if (key.startsWith('Pos:')) return 'POS:' + key.slice(4);
  return 'ROLE_PM';
};

const stageOf = (key: WorkflowEntityType, step: BackendWorkflowStep, index: number): WorkflowStage => ({
  id: `${key}_${index + 1}`,
  stageNumber: index + 1,
  stageTitle: step.name,
  approverId: step.approverUserId ?? stageApproverOf(step.approverKey)
});

const stepOf = (stage: WorkflowStage): BackendWorkflowStep => {
  const placeholder = approverKeyOf(stage.approverId);
  return {
    name: stage.stageTitle,
    approverUserId: placeholder ? null : String(stage.approverId),
    approverKey: placeholder,
    isOptional: false
  };
};

const toSettings = (groups: BackendWorkflowGroup[], pick: (g: BackendWorkflowGroup) => BackendWorkflowStep[]): DynamicWorkflowSettings =>
  Object.fromEntries(WORKFLOW_ENTITIES.map(key => {
    const group = groups.find(g => g.key === key);
    return [key, (group ? pick(group) : []).map((step, i) => stageOf(key, step, i))];
  })) as unknown as DynamicWorkflowSettings;

const emptySettings = (): DynamicWorkflowSettings =>
  Object.fromEntries(WORKFLOW_ENTITIES.map(key => [key, [] as WorkflowStage[]])) as unknown as DynamicWorkflowSettings;

const allUnconfigured = () => Object.fromEntries(WORKFLOW_ENTITIES.map(key => [key, false])) as Record<WorkflowEntityType, boolean>;

const toMatrix = (m: BackendAccessMatrix): ProjectContractPermissions => ({
  viewByAdmin: m.viewByAdmin, viewByPM: m.viewByPM, viewByTeam: m.viewByTeam, manageByAdmin: m.manageByAdmin, manageByPM: m.manageByPM
});

const fromMatrix = (m: ProjectContractPermissions | undefined): BackendAccessMatrix | null => m ? {
  viewByAdmin: !!m.viewByAdmin, viewByPM: !!m.viewByPM, viewByTeam: !!m.viewByTeam, manageByAdmin: !!m.manageByAdmin, manageByPM: !!m.manageByPM
} : null;

const ITEM_TYPE_NAME: Record<number, Delegation['type']> = {
  [BackendDelegatedItemType.waterfall]: 'waterfall', [BackendDelegatedItemType.agile]: 'agile', [BackendDelegatedItemType.action]: 'action'
};

const toUiDelegation = (d: BackendItemDelegation): Delegation => ({
  id: d.id,
  type: ITEM_TYPE_NAME[d.itemType] ?? 'waterfall',
  itemId: d.itemId,
  projectId: d.projectId ?? undefined,
  delegatorId: d.delegatorUserId,
  delegateeId: d.delegateUserId,
  delegationDate: d.delegatedAtUtc,
  isActive: d.isActive
});

/** Approval chains, who sees what, hand-overs of work and per-project switches - all as the backend holds them. */
export const GovernanceProvider = ({ children }: { children: React.ReactNode }) => {
  const { session } = useAuth();
  const projects = useProjects().projects;

  const [loading, setLoading] = React.useState(false);
  const [inbox, setInbox] = React.useState<BackendInstance[]>([]);
  const [groups, setGroups] = React.useState<BackendWorkflowGroup[]>([]);
  const [visibility, setVisibility] = React.useState<VisibilitySettings>(ALL_ON);
  const [allowApprovedProgress, setAllowApprovedProgress] = React.useState(false);
  const [projectSettings, setProjectSettings] = React.useState<Map<string, ProjectGovernanceView>>(new Map());
  const [delegations, setDelegations] = React.useState<Delegation[]>([]);
  /** A screen asked for these settings (see ensureLoaded); until then nothing is read. */
  const [wanted, setWanted] = React.useState(0);
  const [wantedInbox, setWantedInbox] = React.useState(0);
  const [settingsLoaded, setSettingsLoaded] = React.useState(false);
  const [inboxLoaded, setInboxLoaded] = React.useState(false);
  const ensureSettings = React.useCallback(() => setWanted(value => Math.max(1, value)), []);
  const [wantedBasics, setWantedBasics] = React.useState(0);
  const wantedProjects = React.useRef(new Set<string>());
  const loadedProjects = React.useRef(new Set<string>());
  const [wantedProjectIds, setWantedProjectIds] = React.useState<string[]>([]);
  const ensureProjectSettings = React.useCallback((projectId: string) => {
    setWantedBasics(value => Math.max(1, value));
    if (!projectId || wantedProjects.current.has(projectId)) return;
    wantedProjects.current.add(projectId);
    setWantedProjectIds(ids => [...ids, projectId]);
  }, []);
  const ensureInbox = React.useCallback(() => setWantedInbox(value => Math.max(1, value)), []);
  const ensureLoaded = React.useCallback((refresh = false) => {
    if (refresh) setInboxLoaded(false);
    setWanted(value => refresh ? value + 1 : Math.max(1, value));
    setWantedInbox(value => refresh ? value + 1 : Math.max(1, value));
  }, []);

  const inboxSequence = React.useRef(0);
  const delegationSequence = React.useRef(0);
  const identity = `${session?.user.id ?? ''}|${session?.user.tenantId ?? ''}`;
  const identityRef = React.useRef(identity);
  identityRef.current = identity;

  const refreshInbox = React.useCallback(async () => {
    if (!session) return;
    const sequence = ++inboxSequence.current;
    const who = identityRef.current;
    const list = await approvalInboxApi.list();
    if (sequence !== inboxSequence.current || who !== identityRef.current) return;
    if (list.ok) setInbox((list.value ?? []).filter(i => i.status === BackendInstanceStatus.InProgress));
  }, [session]);

  const loadGroups = React.useCallback(async () => {
    const result = await workflowSettingsApi.groups();
    if (result.ok) setGroups(result.value ?? []);
  }, []);

  const loadSwitches = React.useCallback(async () => {
    const result = await governanceApi.settings();
    if (!result.ok || !result.value) return;
    setVisibility({ ...ALL_ON, ...result.value.visibility });
    setAllowApprovedProgress(!!result.value.allowConfirmedProgressOnRejection);
  }, []);

  const loadProjectSettings = React.useCallback(async () => {
    const result = await governanceApi.projectSettings();
    if (!result.ok) return;
    setProjectSettings(new Map((result.value ?? []).map(p => [p.projectId, {
      enabledTabs: p.enabledTabs ?? undefined,
      contractPermissions: toMatrix(p.contractAccess),
      invoicePermissions: toMatrix(p.invoiceAccess)
    }] as const)));
  }, []);

  const loadOneProjectSettings = React.useCallback(async (projectId: string) => {
    const result = await governanceApi.projectSettingsOf(projectId);
    if (!result.ok || !result.value) { loadedProjects.current.delete(projectId); wantedProjects.current.delete(projectId); return; }
    const p = result.value;
    setProjectSettings(previous => new Map(previous).set(p.projectId, {
      enabledTabs: p.enabledTabs ?? undefined,
      contractPermissions: toMatrix(p.contractAccess),
      invoicePermissions: toMatrix(p.invoiceAccess)
    }));
  }, []);

  const loadDelegations = React.useCallback(async () => {
    const sequence = ++delegationSequence.current;
    const who = identityRef.current;
    const result = await delegationApi.list();
    if (sequence !== delegationSequence.current || who !== identityRef.current) return;
    if (result.ok) setDelegations((result.value ?? []).map(toUiDelegation));
  }, []);

  React.useEffect(() => {
    if (!session) {
      setInbox([]); setGroups([]); setVisibility(ALL_ON); setAllowApprovedProgress(false); setProjectSettings(new Map()); setDelegations([]);
      setWanted(0);
      setWantedBasics(0); setWantedProjectIds([]); wantedProjects.current.clear(); loadedProjects.current.clear();
      setWantedInbox(0);
      setSettingsLoaded(false);
      setInboxLoaded(false);
      return;
    }
    if (!wanted) return;
    setLoading(true);
    void Promise.all([loadGroups(), loadSwitches(), loadProjectSettings()]).then(() => { setLoading(false); setSettingsLoaded(true); });
  }, [session, wanted, loadGroups, loadSwitches, loadProjectSettings]);

  // An editor: the chains and switches, and only the settings of the projects it opened.
  React.useEffect(() => {
    if (!session || !wantedBasics || wanted) return;
    void Promise.all([loadGroups(), loadSwitches()]).then(() => setSettingsLoaded(true));
  }, [session, wantedBasics, wanted, loadGroups, loadSwitches]);
  React.useEffect(() => {
    if (!session || wanted) return;
    wantedProjectIds.filter(id => !loadedProjects.current.has(id)).forEach(id => { loadedProjects.current.add(id); void loadOneProjectSettings(id); });
  }, [session, wanted, wantedProjectIds, loadOneProjectSettings]);

  // The hand-overs are read with the inbox: only the screens that show approve / reject need them.
  React.useEffect(() => { if (session && wantedInbox) void loadDelegations(); }, [session, wantedInbox, loadDelegations]);

  // What is waiting for the user changes whenever a register, report or contract does (a decision, a new submission).
  React.useEffect(() => {
    if (!session || !wantedInbox) return;
    let active = true;
    void refreshInbox().then(() => { if (active) setInboxLoaded(true); });
    return () => { active = false; };
  }, [session, projects, refreshInbox, wantedInbox]);

  const inboxIds = React.useMemo(() => new Set(inbox.map(i => i.subjectId)), [inbox]);

  const workflow = React.useMemo(() => toSettings(groups, g => (g.isConfigured ? g.steps : g.defaultSteps)), [groups]);
  const configured = React.useMemo(() => {
    const flags = allUnconfigured();
    for (const key of WORKFLOW_ENTITIES) flags[key] = !!groups.find(g => g.key === key)?.isConfigured;
    return flags;
  }, [groups]);

  const value = React.useMemo<GovernanceState>(() => ({
    loading,
    ensureLoaded,
    ensureSettings,
    ensureProjectSettings,
    ensureInbox,
    loaded: settingsLoaded && inboxLoaded,
    inboxLoaded,
    inbox,
    waitingForMe: subjectId => !!subjectId && inboxIds.has(subjectId),
    refreshInbox,

    workflow,
    configured,

    saveWorkflow: async settings => {
      // Only the kinds whose chain differs from what the backend holds are sent.
      for (const key of WORKFLOW_ENTITIES) {
        const stages = settings[key] ?? [];
        const before = JSON.stringify((workflow[key] ?? []).map(stepOf));
        const now = JSON.stringify(stages.map(stepOf));
        if (before === now && configured[key]) continue;
        // fetch-ok: save of the chains the user edited (a write, one per edited group)
        const saved = await workflowSettingsApi.saveGeneral(key, stages.map(stepOf));
        if (!saved.ok) return fail(saved.error?.message, saved.error?.code);
        setGroups(saved.value ?? []);
      }
      return { ok: true };
    },

    setWorkflowEnabled: async (entity, enabled) => {
      const saved = await workflowSettingsApi.saveGeneral(entity, enabled ? null : []);
      if (!saved.ok) return fail(saved.error?.message, saved.error?.code);
      setGroups(saved.value ?? []);
      return { ok: true };
    },

    applyWorkflowDefaults: async () => {
      const applied = await workflowSettingsApi.applyDefaults();
      if (!applied.ok) return fail(applied.error?.message, applied.error?.code);
      setGroups(applied.value ?? []);
      return { ok: true };
    },

    loadProjectWorkflow: async projectId => {
      const result = await workflowSettingsApi.groups(projectId);
      if (!result.ok || !result.value) return null;
      const custom: Record<string, boolean> = {};
      for (const key of WORKFLOW_ENTITIES) for (const tab of TABS_OF_ENTITY[key]) custom[tab] = !!result.value.find(g => g.key === key)?.isCustom;
      return { custom, settings: toSettings(result.value, g => (g.isConfigured ? g.steps : g.defaultSteps)) };
    },

    visibility,
    allowApprovedProgress,
    saveSwitches: async (nextVisibility, nextAllow) => {
      const saved = await governanceApi.saveSettings({
        visibility: {
          viewByOwner: nextVisibility.viewByOwner, viewByManagerOrResponsible: nextVisibility.viewByManagerOrResponsible,
          viewByApprovers: nextVisibility.viewByApprovers, viewByResources: nextVisibility.viewByResources, viewByOrgHeads: nextVisibility.viewByOrgHeads
        },
        allowConfirmedProgressOnRejection: nextAllow
      });
      if (!saved.ok) return fail(saved.error?.message, saved.error?.code);
      setVisibility({ ...ALL_ON, ...saved.value?.visibility });
      setAllowApprovedProgress(!!saved.value?.allowConfirmedProgressOnRejection);
      return { ok: true };
    },

    projectSettings,
    settingsOf: projectId => projectSettings.get(projectId) ?? { enabledTabs: undefined, contractPermissions: DEFAULT_ACCESS, invoicePermissions: DEFAULT_ACCESS },
    updateProjectSettings: async (projectId, patch) => {
      const body: BackendProjectSettingsPatch = {};
      if (patch.workflow) {
        const { changed, view } = patch.workflow;
        body.workflow = { groups: changed.map(key => ({
          groupKey: key,
          // Its own chain when any of its tabs is set to the project's own; otherwise it follows the organisation's again.
          steps: TABS_OF_ENTITY[key].some(tab => view.custom[tab] === true) ? (view.settings[key] ?? []).map(stepOf) : null
        })) };
      }
      if (patch.sections) body.sections = {
        enabledTabs: patch.sections.enabledTabs ?? null,
        contractAccess: fromMatrix(patch.sections.contractPermissions),
        invoiceAccess: fromMatrix(patch.sections.invoicePermissions)
      };
      if (patch.weighting) body.weighting = patch.weighting;
      const saved = await projectSettingsApi.update(projectId, body);
      if (!saved.ok || !saved.value) return fail(saved.error?.message, saved.error?.code);
      const answer = saved.value;
      // The answer is the new state: shown as it is, nothing is read again.
      if (answer.sections) {
        const p = answer.sections;
        setProjectSettings(previous => new Map(previous).set(p.projectId, {
          enabledTabs: p.enabledTabs ?? undefined, contractPermissions: toMatrix(p.contractAccess), invoicePermissions: toMatrix(p.invoiceAccess)
        }));
      }
      const custom: Record<string, boolean> = {};
      const workflowView = answer.workflow ? ((): ProjectWorkflowView => {
        for (const key of WORKFLOW_ENTITIES) for (const tab of TABS_OF_ENTITY[key]) custom[tab] = !!answer.workflow!.find(g => g.key === key)?.isCustom;
        return { custom, settings: toSettings(answer.workflow!, g => (g.isConfigured ? g.steps : g.defaultSteps)) };
      })() : undefined;
      return { ok: true, workflow: workflowView, weighting: answer.weighting ?? undefined };
    },

    delegations,
    loadDelegations,
    delegate: async (type, itemId, projectId, delegateeId) => {
      const made = await delegationApi.create(BackendDelegatedItemType[type], itemId, projectId ?? null, delegateeId);
      if (!made.ok) return fail(made.error?.message, made.error?.code);
      await loadDelegations();
      return { ok: true };
    },
    endDelegation: async id => {
      const ended = await delegationApi.end(id);
      if (!ended.ok) return fail(ended.error?.message, ended.error?.code);
      await loadDelegations();
      return { ok: true, restoreToUserId: ended.value?.restoreToUserId };
    }
  }), [loading, ensureLoaded, ensureSettings, ensureProjectSettings, ensureInbox, settingsLoaded, inboxLoaded, inbox, inboxIds, refreshInbox, workflow, configured, visibility, allowApprovedProgress, projectSettings, delegations, loadProjectSettings, loadOneProjectSettings, loadDelegations]);

  // Its write functions run as user operations: processing screen, no double submit, success notice (operations/contextOperations.ts).
  const withProcessing = React.useMemo(() => withOperations(value, GOVERNANCE_OPERATIONS), [value]);
  return React.createElement(GovernanceContext.Provider, { value: withProcessing }, children);
};

export const useGovernance = () => React.useContext(GovernanceContext);
export { emptySettings as emptyWorkflowSettings };
