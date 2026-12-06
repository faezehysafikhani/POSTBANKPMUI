// Finds the request-per-record patterns the data-fetching standard forbids (docs/DATA_FETCHING.md, rule 1 and 2):
// a call to the backend inside a loop, or inside the callback of map / forEach / flatMap / filter / reduce, or in a render-only table row.
// It reports; an exception is allowed only with a comment on the line (or the line above) saying why:   // fetch-ok: <reason>
// Run: npm run check:fetch-patterns        (exit code 1 when something is found)
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

const ROOT = new URL('..', import.meta.url).pathname;
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'tmpb', 'scripts', 'public']);
// The objects whose methods send a request: the api client and every service object of services/backend.
const API_OBJECTS = new Set([
  'api', 'actionsApi', 'alignmentApi', 'approvalInboxApi', 'approvalStatusApi', 'approvals', 'calendars', 'contractsApi', 'dashboardApi', 'delayReasons',
  'delegationApi', 'documents', 'governanceApi', 'knowledgeApi', 'menuCountsApi', 'organization', 'pendingApprovalProjectsApi', 'personalEvents',
  'portfolioApi', 'progressOverview', 'projectAccessApi', 'projectTeam', 'projects', 'projectsApi', 'reportsApi', 'riskResponses', 'risks', 'roles',
  'stakeholders', 'statusUpdates', 'strategyApi', 'users', 'usersApi', 'visibleActionsApi', 'waterfall', 'workflowSettingsApi', 'agile', 'calendarsApi'
]);
const LOOPS = new Set(['map', 'forEach', 'flatMap', 'filter', 'reduce', 'some', 'every', 'find']);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return SKIP_DIRS.has(name) ? [] : files(full);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts') ? [full] : [];
  });
}

const isApiCall = (node: ts.Node): boolean =>
  ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) && API_OBJECTS.has(node.expression.expression.text);

const found: string[] = [];
for (const file of files(ROOT)) {
  const text = readFileSync(file, 'utf8');
  const lines = text.split('\n');
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const report = (node: ts.Node, how: string) => {
    const line = source.getLineAndCharacterOfPosition(node.getStart()).line;
    if (/fetch-ok:/.test(lines[line] ?? '') || /fetch-ok:/.test(lines[line - 1] ?? '')) return;
    found.push(`${relative(ROOT, file)}:${line + 1}  ${how}: ${node.getText().replace(/\s+/g, ' ').slice(0, 80)}`);
  };
  const visit = (node: ts.Node, inLoop: string | null) => {
    let loop = inLoop;
    if (ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node) || ts.isWhileStatement(node)) loop = 'inside a loop';
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && LOOPS.has(node.expression.name.text)) {
      // the callback is the loop body; the receiver and other arguments are not
      node.arguments.forEach(arg => { if (ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)) visit(arg.body, `inside .${(node.expression as ts.PropertyAccessExpression).name.text}()`); else visit(arg, inLoop); });
      visit(node.expression.expression, inLoop);
      return;
    }
    if (loop && isApiCall(node)) report(node, `request ${loop}`);
    node.forEachChild(child => visit(child, loop));
  };
  visit(source, null);
}

if (found.length) {
  console.error(`${found.length} request(s) inside a loop / array callback (see docs/DATA_FETCHING.md):\n` + found.join('\n'));
  process.exit(1);
}
console.log('check-fetch-patterns: no request inside a loop or an array callback.');
