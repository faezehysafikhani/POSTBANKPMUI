/**
 * The network contract of the project editor: for each element (a tab of one project), the only requests it may make when it opens.
 * One project, one element, at the moment the user needs it - nothing for other projects, nothing for other elements.
 *
 * It is the single statement of that rule: the regression tests (networkContract.test.ts) check it against the code, and a trace of the
 * editor (a HAR, or a Playwright log) can be checked with `violationsOf`.
 */
export interface RecordedRequest {
  method: string;
  /** The path (no host, no query) with ids left as they are. */
  path: string;
  /** How many project / subject ids a batch read carried (0 for a request without a list). */
  ids: number;
}

type Rule = { method: string; path: RegExp; maxIds?: number };
const GET = (path: RegExp): Rule => ({ method: 'GET', path });
const POST1 = (path: RegExp): Rule => ({ method: 'POST', path, maxIds: 1 });

/** Asked once for the whole editor, whatever tab is open: the signed-in user, the project itself and the lookups a form needs. */
export const EDITOR_SHELL: Rule[] = [
  GET(/^\/api\/org-structure\/me$/),
  GET(/^\/api\/org-structure\/assignments\/[^/]+$/),
  GET(/^\/api\/identity\/users\/(directory)?$/),
  GET(/^\/api\/organization\/units\/?$/),
  GET(/^\/api\/calendar\/work-calendars$/),
  GET(/^\/api\/identity\/assignment-limit$/),
  GET(/^\/api\/integrations\/project-workflow\/settings$/),
  GET(/^\/api\/integrations\/project-governance\/settings$/),
  GET(/^\/api\/integrations\/project-governance\/projects\/[^/]+\/settings$/),
  GET(/^\/api\/project-management\/projects\/[^/]+$/),
  GET(/^\/api\/project-management\/access\/feature$/),
  GET(/^\/api\/project-management\/access\/projects\/[^/]+\/me$/),
  // The menu numbers (small counts, never lists).
  GET(/^\/api\/(workflow\/approval-center|project-management\/task-center)\/count$/),
  GET(/^\/api\/portfolio\/counts$/),
  // The approval of this one project's charter.
  POST1(/^\/api\/workflow\/approval-center\/for-subjects$/)
];

/** What each tab adds when it opens. A tab not listed adds nothing. */
export const ELEMENT_CONTRACT: Record<string, Rule[]> = {
  charter: [],
  schedule: [
    GET(/^\/api\/project-management\/waterfall\/schedule\/plan$/),
    POST1(/^\/api\/project-management\/waterfall\/schedule\/plans$/),
    POST1(/^\/api\/project-management\/waterfall\/progress-submissions\/for-projects$/),
    POST1(/^\/api\/project-management\/projects\/progress$/),
    GET(/^\/api\/project-management\/waterfall\/baselines$/)
  ],
  risks: [
    POST1(/^\/api\/project-management\/risks\/for-projects$/),
    POST1(/^\/api\/project-management\/risks\/settings\/for-projects$/),
    POST1(/^\/api\/project-management\/risks\/response-submissions\/for-projects$/),
    POST1(/^\/api\/workflow\/approval-center\/for-subjects$/)
  ]
};

/** Never allowed while a project is being edited, on any tab: the whole organisation's data, or a whole inbox. */
export const NEVER_IN_EDITOR: RegExp[] = [
  /^\/api\/integrations\/project-governance\/projects$/,        // every project's settings
  /^\/api\/workflow\/approval-center\/?$/,                       // the whole approvals inbox (only a possible substitute reads it)
  /^\/api\/project-management\/projects\/?$/                     // the project list
];

const matches = (rule: Rule, r: RecordedRequest) =>
  rule.method === r.method && rule.path.test(r.path) && (rule.maxIds === undefined || r.ids <= rule.maxIds);

/** The requests of a trace that the contract does not allow for an editor whose open tabs are `elements` (the shell is always allowed). */
export function violationsOf(elements: string[], requests: RecordedRequest[]): RecordedRequest[] {
  const allowed = [...EDITOR_SHELL, ...elements.flatMap(e => ELEMENT_CONTRACT[e] ?? [])];
  return requests.filter(r => NEVER_IN_EDITOR.some(p => p.test(r.path)) || !allowed.some(rule => matches(rule, r)));
}
