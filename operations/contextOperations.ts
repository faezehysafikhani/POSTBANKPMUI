/**
 * Which functions of the data contexts are user operations, and how each is worded. Wrapping happens once, in each context
 * (withOperations), so every screen that calls them - today's and tomorrow's - gets the processing screen and the success notice.
 *
 * Not listed on purpose (they stay as they were): reads and downloads of lists, the schedule table's cell edits (autosaved as the
 * user types, debounced: a full-screen screen on every keystroke would block typing), the AI notes kept in the browser, and steps
 * that only run inside another operation.
 *
 * Failures: the screens already show the backend's reason in their own error dialog, which keeps the form and allows a retry, so
 * these operations do not add a second notice (errorNotice: false). The operation layer only rewords failures with no reason of their
 * own (connection lost, timeout, session over, no permission) - see describeFailure.
 */
import type { OperationKind, OperationOptions } from './operationTypes';

type Describe = (...args: any[]) => OperationOptions<any>;
type Table = Record<string, Describe>;

const op = (kind: OperationKind, extra: Partial<OperationOptions<any>> = {}): Describe => () => ({ kind, errorNotice: false, ...extra });
/** New item (no id yet) = create, else update. `at` is the position of the item among the arguments. */
const saveOf = (at: number, extra: Partial<OperationOptions<any>> = {}): Describe => (...args) => {
  const item = args[at] as { id?: unknown } | undefined;
  const isNew = !item || item.id === undefined || item.id === null || item.id === '';
  return { kind: isNew ? 'create' : 'update', errorNotice: false, ...extra };
};
/** A save in `draft` mode (argument `modeAt`) only keeps the item; anything else is described by `otherwise`. */
const draftOr = (modeAt: number, otherwise: Describe): Describe => (...args) =>
  args[modeAt] === 'draft' ? { kind: 'save', successMessage: 'پیش‌نویس با موفقیت ذخیره شد.', errorNotice: false } : otherwise(...args);
const sendOp = op('submit', { title: 'در حال ارسال برای تأیید...', successMessage: 'برای تأیید ارسال شد.' });
/** Approve or reject, by the boolean at position `at`. */
const decisionOf = (at: number): Describe => (...args) => ({ kind: args[at] ? 'approve' : 'reject', errorNotice: false });

export const PROJECT_OPERATIONS: Table = {
  // The project screens word these results themselves (draft saved / sent / activated / charter sent again): one notice, theirs.
  saveProject: (_project, submit) => ({ kind: submit ? 'submit' : 'create', title: submit ? 'در حال ثبت و ارسال پروژه...' : 'در حال ثبت پروژه...', successMessage: false, errorNotice: false }),
  updateProject: (_project, submit) => ({ kind: submit ? 'submit' : 'update', title: submit ? 'در حال ذخیره و ارسال پروژه...' : 'در حال به‌روزرسانی پروژه...', successMessage: false, errorNotice: false }),
  // The charter tab's own save and the team tab's own save (the page words their results itself).
  saveCharter: (_project, submit) => ({ kind: submit ? 'submit' : 'save', title: submit ? 'در حال ذخیره و ارسال منشور...' : 'در حال ذخیره پیش‌نویس منشور...', successMessage: false, errorNotice: false }),
  saveTeam: op('save', { title: 'در حال ذخیره تیم پروژه...', successMessage: 'تیم پروژه ذخیره شد.' }),
  changeStatus: op('status', { title: 'در حال تغییر وضعیت پروژه...' }),
  deleteProject: op('delete', { title: 'در حال حذف پروژه...', successMessage: 'پروژه با موفقیت حذف شد.' }),

  saveRisk: draftOr(2, saveOf(1)),
  submitRisk: sendOp,
  deleteRisk: op('delete'),
  setRiskResponseStatus: op('status'),
  submitRiskResponse: op('submit', { title: 'در حال ارسال گزارش پاسخ ریسک...' }),
  saveRiskDefinitions: op('save'),
  saveRiskMatrixColors: op('save'),
  saveStakeholder: draftOr(2, saveOf(1)),
  submitStakeholder: sendOp,
  deleteStakeholder: op('delete'),
  saveStakeholderStrategies: op('save'),
  saveStatusUpdate: draftOr(4, (_projectId, _description, _progress, id) => ({ kind: id ? 'update' : 'create', errorNotice: false })),
  submitStatusUpdate: sendOp,
  deleteStatusUpdate: op('delete'),
  saveDelayReason: draftOr(4, (_projectId, _description, id) => ({ kind: id ? 'update' : 'create', errorNotice: false })),
  submitDelayReason: sendOp,
  deleteDelayReason: op('delete'),
  uploadDocument: draftOr(3, op('upload', { title: 'در حال بارگذاری سند...', successMessage: 'سند با موفقیت بارگذاری شد.' })),
  submitDocument: sendOp,
  uploadDocumentVersion: op('upload', { title: 'در حال بارگذاری نسخه جدید...', successMessage: 'نسخه جدید ثبت شد.' }),
  deleteDocument: op('delete'),
  downloadDocument: op('export', { title: 'در حال دریافت فایل...', successMessage: false, changesData: false }),
  syncRegisters: op('bulk', { title: 'در حال ثبت موارد پیشنهادی...' }),
  decide: decisionOf(3),

  // Planning (waterfall + agile).
  addActivity: op('create', { title: 'در حال افزودن فعالیت...' }),
  deleteActivity: op('delete', { title: 'در حال حذف فعالیت...' }),
  saveWaterfallSettings: op('save'),
  saveActivities: op('bulk', { title: 'در حال ثبت فعالیت‌ها...' }),
  createSnapshot: op('save', { title: 'در حال ذخیره نسخه‌ی برنامه...', successMessage: 'نسخه‌ی برنامه با موفقیت ذخیره شد.' }),
  deleteSnapshot: op('delete'),
  // The import dialog shows its own result (how many activities came in, the warnings): no second notice.
  importMsProject: op('import', { title: 'در حال پردازش فایل MS Project...', successMessage: false }),
  exportMsProject: op('export', { changesData: false }),
  saveKanbanTask: saveOf(1),
  deleteKanbanTask: op('delete'),
  setSprintCount: op('save'),
  saveKanbanTasks: op('bulk', { title: 'در حال ثبت وظایف...' }),
  submitActivityProgress: op('submit', { title: 'در حال ارسال گزارش پیشرفت...', successMessage: 'گزارش پیشرفت با موفقیت ارسال شد.' }),
  requestTaskStatus: op('submit', { title: 'در حال ارسال درخواست تغییر وضعیت...', successMessage: 'درخواست تغییر وضعیت ارسال شد.' }),
  decideUpdate: decisionOf(2),

  // Contracts and invoices.
  saveContract: draftOr(2, saveOf(1)),
  submitContract: sendOp,
  deleteContract: op('delete'),
  saveInvoice: draftOr(2, saveOf(1)),
  submitInvoice: sendOp,
  deleteInvoice: op('delete'),
  decideContractItem: decisionOf(2)
};

export const ACTION_OPERATIONS: Table = {
  saveAction: saveOf(0, { title: undefined }),
  deleteAction: op('delete', { title: 'در حال حذف اقدام...', successMessage: 'اقدام با موفقیت حذف شد.' }),
  requestStatus: op('submit', { title: 'در حال ارسال درخواست تغییر وضعیت...', successMessage: 'درخواست تغییر وضعیت ارسال شد.' }),
  decide: decisionOf(1)
};

export const GOVERNANCE_OPERATIONS: Table = {
  saveWorkflow: op('save', { title: 'در حال ذخیره زنجیره‌های تأیید...' }),
  setWorkflowEnabled: op('status'),
  applyWorkflowDefaults: op('save', { title: 'در حال اعمال تنظیمات استاندارد...' }),
  saveSwitches: op('save'),
  // The settings screen's one save: one processing screen and one notice for every section it changed.
  updateProjectSettings: op('save', { title: 'در حال به‌روزرسانی تنظیمات پروژه...', successMessage: 'تنظیمات پروژه با موفقیت به‌روزرسانی شد.' }),
  // The hand-over screens word their own result (after the assignee is changed too).
  delegate: op('submit', { title: 'در حال واگذاری کار...', successMessage: false }),
  endDelegation: op('update', { title: 'در حال لغو واگذاری...', successMessage: false })
};

export const STRATEGY_OPERATIONS: Table = {
  saveStrategies: op('save', { title: 'در حال ذخیره استراتژی‌ها...' }),
  saveAlignments: op('calculate', { title: 'در حال ذخیره و محاسبه‌ی هم‌راستایی...', successMessage: 'هم‌راستایی با موفقیت ذخیره شد.' }),
  uploadKnowledge: op('upload', { title: 'در حال بارگذاری سند دانش...' }),
  deleteKnowledge: op('delete'),
  downloadKnowledge: op('export', { title: 'در حال دریافت فایل...', successMessage: false, changesData: false })
};

export const DIRECTORY_OPERATIONS: Table = {
  createUser: op('create', { title: 'در حال ایجاد کاربر...', successMessage: 'کاربر با موفقیت ایجاد شد.' }),
  updateUser: op('update', { title: 'در حال به‌روزرسانی کاربر...' }),
  setUserActive: (_id, isActive) => ({ kind: 'status', errorNotice: false, successMessage: isActive ? 'کاربر فعال شد.' : 'کاربر غیرفعال شد.' }),
  deleteUser: op('delete', { title: 'در حال حذف کاربر...' }),
  saveCalendar: saveOf(0, { title: 'در حال ذخیره تقویم کاری...' }),
  deleteCalendar: op('delete', { title: 'در حال حذف تقویم کاری...' })
};
