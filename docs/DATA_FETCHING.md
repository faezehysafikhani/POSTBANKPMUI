# Data-fetching standard

The number of HTTP requests a screen makes is decided by **what the screen shows right now**, never by how many rows, projects, users or
GUIDs there are. One page + one active element + one selected entity + one needed resource = the data that may be fetched.

## The standard for aggregate pages

**Backend owns the read model. Frontend renders the read model.** An aggregate page (the approval centre, the task centre) has ONE endpoint
made for it, which starts from what the user holds (their approvals, their assignments) — never from the list of all projects — and answers
with every line complete. The page must not read a list of ids and then ask for each one, nor read all projects / actions / users to find the
user's own rows. What a form or a history window needs beyond the line is read when that is opened. The backend side of the rule is in the
backend repository's `CLAUDE.md`.

## Rules

1. No automatic request per GUID of a collection (`list → ids → GET /x/{id}` for each).
2. No table row or table cell asks the backend for the data of its own record. Presentational components receive what they show as props.
3. The backend puts what a list prints (names, titles, dates, states) into the list's own DTO.
4. Details are read when the user asks for them (opening a project, an element, an approval status).
5. A batch lookup (`POST …/for-projects`, `…/for-subjects`) is allowed only for data the screen needs, with unique ids, in one request per kind.
6. Batch over-fetching is forbidden: opening one project does not read the registers of all projects. A page that works on a set of projects
   reads the details of **only** the projects it needs (the approval centre: those with an approval running — `pending-projects`).
7. A tab, section or modal that is not active fetches nothing; it fetches when it becomes active, and keeps what it holds when it is left.
8. A write refreshes what it can have changed (`readCache.ts` → `DEPENDENCIES`), never "everything". No `reloadAll` after a single edit.
9. A fix of N+1 on the client must not move the N+1 to the backend: a batch endpoint answers with one query per kind (see
   `IApprovalSubjectLocator.LocateManyAsync`, `IRiskRepository.ProjectIdsOfAsync`).
10. `readCache.ts` (dedup + short cache) and `Promise.all` are not a fix for N+1. They are allowed on top of a correct design, never instead.
11. Every request has a project / resource scope and goes through the backend's own authorisation; an id list sent to the backend is only
    ever narrowed by it, never widened (`pending-projects` answers with a subset of the ids it was given).
12. Every request has a consumer and a reason that can be named (see `services/networkContract.ts` for the editor).
13. The number of requests for a list does not grow with the number of its rows.
14. Database queries of an endpoint do not grow with the number of ids it is given (one query per kind of thing).
15. Everything above holds with an empty cache.

## Where it is enforced

| What | Where |
|---|---|
| The project editor's allowed requests, per element | `services/networkContract.ts`, `services/networkContract.test.ts` |
| A request inside a loop / `map` / `forEach` | `npm run check:fetch-patterns` (`scripts/check-fetch-patterns.ts`) |
| An exception to that check | a `// fetch-ok: <reason>` comment on or above the line (writes done in order after one user edit, pagination) |
| Which pages load which contexts | `App.tsx` (`PAGES_WITH_OWN_DATA`, `PROJECT_EDIT_PAGES`, `FULL_DATA_PAGES`, `STRATEGY_PAGES`) |
| Approval centre: the whole list in ONE request | `GET /api/integrations/project-workflow/approval-center/items` (`approvalCenterItemsApi`): every line complete (project, title, submitter, date, step, `canDecide`); a decision uses the line's own `instanceId`. Kinds the backend cannot describe yet are named in `detailProjectIds` / `needsActions`; only then does the page read those projects / the actions. |
| Task centre: the whole list in ONE request | `GET /api/project-management/task-center` (`taskCenterApi`): the user's activities, agile tasks, actions and risk responses, each row complete (project, parent, approver, dates, state, `isPending`, `needsAttention`, `delegatedToMe`), plus the menu's number (`attentionCount`). `task_center` is not a full-data page and needs no directory. A history window, the hand-over form and "my hand-overs" read what they show when they are opened (`openHistory`, `handOver`, `openMyDelegations`); a change is its one write, then the list once. |
| (fallback) details of pending projects only | `ProjectsContext.ensureForApprovals` + `POST …/approval-center/pending-projects` |

Run `npm run check:fetch-patterns` and `npm run test:unit` before pushing.

## Project settings: one form, one save

The settings of a project (approval chains, sections and contract/invoice access, weighting) are ONE draft held by the settings tab
(`ProjectSettingsTab`, kept by the page while the person moves between tabs). Editing sends nothing. The toolbar's «به‌روزرسانی پروژه» sends
`PUT /api/project-management/projects/{id}/settings` once, with only the sections that changed; the backend checks every section, then
saves all of them in one transaction (or none). The answer replaces the local state - no re-read, no plan/registers/contracts reload.
No section has a save button of its own; `e2e/project-settings-regression.cjs` and `services/networkContract.test.ts` guard this.


## Progress reports (waterfall)

- The schedule grid and the task centre never ask per row. The grid takes the project's reports from `progressUpdates` (ONE batched
  `progress-submissions/for-projects` call per project); the task centre gets the latest report of every activity inside its single
  `GET task-center` answer (`report`, `weight`, `plannedProgress`).
- The shared «وضعیت تأیید» window (`ProgressReportStatusButton`) reads the real workflow only when it is opened
  (`approval-status?subjectType=ActivityProgress`). The button is hidden for a report that never entered a workflow.
- The official actual progress is read-only everywhere; it changes only when a report is approved (or applied at once when the project's
  schedule workflow is off).

## Save and publish (schedule)

- «ذخیره» keeps the draft; «ارسال» publishes it. The tab asks `GET schedule/publication` once on open and after each save/publish
  (status, last publish time, and the summary the confirmation window prints); nothing is asked per row.
- The task centre reads the published schedule on the server; the screen does not combine draft and published data.

## Activity status in the schedule

The «وضعیت» column (and the badge in the task centre) shows the status the backend decides: `GET /schedule/activity-states?projectId=` answers for every activity of the
project in ONE request (status, `hasUnpublishedChanges`, children summary for grouping activities). It is re-read after a save, a publish and whenever the progress-report
register changes. The client never sets or computes a status; the labels and colours in `ActivityStatusBadge.tsx` only map the backend's names to words.
