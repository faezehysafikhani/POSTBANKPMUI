import { persianText } from '../tmpb/utils/errorMessages';
import * as React from 'react';
import { withOperations } from '../operations/OperationService';
import { ACTION_OPERATIONS } from '../operations/contextOperations';
import type { ActionItem, ProgressUpdate, WorkStatus } from '../types';
import { useAuth } from './AuthContext';
import { useDirectory } from './DirectoryContext';
import { useProjects } from './ProjectsContext';
import type { ProjectOutcome } from './ProjectsContext';
import { actionsApi, ActionSubject } from '../services/backend/actions';
import { visibleActionsApi } from '../services/backend/governance';
import { useGovernance } from './GovernanceContext';
import type { BackendAction, BackendActionStatusRequest } from '../services/backend/actions';
import { backendActionStatusOf, toActionBody, toUiAction, toUiActionStatusRequest } from '../services/backend/actionMappers';
import { buildPeople } from '../services/backend/registerMappers';
import { approvals } from '../services/backend/registers';
import type { BackendInstance } from '../services/backend/registers';

export interface ActionsState {
  loading: boolean;
  error: string | null;
  /** The actions the backend returns for the signed-in user (which ones that is - the backend's visibility rules - is its business). */
  actions: ActionItem[];
  /** The requests to change an action's status, each with its approval state and history. */
  updates: ProgressUpdate[];
  reload: () => Promise<void>;
  /** Whether the actions have been read at least once. */
  loaded: boolean;
  /** Reads the actions and their status requests the first time a screen needs them (nothing is read just by signing in or refreshing). */
  ensureLoaded: (refresh?: boolean) => void;
  /** Creates (no id) or updates an action. */
  saveAction: (action: ActionItem) => Promise<ProjectOutcome & { action?: ActionItem }>;
  deleteAction: (id: string) => Promise<ProjectOutcome>;
  /** Asks for an action to take another status; the backend sends the request for approval (or applies it at once when no workflow is set). */
  requestStatus: (actionId: string, status: WorkStatus, comment: string) => Promise<ProjectOutcome>;
  /** Approves or rejects a status request in the approval workflow. */
  decide: (updateId: string, approve: boolean, comment?: string) => Promise<ProjectOutcome>;
}

const ActionsContext = React.createContext<ActionsState>(null as unknown as ActionsState);

const fail = (message?: string, code?: string): ProjectOutcome => ({ ok: false, message: persianText(message), code });

/** Actions and their status requests as the backend holds them. Every change goes to the backend and the lists are read back after it. */
export const ActionsProvider = ({ children }: { children: React.ReactNode }) => {
  const { session } = useAuth();
  const directory = useDirectory();
  const projects = useProjects().projects;
  const visibility = useGovernance().visibility;
  const tenantId = session?.user.tenantId;
  const people = React.useMemo(() => buildPeople(directory.users), [directory.users]);

  const loadSequence = React.useRef(0);
  const identity = `${session?.user.id ?? ''}|${tenantId ?? ''}`;
  const identityRef = React.useRef(identity);
  identityRef.current = identity;
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [raw, setRaw] = React.useState<BackendAction[]>([]);
  const [requests, setRequests] = React.useState<BackendActionStatusRequest[]>([]);
  const [instances, setInstances] = React.useState<Map<string, BackendInstance>>(new Map());
  /** The Workflow instance that decides each status request, by request id. */
  const instanceOf = React.useRef(new Map<string, string>());
  /** A screen asked for the actions (see ensureLoaded); until then nothing is read. */
  const [wanted, setWanted] = React.useState(0);
  const [loaded, setLoaded] = React.useState(false);
  // The actions are put in order with the organisation chart's unit names: loading them asks for it.
  const ensureLoaded = React.useCallback((refresh = false) => {
    directory.ensureAll();
    setWanted(previous => refresh ? previous + 1 : Math.max(1, previous));
  }, [directory.ensureAll]);

  const load = React.useCallback(async () => {
    if (!session) return;
    const sequence = ++loadSequence.current;
    const who = identityRef.current;
    const overtaken = () => sequence !== loadSequence.current || who !== identityRef.current;
    setLoading(true);
    const [everything, asked, visible] = await Promise.all([actionsApi.list(), actionsApi.statusRequests(), visibleActionsApi.ids()]);
    // Which actions this user may see is the backend's visibility rules (owner, responsible, approvers, team, organisation heads ...).
    const visibleIds = new Set((visible.value?.actions ?? []).map(a => a.id));
    const list = visible.ok ? { ...everything, value: (everything.value ?? []).filter(a => visibleIds.has(a.id)) } : { ...everything, value: [] as BackendAction[] };
    const problem = !everything.ok ? everything.error?.message : !visible.ok ? visible.error?.message : !asked.ok ? asked.error?.message : null;

    const sent = (items: { id: string; approvalStatus: number }[]) => items.filter(i => i.approvalStatus !== 0).map(i => i.id);
    const found = new Map<string, BackendInstance>();
    const lookup = async (subjectType: string, ids: string[]) => {
      if (!ids.length) return;
      const result = await approvals.forSubjects(subjectType, ids);
      for (const instance of result.value ?? []) {
        found.set(instance.subjectId, instance);
      }
    };
    await Promise.all([
      lookup(ActionSubject.action, sent(list.value ?? [])),
      lookup(ActionSubject.status, sent(asked.value ?? []))
    ]);

    if (overtaken()) return;
    found.forEach(instance => instanceOf.current.set(instance.subjectId, instance.id));
    setError(problem ?? null);
    setRaw(list.value ?? []);
    setRequests(asked.value ?? []);
    setInstances(found);
    setLoaded(true);
    setLoading(false);
  }, [session]);

  // Read once the people and organisation units are known (an action refers to its unit by path).
  React.useEffect(() => {
    if (!session) {
      loadSequence.current++;
      setLoading(false);
      setRaw([]);
      setRequests([]);
      setWanted(0);
      setLoaded(false);
    } else if (wanted && directory.ready) {
      void load();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, load, directory.ready, wanted, JSON.stringify(visibility)]);

  const actions = React.useMemo(
    () => raw.map(a => toUiAction(a, instances.get(a.id), people, { unitPathById: directory.unitPathById, projects })),
    [raw, instances, people, directory.unitPathById, projects]);

  const updates = React.useMemo(
    () => requests.map(r => toUiActionStatusRequest(r, instances.get(r.id), people)).sort((a, b) => b.submissionDate.localeCompare(a.submissionDate)),
    [requests, instances, people]);

  const value = React.useMemo<ActionsState>(() => ({
    loading,
    error,
    actions,
    updates,
    reload: load,
    loaded,
    ensureLoaded,

    saveAction: async action => {
      const body = toActionBody(action, directory.unitIdByPath);
      if (!body) return fail('واحد سازمانی یا تقویم انتخاب‌شده پیدا نشد.');
      const saved = action.id ? await actionsApi.update(action.id, body) : await actionsApi.create(tenantId ?? '', body);
      if (!saved.ok || !saved.value) return fail(saved.error?.message, saved.error?.code);
      await load();
      return { ok: true, action: toUiAction(saved.value, undefined, people, { unitPathById: directory.unitPathById, projects }) };
    },

    deleteAction: async id => {
      const removed = await actionsApi.remove(id);
      if (!removed.ok) return fail(removed.error?.message, removed.error?.code);
      // Only read the actions back when a screen had already read them (the portfolio page reads its own list again).
      if (loaded) await load();
      return { ok: true };
    },

    requestStatus: async (actionId, status, comment) => {
      const asked = await actionsApi.requestStatus(tenantId ?? '', actionId, backendActionStatusOf(status), comment || null);
      await load();
      // NotSubmitted/PendingApproval = 0/1 mean someone was asked; Approved (2) straight away means no chain applied.
      return asked.ok ? { ok: true, appliedAtOnce: asked.value?.approvalStatus === 2 } : fail(asked.error?.message, asked.error?.code);
    },

    decide: async (updateId, approve, comment) => {
      let instanceId = instanceOf.current.get(updateId);
      if (!instanceId) {
        await load();
        instanceId = instanceOf.current.get(updateId);
      }
      if (!instanceId) return fail('این مورد در گردش کار تأیید قرار ندارد.', 'not_found');
      const decided = approve ? await approvals.approve(instanceId, comment ?? null) : await approvals.reject(instanceId, comment ?? null);
      await load();
      return decided.ok ? { ok: true } : fail(decided.error?.message, decided.error?.code);
    }
  }), [loading, error, actions, updates, load, loaded, ensureLoaded, directory.unitIdByPath, directory.unitPathById, people, projects, tenantId]);

  // Its write functions run as user operations: processing screen, no double submit, success notice (operations/contextOperations.ts).
  const withProcessing = React.useMemo(() => withOperations(value, ACTION_OPERATIONS), [value]);
  return React.createElement(ActionsContext.Provider, { value: withProcessing }, children);
};

export const useActions = () => React.useContext(ActionsContext);
