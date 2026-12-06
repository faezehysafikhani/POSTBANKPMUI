import { persianText } from '../tmpb/utils/errorMessages';
import * as React from 'react';
import { withOperations } from '../operations/OperationService';
import { PROJECT_OPERATIONS } from '../operations/contextOperations';
import type {
  ProgressUpdate, Project, ProjectDocument, ProjectRisk, ProjectStakeholder, RiskProbabilityImpactDefinitions, StakeholderStrategies, WorkStatus
} from '../types';
import { useAuth } from './AuthContext';
import { useDirectory } from './DirectoryContext';
import type { Outcome } from './DirectoryContext';
import { BackendApprovalStatus, projects as projectsApi, projectTeam } from '../services/backend/projects';
import type { BackendProjectMember } from '../services/backend/projects';
import { backendStatusOf, backendTypeOf, toProjectBody, toUiProject } from '../services/backend/mappers';
import {
  approvals, delayReasons as delayReasonsApi, documents as documentsApi, riskResponses as riskResponsesApi, risks as risksApi,
  stakeholders as stakeholdersApi, statusUpdates as statusUpdatesApi
} from '../services/backend/registers';
import { SubjectType } from '../services/backend/registers';
import type { BackendInstance, RegisterKind } from '../services/backend/registers';
import {
  approvalOf, backendDocumentTypeOf, backendResponseStatusOf, buildPeople, OTHER_ROOT_CAUSE, toRiskBody, toRiskColorsBody, toRiskDefinitionsBody,
  toStakeholderBody
} from '../services/backend/registerMappers';
import { loadRegisters, REGISTER_SECTION_KEYS } from '../services/backend/registerLoad';
import { pendingApprovalProjectsApi } from '../services/backend/approvalStatus';
import type { RegisterSection } from '../services/backend/registerLoad';
import { loadPlanning } from '../services/backend/planningLoad';
import { loadContracts } from '../services/backend/contractLoad';
import { createContractOps } from './contractOps';
import type { ContractOps } from './contractOps';
import { createPlanningOps } from './planningOps';
import type { PlanningOps } from './planningOps';
import type { ProjectRegisters } from '../services/backend/registerLoad';

/** The parts of one project that a screen can read on its own: its team, its plan, each register, its contracts and invoices. */
export type ProjectSection = 'team' | 'planning' | 'contracts' | RegisterSection;
const REGISTER_SECTIONS = new Set<string>(Object.keys(REGISTER_SECTION_KEYS));
const isRegisterSection = (section: ProjectSection): section is RegisterSection => REGISTER_SECTIONS.has(section);

export interface ProjectOutcome extends Outcome {
  /** The backend's error code (for example `project.name_exists`), so a screen can show its own wording. */
  code?: string;
  /** The project as the backend now holds it. */
  project?: Project;
  /** The backend decided the request at once because no approval chain applies to it (nobody was asked to approve). */
  appliedAtOnce?: boolean;
  /** After changing an approved charter: nothing changed (Unchanged), it was recorded at once (Applied), or it is with the approvers (PendingApproval). */
  charterUpdate?: 'Unchanged' | 'Applied' | 'PendingApproval';
}

interface ProjectsState extends PlanningOps, ContractOps {
  /** The progress reports and status requests the backend holds (every visible project), newest first; each has its approval state and history. */
  progressUpdates: ProgressUpdate[];
  loading: boolean;
  error: string | null;
  /** The projects the signed-in user may see - the backend decides which. */
  projects: Project[];
  /**
   * For the parts of a project that are not connected to the backend yet (risks, schedule, documents ...). Anything set on the
   * backend-owned fields through this is lost on the next reload; use saveProject / updateProject / changeStatus for those.
   */
  setProjects: React.Dispatch<React.SetStateAction<Project[]>>;
  reload: () => Promise<void>;
  /** Whether the full project data (registers, plans, contracts ...) has been read at least once. */
  loaded: boolean;
  /**
   * Reads the full project data the first time a screen needs it. Nothing is read just by signing in or refreshing: the portfolio page
   * and the menu numbers have calls of their own, and only screens that work on whole projects ask for this.
   */
  ensureLoaded: (refresh?: boolean) => void;
  /** Whether the project list (the projects' own fields and approval state, no registers, plans or contracts) has been read. */
  summariesLoaded: boolean;
  /**
   * Reads the project list only: for a screen that works on one project and reads the parts it shows itself (see ensureProjectSection).
   * Nothing about registers, plans or contracts is read, and no other project's team.
   */
  ensureSummaries: () => void;
  /** The approval centre: the project list, and the registers / plan / contracts of only the projects that have an approval running. */
  ensureForApprovals: () => void;
  /** Reads the approval centre's projects again (after the cached reads were dropped). */
  refreshForApprovals: () => void;
  /**
   * Reads one project only (its own fields and approval state), for the screen opened on it. No other project, and none of its parts
   * (team, plan, registers, contracts), is read: those come with ensureProjectSection when a tab needs them.
   */
  ensureProject: (projectId: string) => Promise<void>;
  /** The project is on the list (after ensureProject, ensureSummaries or a full read). */
  hasProject: (projectId: string) => boolean;
  /** Reads one part of one project the first time it is needed (a tab opening); already read parts, and anything after a full read, are not read again. */
  ensureProjectSection: (projectId: string, section: ProjectSection) => Promise<void>;
  /** The backend's own checks on a project about to be saved (nothing is saved). Pass the project's id when it is an edit. */
  checkProject: (project: Project) => Promise<ProjectOutcome>;
  /** Creates the project and, when `submit` is set, sends it for approval. The backend decides the approval outcome. */
  saveProject: (project: Project, submit: boolean) => Promise<ProjectOutcome>;
  updateProject: (project: Project, submit: boolean) => Promise<ProjectOutcome>;
  /**
   * The charter tab's own save: creates (no id) or updates the project's CHARTER only - the team, the registers and the plan are not
   * touched (each has its own save) - and, when `submit` is set, sends the charter for approval. Without `submit` nothing is sent and
   * no approval is started by this call itself.
   */
  saveCharter: (project: Project, submit: boolean) => Promise<ProjectOutcome>;
  /** The team tab's own save: sets the project's team (members) on the backend and reads it back. Nothing else is saved. */
  saveTeam: (projectId: string, memberIds: string[]) => Promise<ProjectOutcome>;
  changeStatus: (id: string, status: WorkStatus) => Promise<ProjectOutcome>;
  deleteProject: (id: string) => Promise<Outcome>;

  // ---- registers (phase 3): every write goes to the backend, then that project's registers are read back ----
  /** Creates (no id) or updates a risk; a new risk is sent for approval, as is an edited one that had been rejected. */
  /** `draft` only saves (a new item stays a draft); `sent` (the default) also sends it for approval. */
  saveRisk: (projectId: string, risk: ProjectRisk | Omit<ProjectRisk, 'id'>, mode?: SaveMode) => Promise<ProjectOutcome>;
  submitRisk: (projectId: string, id: string) => Promise<ProjectOutcome>;
  deleteRisk: (projectId: string, id: string) => Promise<ProjectOutcome>;
  /** The execution state of a risk's response plan, set directly (no verification). */
  setRiskResponseStatus: (projectId: string, id: string, status: WorkStatus) => Promise<ProjectOutcome>;
  /** Reports where the work on a risk's response stands; the backend sends it for verification (or applies it at once when no workflow is set). */
  submitRiskResponse: (projectId: string, riskId: string, status: WorkStatus, comment: string) => Promise<ProjectOutcome>;
  saveRiskDefinitions: (projectId: string, definitions: RiskProbabilityImpactDefinitions) => Promise<ProjectOutcome>;
  saveRiskMatrixColors: (projectId: string, colors: Record<string, 'red' | 'yellow' | 'green'>) => Promise<ProjectOutcome>;
  saveStakeholder: (projectId: string, stakeholder: ProjectStakeholder | Omit<ProjectStakeholder, 'id'>, mode?: SaveMode) => Promise<ProjectOutcome>;
  submitStakeholder: (projectId: string, id: string) => Promise<ProjectOutcome>;
  deleteStakeholder: (projectId: string, id: string) => Promise<ProjectOutcome>;
  saveStakeholderStrategies: (projectId: string, strategies: StakeholderStrategies) => Promise<ProjectOutcome>;
  /** The progress numbers are what the screen shows today; the backend will compute them itself once the schedule is connected. */
  saveStatusUpdate: (projectId: string, description: string, progress: { planned: number; actual: number }, id?: string, mode?: SaveMode) => Promise<ProjectOutcome>;
  submitStatusUpdate: (projectId: string, id: string) => Promise<ProjectOutcome>;
  deleteStatusUpdate: (projectId: string, id: string) => Promise<ProjectOutcome>;
  saveDelayReason: (projectId: string, description: string, id?: string, activityId?: string, mode?: SaveMode) => Promise<ProjectOutcome>;
  submitDelayReason: (projectId: string, id: string) => Promise<ProjectOutcome>;
  deleteDelayReason: (projectId: string, id: string) => Promise<ProjectOutcome>;
  uploadDocument: (
    projectId: string, document: Pick<ProjectDocument, 'description' | 'type' | 'aiSummary' | 'aiRelevance' | 'aiRelevanceReason'>, file: File, mode?: SaveMode
  ) => Promise<ProjectOutcome>;
  submitDocument: (projectId: string, id: string) => Promise<ProjectOutcome>;
  uploadDocumentVersion: (projectId: string, id: string, file: File) => Promise<ProjectOutcome>;
  /** Keeps the AI notes of a document (not stored by the backend) on the document. */
  setDocumentNotes: (projectId: string, id: string, notes: Pick<ProjectDocument, 'aiSummary' | 'aiRelevance' | 'aiRelevanceReason'>) => void;
  deleteDocument: (projectId: string, id: string) => Promise<ProjectOutcome>;
  downloadDocument: (document: ProjectDocument) => Promise<ProjectOutcome>;
  /**
   * Saves the register items that `after` has and `before` does not (what the AI assistant and its forms add), one by one. Nothing is
   * deleted. Stops at the first refusal and reports it.
   */
  syncRegisters: (projectId: string, before: Partial<Project>, after: Partial<Project>, progress: { planned: number; actual: number }) => Promise<ProjectOutcome>;
  /** Approves or rejects a register item at the step the backend's workflow is on; the backend checks that the caller may. */
  decide: (kind: RegisterKind, projectId: string, itemId: string, approve: boolean, comment?: string) => Promise<ProjectOutcome>;
}

/** How a register item is saved: only as a draft, or also sent for approval. */
export type SaveMode = 'draft' | 'sent';

const ProjectsContext = React.createContext<ProjectsState>(null as unknown as ProjectsState);

const fail = (message?: string, code?: string): ProjectOutcome => ({ ok: false, message: persianText(message), code });

/** Workflow's status of an approval that still waits for a decision. */
const WORKFLOW_IN_PROGRESS = 0;

/**
 * Transitional: the AI summary / relevance notes on a document are not held by the backend (the AI features are not part of this
 * connection); they stay in this browser, keyed by item id, and are put back on the documents the backend returns.
 */
const LOCAL_KEY = 'pms_register_local';
const RISK_LOCAL_FIELDS = [] as const;
const DOCUMENT_LOCAL_FIELDS = ['aiSummary', 'aiRelevance', 'aiRelevanceReason'] as const;

interface LocalOnly {
  risks: Record<string, Partial<ProjectRisk>>;
  documents: Record<string, Partial<ProjectDocument>>;
}

function readLocalOnly(): LocalOnly {
  try {
    const parsed = JSON.parse(localStorage.getItem(LOCAL_KEY) || '{}');
    return { risks: parsed.risks ?? {}, documents: parsed.documents ?? {} };
  } catch {
    return { risks: {}, documents: {} };
  }
}

function withLocalOnly(registers: ProjectRegisters): ProjectRegisters {
  const kept = readLocalOnly();
  return {
    ...registers,
    risks: registers.risks.map(r => (kept.risks[r.id] ? { ...r, ...kept.risks[r.id] } : r)),
    documents: registers.documents.map(d => (kept.documents[d.id] ? { ...d, ...kept.documents[d.id] } : d))
  };
}

function rememberLocalOnly(projects: Project[]) {
  const kept: LocalOnly = { risks: {}, documents: {} };
  const pick = <T extends object>(item: T, keys: readonly (keyof T)[]) =>
    Object.fromEntries(keys.filter(key => item[key] !== undefined).map(key => [key, item[key]]));
  for (const project of projects) {
    for (const risk of project.risks ?? []) {
      const fields = pick(risk, RISK_LOCAL_FIELDS);
      if (Object.keys(fields).length) kept.risks[risk.id] = fields as Partial<ProjectRisk>;
    }
    for (const document of project.documents ?? []) {
      const fields = pick(document, DOCUMENT_LOCAL_FIELDS);
      if (Object.keys(fields).length) kept.documents[document.id] = fields as Partial<ProjectDocument>;
    }
  }
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(kept));
  } catch { /* storage full or blocked: these notes are simply not kept */ }
}

/** Notes on a document that are not on the backend (the AI summary); remembered under the document's id. */
function rememberDocumentNotes(documentId: string, notes: Partial<ProjectDocument>) {
  const kept = readLocalOnly();
  kept.documents[documentId] = { ...kept.documents[documentId], ...notes };
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(kept));
  } catch { /* see above */ }
}

/**
 * The projects as the backend holds them (charter, owner, manager, unit, calendar, dates, status, team, approval state).
 * The remaining parts of a project that the screens keep inside it - risks, stakeholders, status reports, documents, schedule ... -
 * stay in this browser, per project id, until each of those areas is connected; they are the only thing left in local storage.
 */
export const ProjectsProvider = ({ children }: { children: React.ReactNode }) => {
  const { session } = useAuth();
  const directory = useDirectory();
  const tenantId = session?.user.tenantId;

  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [projects, setProjects] = React.useState<Project[]>([]);
  const loaded = React.useRef(false);
  /** A screen asked for the full data (see ensureLoaded); until then nothing is read. */
  const [wanted, setWanted] = React.useState(0);
  const [loadedOnce, setLoadedOnce] = React.useState(false);
  /** The Workflow instance that decides each register item, by item id. */
  const instanceByItem = React.useRef(new Map<string, string>());
  const [progressUpdates, setProgressUpdates] = React.useState<ProgressUpdate[]>([]);
  const projectsRef = React.useRef<Project[]>([]);
  projectsRef.current = projects;
  const progressUpdatesRef = React.useRef<ProgressUpdate[]>([]);
  progressUpdatesRef.current = progressUpdates;
  const people = React.useMemo(() => buildPeople(directory.users), [directory.users]);

  /** Bumped by every full read; an answer that a newer read (or a sign-out / another user) has overtaken is dropped, never shown. */
  const loadSeq = React.useRef(0);
  const identity = `${session?.user.id ?? ''}|${tenantId ?? ''}`;
  const identityRef = React.useRef(identity);
  identityRef.current = identity;

  /**
   * PROJECT LIST STATE: the projects the user may see, their teams and where their own approval stands. This is all a list
   * needs; the registers, plans and contracts of the projects are a separate read (readDetails), made when they are wanted.
   */
  const readProjectList = React.useCallback(async (withTeam = true) => {
    if (!session) return null;
    const visible = await projectsApi.visible();
    if (!visible.ok) {
      setError(visible.error?.message ?? 'Loading failed.');
      return null;
    }

    let list = visible.value ?? [];
    const members = list.length && withTeam ? await projectTeam.forProjects(list.map(p => p.id)) : { ok: true, value: [] as BackendProjectMember[] };
    setError(members.ok ? null : members.error?.message ?? 'Loading the teams failed.');

    const membersByProject = new Map<string, string[]>();
    for (const member of members.value ?? []) {
      membersByProject.set(member.projectId, [...(membersByProject.get(member.projectId) ?? []), member.userId]);
    }

    // Each project that was sent for approval: the Workflow instance that decides it, with its history and who decides next.
    const projectFlow = new Map<string, BackendInstance>();
    const sentProjects = list.filter(p => p.approvalStatus !== BackendApprovalStatus.NotSubmitted).map(p => p.id);
    if (sentProjects.length) {
      const found = await approvals.forSubjects(SubjectType.project, sentProjects);
      // The newest comes first: that one is the project's current approval.
      for (const instance of found.value ?? []) if (!projectFlow.has(instance.subjectId)) projectFlow.set(instance.subjectId, instance);

      // A project left "pending" whose approval is no longer running is put right by the backend itself, all at once, when it
      // serves the list (GET /api/portfolio/projects) - nothing is repaired here one project at a time.
    }
    return { list, membersByProject, projectFlow };
  }, [session]);

  /** The registers, plans and contracts of the given projects (each is a batch read, shared and cached by the api layer). */
  const readDetails = React.useCallback(async (list: { id: string; type: number }[]) => {
    const [registers, planning, contracts] = await Promise.all([
      loadRegisters(list.map(p => p.id), people),
      loadPlanning(list.map(p => ({ id: p.id, type: p.type === 1 ? 'agile' as const : 'waterfall' as const })), people),
      loadContracts(list.map(p => p.id), people)
    ]);
    return { registers, planning, contracts };
  }, [people]);

  type ProjectList = NonNullable<Awaited<ReturnType<typeof readProjectList>>>;
  type Details = Awaited<ReturnType<typeof readDetails>>;

  /** A project as the screens hold it: its own fields, team, approval state, and (when read) its registers, plan and contracts. */
  const buildProject = React.useCallback((p: ProjectList['list'][number], listed: ProjectList, details?: Details): Project => {
    const project = toUiProject(
      p, directory.unitPathById, listed.membersByProject.get(p.id) ?? [],
      details ? withLocalOnly(details.registers.byProject.get(p.id) as ProjectRegisters) : undefined,
      details?.planning.byProject.get(p.id), details?.contracts.byProject.get(p.id));
    const flow = listed.projectFlow.get(p.id);
    if (!flow) return project;
    const approval = approvalOf(p.approvalStatus, flow, people);
    const lastDecision = [...flow.decisions].sort((a, b) => a.decidedAtUtc.localeCompare(b.decidedAtUtc)).pop();
    return {
      ...project,
      approvalHistory: approval.approvalHistory,
      currentApprovalStageIndex: approval.currentStageIndex,
      currentApproverId: approval.currentApproverId,
      approvalComment: lastDecision?.comment ?? undefined,
      // The submission date shown in the approval history: when this approval started.
      submissionDate: project.submissionDate || flow.createdAtUtc || undefined
    };
  }, [directory.unitPathById, people]);

  /** Full read: the list and the details of every visible project. For the screens that work on all projects at once. */
  const load = React.useCallback(async (): Promise<Project[] | null> => {
    if (!session) return null;
    const mine = ++loadSeq.current;
    const who = identityRef.current;
    const overtaken = () => mine !== loadSeq.current || who !== identityRef.current;
    setLoading(true);
    const listed = await readProjectList();
    if (overtaken()) return null;
    if (!listed) {
      setLoading(false);
      return null;
    }
    const details = await readDetails(listed.list);
    if (overtaken()) return null;
    instanceByItem.current = new Map([
      ...details.registers.instanceByItem, ...details.planning.instanceByItem, ...details.contracts.instanceByItem,
      ...[...listed.projectFlow.values()].map(i => [i.subjectId, i.id] as const)
    ]);
    setProgressUpdates(details.planning.progressUpdates);
    if (details.registers.error) setError(details.registers.error);
    else if (details.planning.error) setError(details.planning.error);
    else if (details.contracts.error) setError(details.contracts.error);

    const mapped = listed.list.map(p => buildProject(p, listed, details));
    setProjects(mapped);
    loaded.current = true;
    setLoadedOnce(true);
    setLoading(false);
    return mapped;
  }, [session, readProjectList, readDetails, buildProject]);

  // ---- on-demand reads: the list alone, then one part of one project when a tab needs it ----
  const summaryLoaded = React.useRef(false);
  const [summariesLoaded, setSummariesLoaded] = React.useState(false);
  const [wantedSummaries, setWantedSummaries] = React.useState(false);
  const [wantedApprovals, setWantedApprovals] = React.useState(false);
  const [approvalsVersion, setApprovalsVersion] = React.useState(0);
  /** Which parts of which project have been read (key: project id), so a tab that opens again does not read them again. */
  const sectionsRead = React.useRef(new Map<string, Set<ProjectSection>>());
  /** Reads under way, by project and part: everyone asking for the same part waits for the same read. */
  const sectionsPending = React.useRef(new Map<string, Promise<void>>());
  /** Projects read on their own (ensureProject), and the reads under way. */
  const [singles, setSingles] = React.useState<Set<string>>(new Set());
  const singlesPending = React.useRef(new Map<string, Promise<void>>());

  /** The project list alone: each project's own fields and approval state. No team, registers, plan or contracts are read. */
  const loadSummaries = React.useCallback(async (): Promise<Project[] | null> => {
    if (!session) return null;
    const mine = ++loadSeq.current;
    const who = identityRef.current;
    setLoading(true);
    const listed = await readProjectList(false);
    if (mine !== loadSeq.current || who !== identityRef.current) return null;
    setLoading(false);
    if (!listed) return null;
    instanceByItem.current = new Map([...listed.projectFlow.values()].map(i => [i.subjectId, i.id] as const));
    const mapped = listed.list.map(p => buildProject(p, listed));
    sectionsRead.current = new Map();
    setProjects(mapped);
    summaryLoaded.current = true;
    setSummariesLoaded(true);
    return mapped;
  }, [session, readProjectList, buildProject]);

  /**
   * The approval centre's read: the list, then the details (registers, plan, contracts, team) of ONLY the projects that have an
   * approval running - the number of requests does not depend on how many projects the organisation has.
   */
  const loadForApprovals = React.useCallback(async (): Promise<Project[] | null> => {
    if (!session) return null;
    const mine = ++loadSeq.current;
    const who = identityRef.current;
    const overtaken = () => mine !== loadSeq.current || who !== identityRef.current;
    setLoading(true);
    const listed = await readProjectList(false);
    if (overtaken()) return null;
    if (!listed) { setLoading(false); return null; }
    const asked = await pendingApprovalProjectsApi.which(listed.list.map(p => p.id));
    if (overtaken()) return null;
    const waiting = new Set(asked.ok ? asked.value ?? [] : listed.list.map(p => p.id)); // cannot tell: read them all, as before
    const pending = listed.list.filter(p => waiting.has(p.id));
    const [details, team] = pending.length
      ? await Promise.all([readDetails(pending), projectTeam.forProjects(pending.map(p => p.id))])
      : [undefined, { ok: true, value: [] as BackendProjectMember[] }];
    if (overtaken()) return null;
    for (const member of team.value ?? []) listed.membersByProject.set(member.projectId, [...(listed.membersByProject.get(member.projectId) ?? []), member.userId]);
    instanceByItem.current = new Map([
      ...(details ? [...details.registers.instanceByItem, ...details.planning.instanceByItem, ...details.contracts.instanceByItem] : []),
      ...[...listed.projectFlow.values()].map(i => [i.subjectId, i.id] as const)
    ]);
    if (details) setProgressUpdates(details.planning.progressUpdates);
    if (details?.registers.error) setError(details.registers.error);
    const mapped = listed.list.map(p => buildProject(p, listed, waiting.has(p.id) ? details : undefined));
    sectionsRead.current = new Map(pending.map(p => [p.id, new Set<ProjectSection>(['team', 'planning', 'contracts', ...(Object.keys(REGISTER_SECTION_KEYS) as ProjectSection[])])]));
    setProjects(mapped);
    summaryLoaded.current = true;
    setSummariesLoaded(true);
    setLoadedOnce(true);
    setLoading(false);
    return mapped;
  }, [session, readProjectList, readDetails, buildProject]);

  /** After a change to a project's own data while only the list is held: the list is read again; what was read of each project stays. */
  const refreshSummaries = React.useCallback(async (): Promise<Project[] | null> => {
    const mine = ++loadSeq.current;
    const who = identityRef.current;
    const listed = await readProjectList(false);
    if (mine !== loadSeq.current || who !== identityRef.current || !listed) return null;
    const held = new Map(projectsRef.current.map(p => [p.id, p]));
    listed.projectFlow.forEach(i => instanceByItem.current.set(i.subjectId, i.id));
    const mapped = listed.list.map(p => {
      const next = buildProject(p, listed);
      const old = held.get(p.id);
      if (!old) return next;
      const kept = Object.fromEntries([...DETAIL_KEYS, 'teamMemberIds'].map(key => [key, (old as any)[key]]));
      return { ...next, ...kept } as Project;
    });
    sectionsRead.current.forEach((_, id) => { if (!listed.list.some(p => p.id === id)) sectionsRead.current.delete(id); });
    setProjects(mapped);
    return mapped;
  }, [readProjectList, buildProject]);

  // What puts unit names on projects (the organisation chart) is asked for by the loads themselves, so a page that only opens one of
  // them does not have to know.
  const ensureSummaries = React.useCallback(() => { directory.ensureAll(); setWantedSummaries(true); }, [directory.ensureAll]);
  const ensureForApprovals = React.useCallback(() => { directory.ensureAll(); if (!loaded.current) setWantedApprovals(true); }, [directory.ensureAll]);
  const refreshForApprovals = React.useCallback(() => {
    directory.ensureAll();
    // Back to the approval centre's shape: the list, and details of the projects with something waiting (a full read is not needed here).
    loaded.current = false;
    summaryLoaded.current = false;
    setWanted(0);
    setWantedApprovals(true);
    setApprovalsVersion(v => v + 1);
  }, [directory.ensureAll]);

  /** One project as the screens hold it (its own fields and approval state), or null when it cannot be read / is not visible. */
  const readOneProject = React.useCallback(async (projectId: string): Promise<Project | null> => {
    const found = await projectsApi.get(projectId);
    if (!found.ok || !found.value) return null;
    let backend = found.value;
    const flow = new Map<string, BackendInstance>();
    if (backend.approvalStatus !== BackendApprovalStatus.NotSubmitted) {
      const instances = await approvals.forSubjects(SubjectType.project, [projectId]);
      for (const instance of instances.value ?? []) if (!flow.has(instance.subjectId)) flow.set(instance.subjectId, instance);
      // A project still "pending" whose approval is no longer running: the backend puts its state right (as the list read does).
      if (backend.approvalStatus === BackendApprovalStatus.PendingApproval && (!flow.has(projectId) || flow.get(projectId)!.status !== WORKFLOW_IN_PROGRESS)) {
        const repaired = await projectsApi.syncApproval(projectId);
        if (repaired.ok && repaired.value) backend = repaired.value;
      }
    }
    flow.forEach(i => instanceByItem.current.set(i.subjectId, i.id));
    return buildProject(backend, { list: [backend], membersByProject: new Map(), projectFlow: flow }, undefined);
  }, [buildProject]);

  /** Reads (or reads again) the given projects, each on its own, and puts them on the list; what was read of each stays. */
  const readProjects = React.useCallback(async (ids: string[]): Promise<Project[] | null> => {
    if (!session || ids.length === 0) return [];
    const who = identityRef.current;
    const fresh = await Promise.all(ids.map(readOneProject));
    if (who !== identityRef.current) return null;
    const got = fresh.filter((p): p is Project => !!p);
    setProjects(prev => {
      const byId = new Map(got.map(p => [p.id, p]));
      const merged = prev.map(old => {
        const next = byId.get(old.id);
        if (!next) return old;
        byId.delete(old.id);
        const kept = Object.fromEntries([...DETAIL_KEYS, 'teamMemberIds'].map(key => [key, (old as any)[key]]));
        return { ...next, ...kept } as Project;
      });
      return [...merged, ...byId.values()];
    });
    // A project that is gone (deleted, or no longer visible) leaves the list.
    const gone = ids.filter(id => !got.some(p => p.id === id));
    if (gone.length) setProjects(prev => prev.filter(p => !gone.includes(p.id)));
    return got;
  }, [session, readOneProject]);

  const ensureProject = React.useCallback(async (projectId: string): Promise<void> => {
    if (!projectId || loaded.current || summaryLoaded.current || projectsRef.current.some(p => p.id === projectId)) {
      setSingles(prev => (prev.has(projectId) ? prev : new Set(prev).add(projectId)));
      return;
    }
    const running = singlesPending.current.get(projectId);
    if (running) return running;
    const read = readProjects([projectId]).then(() => {
      setSingles(prev => new Set(prev).add(projectId));
    }).finally(() => singlesPending.current.delete(projectId));
    singlesPending.current.set(projectId, read);
    return read;
  }, [readProjects]);
  const hasProject = React.useCallback((projectId: string) => loadedOnce || summariesLoaded || singles.has(projectId), [loadedOnce, summariesLoaded, singles]);

  /** Puts what a section read on the project (and nowhere else), unless the user or the read has been overtaken meanwhile. */
  const readSection = React.useCallback(async (projectId: string, section: ProjectSection, who: string): Promise<boolean> => {
    const patch = (values: Partial<Project>) => {
      if (who !== identityRef.current) return;
      setProjects(prev => prev.map(p => (p.id === projectId ? { ...p, ...values } : p)));
    };
    const project = projectsRef.current.find(p => p.id === projectId);
    if (!project) return false;
    if (section === 'team') {
      const members = await projectTeam.forProjects([projectId]);
      if (members.ok) patch({ teamMemberIds: (members.value ?? []).filter(m => m.projectId === projectId).map(m => m.userId) });
    } else if (isRegisterSection(section)) {
      const result = await loadRegisters([projectId], people, [section]);
      result.instanceByItem.forEach((instanceId, itemId) => instanceByItem.current.set(itemId, instanceId));
      const registers = withLocalOnly(result.byProject.get(projectId) as ProjectRegisters);
      patch(Object.fromEntries(REGISTER_SECTION_KEYS[section].map(key => [key, (registers as any)[key]])) as Partial<Project>);
    } else if (section === 'planning') {
      const result = await loadPlanning([{ id: projectId, type: project.type }], people);
      result.instanceByItem.forEach((instanceId, itemId) => instanceByItem.current.set(itemId, instanceId));
      patch((result.byProject.get(projectId) ?? {}) as Partial<Project>);
      if (who === identityRef.current) setProgressUpdates(prev => [...prev.filter(u => u.projectId !== projectId), ...result.progressUpdates].sort((a, b) => b.submissionDate.localeCompare(a.submissionDate)));
    } else {
      const result = await loadContracts([projectId], people);
      result.instanceByItem.forEach((instanceId, itemId) => instanceByItem.current.set(itemId, instanceId));
      patch((result.byProject.get(projectId) ?? { contracts: [], invoices: [] }) as Partial<Project>);
    }
    return true;
  }, [people]);

  const ensureProjectSection = React.useCallback(async (projectId: string, section: ProjectSection): Promise<void> => {
    if (!projectId || loaded.current) return; // a full read has already put everything on the projects
    if (sectionsRead.current.get(projectId)?.has(section)) return;
    const key = `${projectId}|${section}`;
    const running = sectionsPending.current.get(key);
    if (running) return running;
    const who = identityRef.current;
    const read = readSection(projectId, section, who).then(found => {
      if (!found || who !== identityRef.current) return;
      sectionsRead.current.set(projectId, (sectionsRead.current.get(projectId) ?? new Set()).add(section));
    }).finally(() => sectionsPending.current.delete(key));
    sectionsPending.current.set(key, read);
    return read;
  }, [readSection]);

  /** The parts of a project that come from its registers, plan and contracts: a list refresh leaves them exactly as they are. */
  const DETAIL_KEYS = [
    'risks', 'stakeholders', 'statusUpdates', 'delayReasons', 'documents', 'riskDefinitions', 'riskMatrixColors', 'stakeholderStrategies',
    'schedule', 'kanbanTasks', 'scheduleSnapshots', 'progressFigures', 'scheduleInfo', 'sprintCount', 'weightingType', 'plannedProgressType',
    'timeWeightFactor', 'costWeightFactor', 'complexityWeightFactor', 'contracts', 'invoices', 'contractsSummary'
  ] as const;

  /**
   * After a change to a project's own data (charter, team, status, approval, deletion): reads the list again and keeps every project's
   * registers, plan and contracts as they were - nothing of those is read again. Only a project not held yet gets its details read.
   * Before the first full read there is nothing to keep, so this is that read.
   */
  const refreshProjectList = React.useCallback(async (extraIds?: string[]): Promise<Project[] | null> => {
    if (!loaded.current) {
      if (summaryLoaded.current) return refreshSummaries();
      // Only some projects were read on their own: those are read again (a project just created is read too).
      return readProjects([...new Set([...projectsRef.current.map(p => p.id), ...(extraIds ?? [])])]);
    }
    const who = identityRef.current;
    const mine = ++loadSeq.current;
    const listed = await readProjectList();
    if (mine !== loadSeq.current || who !== identityRef.current || !listed) return null;
    const held = new Map(projectsRef.current.map(p => [p.id, p]));
    const fresh = listed.list.filter(p => !held.has(p.id));
    const details = fresh.length ? await readDetails(fresh) : undefined;
    if (mine !== loadSeq.current || who !== identityRef.current) return null;
    if (details) {
      details.registers.instanceByItem.forEach((v, k) => instanceByItem.current.set(k, v));
      details.planning.instanceByItem.forEach((v, k) => instanceByItem.current.set(k, v));
      details.contracts.instanceByItem.forEach((v, k) => instanceByItem.current.set(k, v));
      setProgressUpdates(prev => [...prev, ...details.planning.progressUpdates]);
    }
    listed.projectFlow.forEach(i => instanceByItem.current.set(i.subjectId, i.id));
    const mapped = listed.list.map(p => {
      const old = held.get(p.id);
      if (!old) return buildProject(p, listed, details);
      const next = buildProject(p, listed);
      const kept = Object.fromEntries(DETAIL_KEYS.map(key => [key, old[key]]));
      return { ...next, ...kept } as Project;
    });
    setProjects(mapped);
    return mapped;
  }, [load, readProjectList, readDetails, buildProject, refreshSummaries, readProjects]);

  const reload = React.useCallback(async () => {
    await load();
  }, [load]);

  const ensureLoaded = React.useCallback((refresh = false) => {
    directory.ensureAll();
    setWanted(previous => refresh ? previous + 1 : Math.max(1, previous));
  }, [directory.ensureAll]);

  // Read only once a screen has asked for it. The people and organisation units are read first (the registers refer to people by
  // account name, projects to units by path).
  React.useEffect(() => {
    if (!session) {
      loadSeq.current++; // a read still on its way must not bring the previous user's projects back
      summaryLoaded.current = false;
      sectionsRead.current = new Map();
      sectionsPending.current = new Map();
      singlesPending.current = new Map();
      setSingles(new Set());
      setSummariesLoaded(false);
      setWantedSummaries(false);
      setWantedApprovals(false);
      loaded.current = false;
      setProjects([]);
      setWanted(0);
      setLoadedOnce(false);
    } else if (wanted && directory.ready) {
      void reload();
    } else if (wantedApprovals && !summaryLoaded.current && directory.ready) {
      void loadForApprovals();
    } else if (wantedSummaries && !summaryLoaded.current && directory.ready) {
      void loadSummaries();
    }
  }, [session, reload, loadSummaries, loadForApprovals, directory.ready, wanted, wantedSummaries, wantedApprovals, approvalsVersion]);

  // The AI notes on documents are the only thing still kept in this browser (see rememberLocalOnly).
  React.useEffect(() => {
    if (loaded.current) rememberLocalOnly(projects);
  }, [projects]);

  const bodyOf = React.useCallback((project: Project) => {
    if (project.owningUnit && !directory.unitIdByPath.has(project.owningUnit)) return null;
    return toProjectBody(project, directory.unitIdByPath);
  }, [directory.unitIdByPath]);

  /** Applies the team and, when asked, the approval submission to a project the backend already holds. */
  const finish = React.useCallback(async (id: string, project: Project, submit: boolean, withTeam = true): Promise<ProjectOutcome> => {
    if (tenantId && withTeam) {
      const team = await projectTeam.set(tenantId, id, (project.teamMemberIds ?? []).map(String));
      if (!team.ok) {
        await refreshProjectList();
        return fail(team.error?.message, team.error?.code);
      }
    }

    if (submit) {
      const submitted = await projectsApi.submit(id);
      if (!submitted.ok) {
        // The project itself is saved: the screen opens it for editing instead of offering to create it again.
        const list = await refreshProjectList();
        return { ...fail(submitted.error?.message, submitted.error?.code), project: list?.find(p => p.id === id) };
      }
    }

    const list = await refreshProjectList([id]);
    if (!loaded.current && tenantId) {
      // Only the list is held: the team was just set, so this project's team is read again (the others were never read).
      sectionsRead.current.get(id)?.delete('team');
      await ensureProjectSection(id, 'team');
    }
    return { ok: true, project: projectsRef.current.find(p => p.id === id) ?? list?.find(p => p.id === id) };
  }, [tenantId, refreshProjectList, ensureProjectSection]);


  /** Reads one project's registers back from the backend and puts them on the project. */
  const refreshRegisters = React.useCallback(async (projectId: string, only?: RegisterSection): Promise<void> => {
    // After a full read every register is on the project; otherwise only the ones a tab has read are read again (the rest were never wanted).
    const sections = only ? [only] : loaded.current
      ? undefined
      : [...(sectionsRead.current.get(projectId) ?? [])].filter(isRegisterSection);
    if (sections && sections.length === 0) return;
    const result = await loadRegisters([projectId], people, sections);
    result.instanceByItem.forEach((instanceId, itemId) => instanceByItem.current.set(itemId, instanceId));
    const registers = withLocalOnly(result.byProject.get(projectId) as ProjectRegisters);
    const keys = sections ? sections.flatMap(section => REGISTER_SECTION_KEYS[section]) : Object.keys(registers);
    const values = Object.fromEntries(keys.map(key => [key, (registers as any)[key]])) as Partial<Project>;
    setProjects(prev => prev.map(p => (p.id === projectId ? { ...p, ...values } : p)));
  }, [people]);

  /** The common ending of a register write: report a failure as the backend worded it, otherwise show the fresh registers. */
  const settle = React.useCallback(async (projectId: string, result: { ok: boolean; error?: { message: string; code: string } }, only?: RegisterSection): Promise<ProjectOutcome> => {
    if (!result.ok) {
      await refreshRegisters(projectId, only);
      return fail(result.error?.message, result.error?.code);
    }
    await refreshRegisters(projectId, only);
    return { ok: true };
  }, [refreshRegisters]);

  /** Creates the item, then sends it for approval (the backend approves it straight away when it has no workflow for it). */
  const createAndSubmit = React.useCallback(async (
    section: RegisterSection,
    projectId: string,
    create: () => Promise<{ ok: boolean; value?: { id: string }; error?: { message: string; code: string } }>,
    submit: (id: string) => Promise<{ ok: boolean; error?: { message: string; code: string } }>,
    mode: SaveMode = 'sent'
  ): Promise<ProjectOutcome> => {
    const created = await create();
    if (!created.ok || !created.value) return settle(projectId, created, section);
    // A draft stays as saved; the item is sent later, from its row or the tab's footer.
    return settle(projectId, mode === 'draft' ? created : await submit(created.value.id), section);
  }, [settle]);

  const registerOps = React.useMemo(() => {
    const settleIn = (section: RegisterSection, projectId: string, result: { ok: boolean; error?: { message: string; code: string } }) => settle(projectId, result, section);
    const tenant = () => tenantId ?? '';
    const existing = (projectId: string) => projects.find(p => p.id === projectId);
    const ops = {
      saveRisk: async (projectId: string, risk: ProjectRisk | Omit<ProjectRisk, 'id'>, mode: SaveMode = 'sent'): Promise<ProjectOutcome> => {
        if (!tenantId) return fail();
        const body = toRiskBody(risk, people);
        if (!('id' in risk)) return createAndSubmit('risks', projectId, () => risksApi.create(tenant(), projectId, body), risksApi.submit, mode);
        const before = existing(projectId)?.risks.find(r => r.id === risk.id);
        const updated = await risksApi.update(risk.id, body);
        if (!updated.ok) return settleIn('risks', projectId, updated);
        return settleIn('risks', projectId, mode === 'sent' && (before?.isRejected || before?.isDraft) ? await risksApi.submit(risk.id) : updated);
      },
      submitRisk: async (projectId: string, id: string) => settleIn('risks', projectId, await risksApi.submit(id)),
      deleteRisk: async (projectId: string, id: string) => settleIn('risks', projectId, await risksApi.remove(id)),
      setRiskResponseStatus: async (projectId: string, id: string, status: WorkStatus) =>
        settleIn('risks', projectId, await risksApi.setResponseStatus(id, backendResponseStatusOf(status))),
      submitRiskResponse: async (projectId: string, riskId: string, status: WorkStatus, comment: string) =>
        settleIn('risks', projectId, await riskResponsesApi.submit(tenant(), riskId, backendResponseStatusOf(status), comment || null)),
      saveRiskDefinitions: async (projectId: string, definitions: RiskProbabilityImpactDefinitions) =>
        settleIn('risks', projectId, await risksApi.saveSettings(tenant(), projectId, toRiskDefinitionsBody(definitions), null)),
      saveRiskMatrixColors: async (projectId: string, colors: Record<string, 'red' | 'yellow' | 'green'>) =>
        settleIn('risks', projectId, await risksApi.saveSettings(tenant(), projectId, null, toRiskColorsBody(colors))),

      saveStakeholder: async (projectId: string, stakeholder: ProjectStakeholder | Omit<ProjectStakeholder, 'id'>, mode: SaveMode = 'sent'): Promise<ProjectOutcome> => {
        if (!tenantId) return fail();
        const body = toStakeholderBody(stakeholder);
        if (!('id' in stakeholder)) return createAndSubmit('stakeholders', projectId, () => stakeholdersApi.create(tenant(), projectId, body), stakeholdersApi.submit, mode);
        const before = existing(projectId)?.stakeholders?.find(s => s.id === stakeholder.id);
        const updated = await stakeholdersApi.update(stakeholder.id, body);
        if (!updated.ok) return settleIn('stakeholders', projectId, updated);
        return settleIn('stakeholders', projectId, mode === 'sent' && (before?.isRejected || before?.isDraft) ? await stakeholdersApi.submit(stakeholder.id) : updated);
      },
      submitStakeholder: async (projectId: string, id: string) => settleIn('stakeholders', projectId, await stakeholdersApi.submit(id)),
      deleteStakeholder: async (projectId: string, id: string) => settleIn('stakeholders', projectId, await stakeholdersApi.remove(id)),
      saveStakeholderStrategies: async (projectId: string, strategies: StakeholderStrategies) =>
        settleIn('stakeholders', projectId, await stakeholdersApi.saveSettings(tenant(), projectId, {
          manageClosely: strategies.highPower_highInterest,
          keepSatisfied: strategies.highPower_lowInterest,
          keepInformed: strategies.lowPower_highInterest,
          monitor: strategies.lowPower_lowInterest
        })),

      saveStatusUpdate: async (projectId: string, description: string, progress: { planned: number; actual: number }, id?: string, mode: SaveMode = 'sent'): Promise<ProjectOutcome> => {
        if (!tenantId) return fail();
        const round = (value: number) => Math.round(Math.max(0, Math.min(100, value || 0)) * 100) / 100;
        if (!id) {
          const today = new Date().toISOString().slice(0, 10);
          return createAndSubmit(
            'status', projectId, () => statusUpdatesApi.create(tenant(), projectId, description, today, round(progress.planned), round(progress.actual)), statusUpdatesApi.submit, mode);
        }
        const before = existing(projectId)?.statusUpdates.find(u => u.id === id);
        const updated = await statusUpdatesApi.update(id, description, round(progress.planned), round(progress.actual));
        if (!updated.ok) return settleIn('status', projectId, updated);
        return settleIn('status', projectId, mode === 'sent' && (before?.isRejected || before?.isDraft) ? await statusUpdatesApi.submit(id) : updated);
      },
      submitStatusUpdate: async (projectId: string, id: string) => settleIn('status', projectId, await statusUpdatesApi.submit(id)),
      deleteStatusUpdate: async (projectId: string, id: string) => settleIn('status', projectId, await statusUpdatesApi.remove(id)),

      saveDelayReason: async (projectId: string, description: string, id?: string, activityId?: string, mode: SaveMode = 'sent'): Promise<ProjectOutcome> => {
        if (!tenantId) return fail();
        const today = new Date().toISOString().slice(0, 10);
        if (!id) return createAndSubmit('delays', projectId, () => delayReasonsApi.create(tenant(), projectId, description, today, activityId ?? null), delayReasonsApi.submit, mode);
        const before = existing(projectId)?.delayReasons?.find(d => d.id === id);
        const updated = await delayReasonsApi.update(id, description, before?.date ?? today, OTHER_ROOT_CAUSE, activityId ?? null);
        if (!updated.ok) return settleIn('delays', projectId, updated);
        return settleIn('delays', projectId, mode === 'sent' && (before?.isRejected || before?.isDraft) ? await delayReasonsApi.submit(id) : updated);
      },
      submitDelayReason: async (projectId: string, id: string) => settleIn('delays', projectId, await delayReasonsApi.submit(id)),
      deleteDelayReason: async (projectId: string, id: string) => settleIn('delays', projectId, await delayReasonsApi.remove(id)),

      uploadDocument: async (
        projectId: string, document: Pick<ProjectDocument, 'description' | 'type' | 'aiSummary' | 'aiRelevance' | 'aiRelevanceReason'>, file: File, mode: SaveMode = 'sent'
      ) => createAndSubmit(
        'documents', projectId,
        async () => {
          const uploaded = await documentsApi.upload(projectId, document.description, backendDocumentTypeOf(document.type), file);
          if (uploaded.ok && uploaded.value) {
            const { aiSummary, aiRelevance, aiRelevanceReason } = document;
            rememberDocumentNotes(uploaded.value.id, { aiSummary, aiRelevance, aiRelevanceReason });
          }
          return uploaded;
        },
        documentsApi.submit,
        mode),
      submitDocument: async (projectId: string, id: string) => settleIn('documents', projectId, await documentsApi.submit(id)),
      uploadDocumentVersion: async (projectId: string, id: string, file: File) => settleIn('documents', projectId, await documentsApi.uploadVersion(id, file)),
      setDocumentNotes: (projectId: string, id: string, notes: Pick<ProjectDocument, 'aiSummary' | 'aiRelevance' | 'aiRelevanceReason'>) => {
        rememberDocumentNotes(id, notes);
        setProjects(prev => prev.map(p => (p.id !== projectId ? p : { ...p, documents: p.documents.map(d => (d.id === id ? { ...d, ...notes } : d)) })));
      },
      deleteDocument: async (projectId: string, id: string) => settleIn('documents', projectId, await documentsApi.remove(id)),
      downloadDocument: async (document: ProjectDocument): Promise<ProjectOutcome> => {
        const downloaded = await documentsApi.download(document.id, document.fileName ?? document.name);
        return downloaded.ok ? { ok: true } : fail(downloaded.error?.message, downloaded.error?.code);
      },

      decide: async (kind: RegisterKind, projectId: string, itemId: string, approve: boolean, comment?: string): Promise<ProjectOutcome> => {
        let instanceId = instanceByItem.current.get(itemId);
        if (!instanceId) {
          await refreshRegisters(projectId);
          instanceId = instanceByItem.current.get(itemId);
        }
        if (!instanceId) return fail('این مورد در گردش کار تأیید قرار ندارد.', 'not_found');
        const decided = approve ? await approvals.approve(instanceId, comment ?? null) : await approvals.reject(instanceId, comment ?? null);
        // A project's own approval changes the project itself (its approval status), not only a register: read everything back.
        if (kind === 'project') {
          if (!decided.ok) return fail(decided.error?.message, decided.error?.code);
          await refreshProjectList();
          return { ok: true };
        }
        return settle(projectId, decided);
      }
    };

    const syncRegisters = async (
      projectId: string, before: Partial<Project>, after: Partial<Project>, progress: { planned: number; actual: number }
    ): Promise<ProjectOutcome> => {
      const isNew = <T extends { id: string }>(list: T[] | undefined, item: T) => !(list ?? []).some(x => x.id === item.id);
      const steps: (() => Promise<ProjectOutcome>)[] = [
        ...(after.risks ?? []).filter(r => isNew(before.risks, r)).map(r => () => {
          const { id: _unsaved, ...fresh } = r;
          return ops.saveRisk(projectId, fresh);
        }),
        ...(after.stakeholders ?? []).filter(s => isNew(before.stakeholders, s)).map(s => () => {
          const { id: _unsaved, ...fresh } = s;
          return ops.saveStakeholder(projectId, fresh);
        }),
        ...(after.statusUpdates ?? []).filter(u => isNew(before.statusUpdates, u)).map(u => () => ops.saveStatusUpdate(projectId, u.description, progress)),
        ...(after.delayReasons ?? []).filter(d => isNew(before.delayReasons, d)).map(d => () => ops.saveDelayReason(projectId, d.description))
      ];
      for (const step of steps) {
        const outcome = await step();
        if (!outcome.ok) return outcome;
      }
      return { ok: true };
    };

    return { ...ops, syncRegisters };
  }, [tenantId, people, projects, settle, createAndSubmit, refreshRegisters, refreshProjectList]);

  const patchProject = React.useCallback((id: string, patch: Partial<Project>) => {
    setProjects(prev => prev.map(p => (p.id === id ? { ...p, ...patch } : p)));
  }, []);

  const replaceUpdates = React.useCallback((projectId: string, updates: ProgressUpdate[]) => {
    setProgressUpdates(prev => [...prev.filter(u => u.projectId !== projectId), ...updates].sort((a, b) => b.submissionDate.localeCompare(a.submissionDate)));
  }, []);

  const planningOps = React.useMemo(() => createPlanningOps({
    tenantId,
    people,
    getProject: id => projectsRef.current.find(p => p.id === id),
    patchProject,
    replaceUpdates,
    get instances() { return instanceByItem.current; },
    taskOfUpdate: updateId => progressUpdatesRef.current.find(u => u.id === updateId)?.taskId
  }), [tenantId, people, patchProject, replaceUpdates]);

  const contractOps = React.useMemo(() => createContractOps({
    tenantId,
    people,
    getProject: id => projectsRef.current.find(p => p.id === id),
    patchProject,
    get instances() { return instanceByItem.current; }
  }), [tenantId, people, patchProject]);

  const value = React.useMemo<ProjectsState>(() => ({
    loading,
    error,
    projects,
    setProjects,
    reload,
    loaded: loadedOnce,
    ensureLoaded,
    summariesLoaded,
    ensureSummaries,
    ensureForApprovals,
    refreshForApprovals,
    ensureProject,
    hasProject,
    ensureProjectSection,

    checkProject: async project => {
      if (!tenantId) return fail();
      const body = bodyOf(project);
      if (!body) return fail('واحد سازمانی انتخاب‌شده پیدا نشد.');
      const checked = await projectsApi.check(tenantId, backendTypeOf(project.type), body, project.id ? String(project.id) : undefined);
      return checked.ok ? { ok: true } : fail(checked.error?.message, checked.error?.code);
    },

    saveProject: async (project, submit) => {
      if (!tenantId) return fail();
      const body = bodyOf(project);
      if (!body) return fail('واحد سازمانی انتخاب‌شده پیدا نشد.');
      const created = await projectsApi.create(tenantId, backendTypeOf(project.type), body);
      if (!created.ok || !created.value) return fail(created.error?.message, created.error?.code);
      // A project that arrives with register items already filled in (the AI assistant builds them) has them saved with it.
      const synced = await registerOps.syncRegisters(created.value.id, {}, project, { planned: 0, actual: 0 });
      // Activities / tasks / sprints that arrive with the new project (the AI assistant builds them) go in before it is submitted, so the
      // backend's checks on submission see them.
      const planned = await planningOps.syncNewProjectPlan(created.value.id, project);
      if (!synced.ok || !planned.ok) {
        // The project exists, but part of what came with it did not save: it is not sent for approval incomplete. The user is told
        // what failed and the project opens for editing (finish without submitting still sets the team).
        const kept = await finish(created.value.id, project, false);
        const what = [!synced.ok ? synced.message : null, !planned.ok ? planned.message : null].filter(Boolean).join(' ');
        return {
          ok: false,
          code: 'project.partially_saved',
          message: `پروژه ذخیره شد، ولی بخشی از اطلاعات همراه آن ثبت نشد${what ? ` (${what})` : ''}. پروژه برای تأیید ارسال نشد؛ آن را کامل کنید و دوباره ارسال کنید.`,
          project: kept.project
        };
      }
      return finish(created.value.id, project, submit);
    },

    updateProject: async (project, submit) => {
      const body = bodyOf(project);
      if (!body) return fail('واحد سازمانی انتخاب‌شده پیدا نشد.');
      const updated = await projectsApi.update(project.id, body);
      if (!updated.ok) return fail(updated.error?.message, updated.error?.code);

      // The work status is its own call on the backend; only ask for it when the screen changed it.
      const before = projects.find(p => p.id === project.id);
      if (before && before.status !== project.status) {
        const moved = await projectsApi.setStatus(project.id, backendStatusOf(project.status));
        if (!moved.ok) {
          await refreshProjectList();
          return fail(moved.error?.message, moved.error?.code);
        }
      }

      // The number of sprints is the project's own setting on the backend; ask for it only when the form changed it.
      if (project.type === 'agile' && before && project.sprintCount && project.sprintCount !== before.sprintCount) {
        const counted = await planningOps.setSprintCount(project.id, project.sprintCount);
        if (!counted.ok) {
          await refreshProjectList();
          return fail(counted.message, counted.code);
        }
      }

      const done = await finish(project.id, project, submit);
      return updated.value?.charterUpdate ? { ...done, charterUpdate: updated.value.charterUpdate } : done;
    },

    saveCharter: async (project, submit) => {
      const body = bodyOf(project);
      if (!body) return fail('واحد سازمانی انتخاب‌شده پیدا نشد.');
      if (!project.id) {
        if (!tenantId) return fail();
        const created = await projectsApi.create(tenantId, backendTypeOf(project.type), body);
        if (!created.ok || !created.value) return fail(created.error?.message, created.error?.code);
        return finish(created.value.id, project, submit, false);
      }

      const updated = await projectsApi.update(project.id, body);
      if (!updated.ok) return fail(updated.error?.message, updated.error?.code);
      // The work status and the sprint count are the charter's own fields and keep their own calls (only when the form changed them).
      const before = projects.find(p => p.id === project.id);
      if (before && before.status !== project.status) {
        const moved = await projectsApi.setStatus(project.id, backendStatusOf(project.status));
        if (!moved.ok) {
          await refreshProjectList();
          return fail(moved.error?.message, moved.error?.code);
        }
      }
      if (project.type === 'agile' && before && project.sprintCount && project.sprintCount !== before.sprintCount) {
        const counted = await planningOps.setSprintCount(project.id, project.sprintCount);
        if (!counted.ok) {
          await refreshProjectList();
          return fail(counted.message, counted.code);
        }
      }

      const done = await finish(project.id, project, submit, false);
      return updated.value?.charterUpdate ? { ...done, charterUpdate: updated.value.charterUpdate } : done;
    },

    saveTeam: async (projectId, memberIds) => {
      if (!tenantId) return fail();
      const team = await projectTeam.set(tenantId, projectId, memberIds);
      if (!team.ok) return fail(team.error?.message, team.error?.code);
      await refreshProjectList([projectId]);
      // The team was just set: this project's team is read again (a list read before it holds the old one).
      sectionsRead.current.get(projectId)?.delete('team');
      await ensureProjectSection(projectId, 'team');
      return { ok: true, project: projectsRef.current.find(p => p.id === projectId) };
    },

    changeStatus: async (id, status) => {
      const changed = await projectsApi.setStatus(id, backendStatusOf(status));
      if (!changed.ok) return fail(changed.error?.message, changed.error?.code);
      const list = await refreshProjectList();
      return { ok: true, project: list?.find(p => p.id === id) };
    },

    deleteProject: async id => {
      const removed = await projectsApi.remove(id);
      if (!removed.ok) return fail(removed.error?.message, removed.error?.code);
      // Only read everything back when a screen had already read it (the portfolio page reads its own list again).
      if (loaded.current) await refreshProjectList();
      return { ok: true };
    },

    ...registerOps,
    ...planningOps,
    ...contractOps,
    progressUpdates
  }), [loading, error, projects, reload, loadedOnce, ensureLoaded, summariesLoaded, ensureSummaries, ensureForApprovals, refreshForApprovals, ensureProject, hasProject, ensureProjectSection, load, tenantId, bodyOf, finish, registerOps, planningOps, contractOps, progressUpdates, refreshProjectList]);

  // Its write functions run as user operations: processing screen, no double submit, success notice (operations/contextOperations.ts).
  const withProcessing = React.useMemo(() => withOperations(value, PROJECT_OPERATIONS), [value]);
  return React.createElement(ProjectsContext.Provider, { value: withProcessing }, children);
};

export const useProjects = () => React.useContext(ProjectsContext);
