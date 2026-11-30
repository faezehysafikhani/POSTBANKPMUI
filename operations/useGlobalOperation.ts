import { useSyncExternalStore } from 'react';
import { getActiveOperations, notifySuccess, runOperation, subscribeOperations } from './OperationService';

const subscribe = (listener: () => void) => subscribeOperations(() => listener());

/**
 * For a screen that runs an operation of its own (not through a data context):
 *
 *   const { run } = useGlobalOperation();
 *   const outcome = await run({ kind: 'save', title: 'در حال ذخیره تنظیمات...' }, () => api.saveSomething(...));
 *   if (outcome.ok) ...                    // the success notice is already shown
 *   else if (!outcome.notified) ...        // only when the screen asked to show the failure itself (errorNotice: false)
 *
 * `busy` is true while any operation runs (for disabling a button that is not under the processing screen).
 */
export function useGlobalOperation() {
  const busy = useSyncExternalStore(subscribe, () => getActiveOperations().length > 0, () => false);
  return { run: runOperation, notifySuccess, busy };
}
