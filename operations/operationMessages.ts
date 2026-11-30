import type { OperationKind } from './operationTypes';

/** The default wording per kind of operation (Persian, the product's language). A module may give its own per operation. */
export const OPERATION_TEXT: Record<OperationKind, { title: string; success: string }> = {
  create: { title: 'در حال ایجاد اطلاعات...', success: 'اطلاعات با موفقیت ایجاد شد.' },
  save: { title: 'در حال ذخیره اطلاعات...', success: 'اطلاعات با موفقیت ذخیره شد.' },
  update: { title: 'در حال به‌روزرسانی اطلاعات...', success: 'اطلاعات با موفقیت به‌روزرسانی شد.' },
  delete: { title: 'در حال حذف اطلاعات...', success: 'اطلاعات با موفقیت حذف شد.' },
  approve: { title: 'در حال تأیید درخواست...', success: 'درخواست با موفقیت تأیید شد.' },
  reject: { title: 'در حال ثبت رد درخواست...', success: 'درخواست رد شد.' },
  status: { title: 'در حال تغییر وضعیت...', success: 'وضعیت با موفقیت تغییر کرد.' },
  submit: { title: 'در حال ارسال اطلاعات...', success: 'اطلاعات با موفقیت ارسال شد.' },
  calculate: { title: 'در حال انجام محاسبات...', success: 'محاسبات با موفقیت انجام شد.' },
  import: { title: 'در حال پردازش فایل...', success: 'اطلاعات با موفقیت وارد شد.' },
  export: { title: 'در حال آماده‌سازی فایل...', success: 'فایل با موفقیت آماده شد.' },
  upload: { title: 'در حال بارگذاری فایل...', success: 'فایل با موفقیت بارگذاری شد.' },
  bulk: { title: 'در حال انجام عملیات گروهی...', success: 'عملیات گروهی با موفقیت انجام شد.' },
  // Reading a page's data (only for pages that ask for it): the same screen, no success notice.
  load: { title: 'در حال دریافت اطلاعات...', success: '' }
};

export const DEFAULT_DESCRIPTION = 'لطفاً تا تکمیل فرآیند منتظر بمانید.';
export const LONG_RUNNING_TEXT = 'این عملیات بیش از حد معمول طول کشیده است. پردازش همچنان ادامه دارد؛ لطفاً صفحه را نبندید.';

/** The connection dropped or the time ran out while data was being changed: the backend may have done it or not. */
export const UNCERTAIN_TEXT =
  'ارتباط با سرور در میانه‌ی کار قطع شد و نتیجه‌ی عملیات مشخص نیست. پیش از تلاش دوباره، فهرست را بازخوانی کنید تا از ثبت دوباره جلوگیری شود.';
export const NETWORK_TEXT = 'ارتباط با سرور برقرار نشد. اتصال شبکه را بررسی کنید و دوباره تلاش کنید.';
export const TIMEOUT_TEXT = 'پاسخ سرور در زمان مقرر دریافت نشد. لطفاً دوباره تلاش کنید.';
export const SESSION_TEXT = 'نشست کاربری شما به پایان رسیده است. لطفاً دوباره وارد شوید؛ اطلاعات واردشده در فرم حفظ شده است.';
export const FORBIDDEN_TEXT = 'شما مجوز انجام این عملیات را ندارید.';
export const CANCELLED_TEXT = 'عملیات لغو شد.';
export const GENERIC_ERROR_TEXT = 'عملیات انجام نشد. لطفاً دوباره تلاش کنید.';
export const SERVER_ERROR_TEXT = 'خطایی در سرور رخ داد و عملیات انجام نشد. لطفاً دوباره تلاش کنید.';
