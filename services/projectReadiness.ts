/**
 * When a project's other sections open. ONE rule, the backend's (ProjectReadiness): the project's FIRST charter has been approved.
 * It is read from what the backend reports about the project - never from "the project has an id", "the draft was saved",
 * "the charter was sent", or "a first approval step was decided".
 *
 *  - an approved charter, or
 *  - a status past «Planning» (the backend moves Draft to Active when the first charter is approved and never moves it back, so a
 *    project whose approved charter is being amended - it goes to approval again - stays open).
 *
 * This is a business lock, not a permission: it never grants or removes anything. Each section still asks its own permission.
 */
export interface ReadinessInput { approvalStatus?: string; status?: string }

export const isProjectOperational = (project: ReadinessInput | null | undefined): boolean =>
  !!project && (project.approvalStatus === 'Approved' || (project.status !== undefined && project.status !== 'Planning'));

/** The tabs a project has from its very first moment: the charter, and the settings (which hold the charter's approval chain). */
export const ALWAYS_OPEN_TABS: readonly string[] = ['charter', 'settings'];

export const isTabLocked = (tabId: string, operational: boolean): boolean => !operational && !ALWAYS_OPEN_TABS.includes(tabId);

export const LOCKED_TAB_MESSAGE = {
  fa: 'این بخش پس از تأیید نهایی منشور پروژه قابل استفاده خواهد بود.',
  en: 'This section can be used once the project charter has been finally approved.'
};
