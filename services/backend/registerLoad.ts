import type { Project } from '../../types';
import { BackendApprovalStatus } from './projects';
import {
  approvals, delayReasons, documents, riskResponses, risks, SubjectType, stakeholders, statusUpdates
} from './registers';
import type { BackendInstance } from './registers';
import {
  toUiDelayReason, toUiDocument, toUiRisk, toUiRiskSettings, toUiRiskVerification, toUiStakeholder, toUiStakeholderStrategies, toUiStatusUpdate
} from './registerMappers';
import type { People } from './registerMappers';

/** What the backend holds about one project's registers, in the shapes the project tabs use. */
export type ProjectRegisters = Pick<
  Project,
  'risks' | 'stakeholders' | 'statusUpdates' | 'delayReasons' | 'documents' | 'riskDefinitions' | 'riskMatrixColors' | 'stakeholderStrategies'
>;

export interface LoadedRegisters {
  byProject: Map<string, ProjectRegisters>;
  /** The Workflow instance that decides each item, by item id (to approve or reject it). */
  instanceByItem: Map<string, string>;
  /** The first thing that went wrong, if anything did (a register the user may not see simply comes back empty). */
  error: string | null;
}

/** The parts of a project's registers a tab can ask for on its own, and what each puts on the project. */
export type RegisterSection = 'risks' | 'stakeholders' | 'status' | 'delays' | 'documents';
export const ALL_REGISTER_SECTIONS: RegisterSection[] = ['risks', 'stakeholders', 'status', 'delays', 'documents'];
export const REGISTER_SECTION_KEYS: Record<RegisterSection, (keyof ProjectRegisters)[]> = {
  risks: ['risks', 'riskDefinitions', 'riskMatrixColors'],
  stakeholders: ['stakeholders', 'stakeholderStrategies'],
  status: ['statusUpdates'],
  delays: ['delayReasons'],
  documents: ['documents']
};

const emptyRegisters = (): ProjectRegisters => ({ risks: [], stakeholders: [], statusUpdates: [], delayReasons: [], documents: [] });

/**
 * Reads every register of the given projects with a handful of batch calls (one per register, plus the approval histories and
 * the two per-project settings). A register that fails to load leaves that part empty and is reported in `error`.
 * `sections` limits the read to the registers a tab shows; the others are neither read nor put on the projects.
 */
export async function loadRegisters(projectIds: string[], people: People, sections: RegisterSection[] = ALL_REGISTER_SECTIONS): Promise<LoadedRegisters> {
  const want = (section: RegisterSection) => sections.includes(section);
  const byProject = new Map<string, ProjectRegisters>(projectIds.map(id => [id, emptyRegisters()]));
  const instanceByItem = new Map<string, string>();
  if (projectIds.length === 0) return { byProject, instanceByItem, error: null };

  let error: string | null = null;
  const note = (result: { ok: boolean; error?: { message: string } }) => {
    if (!result.ok && !error) error = result.error?.message ?? 'Loading failed.';
  };

  const nothing = { ok: true, value: undefined as undefined };
  const [riskList, stakeholderList, statusList, delayList, documentList, riskSettings, stakeholderSettings, responseReports] = await Promise.all([
    want('risks') ? risks.forProjects(projectIds) : nothing,
    want('stakeholders') ? stakeholders.forProjects(projectIds) : nothing,
    want('status') ? statusUpdates.forProjects(projectIds) : nothing,
    want('delays') ? delayReasons.forProjects(projectIds) : nothing,
    want('documents') ? documents.forProjects(projectIds) : nothing,
    want('risks') ? risks.settings(projectIds) : nothing,
    want('stakeholders') ? stakeholders.settings(projectIds) : nothing,
    want('risks') ? riskResponses.forProjects(projectIds) : nothing
  ]);
  [riskList, stakeholderList, statusList, delayList, documentList, riskSettings, stakeholderSettings, responseReports].forEach(note);

  // Items that were never sent for approval have no history to fetch.
  const sent = <T extends { id: string; approvalStatus: number }>(items: T[] | undefined) =>
    (items ?? []).filter(i => i.approvalStatus !== BackendApprovalStatus.NotSubmitted).map(i => i.id);

  const lookup = async (subjectType: string, ids: string[]): Promise<Map<string, BackendInstance>> => {
    const found = new Map<string, BackendInstance>();
    if (ids.length === 0) return found;
    const result = await approvals.forSubjects(subjectType, ids);
    note(result);
    // An item sent again after a rejection has one approval per submission: the newest one is the one to show and to decide.
    const startedAt = (instance: BackendInstance) => Date.parse(instance.createdAtUtc ?? '') || 0;
    for (const instance of result.value ?? []) {
      const earlier = found.get(instance.subjectId);
      if (earlier && startedAt(instance) < startedAt(earlier)) continue;
      found.set(instance.subjectId, instance);
      instanceByItem.set(instance.subjectId, instance.id);
    }
    return found;
  };

  const [riskFlow, stakeholderFlow, statusFlow, delayFlow, documentFlow, responseFlow] = await Promise.all([
    lookup(SubjectType.risk, sent(riskList.value)),
    lookup(SubjectType.stakeholder, sent(stakeholderList.value)),
    lookup(SubjectType.status, sent(statusList.value)),
    lookup(SubjectType.delay, sent(delayList.value)),
    lookup(SubjectType.document, sent(documentList.value)),
    lookup(SubjectType.riskResponse, sent(responseReports.value))
  ]);

  const of = (projectId: string) => byProject.get(projectId) ?? emptyRegisters();
  // The newest report of each risk is the state of its response verification (the list comes newest first).
  const latestReport = new Map<string, NonNullable<typeof responseReports.value>[number]>();
  for (const report of responseReports.value ?? []) if (!latestReport.has(report.riskId)) latestReport.set(report.riskId, report);
  for (const item of riskList.value ?? []) {
    const report = latestReport.get(item.id);
    of(item.projectId).risks.push({
      ...toUiRisk(item, riskFlow.get(item.id), people),
      ...toUiRiskVerification(report, report ? responseFlow.get(report.id) : undefined, people)
    });
  }
  for (const item of stakeholderList.value ?? []) of(item.projectId).stakeholders!.push(toUiStakeholder(item, stakeholderFlow.get(item.id), people));
  for (const item of statusList.value ?? []) of(item.projectId).statusUpdates.push(toUiStatusUpdate(item, statusFlow.get(item.id), people));
  for (const item of delayList.value ?? []) of(item.projectId).delayReasons!.push(toUiDelayReason(item, delayFlow.get(item.id), people));
  for (const item of documentList.value ?? []) of(item.projectId).documents.push(toUiDocument(item, documentFlow.get(item.id), people));

  for (const settings of riskSettings.value ?? []) Object.assign(of(settings.projectId), toUiRiskSettings(settings));
  for (const settings of stakeholderSettings.value ?? []) of(settings.projectId).stakeholderStrategies = toUiStakeholderStrategies(settings);

  return { byProject, instanceByItem, error };
}
