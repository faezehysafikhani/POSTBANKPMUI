import { useEffect, useRef } from 'react';
import { runOperation } from './OperationService';

/**
 * Covers a page with the processing screen («در حال دریافت اطلاعات...») while the data it needs is on its way.
 *
 *   usePageDataOperation('page.approval_center', needsData && !(everythingLoaded || failed), failureMessage);
 *
 * `pending` is true from the moment the page needs data until all of it has arrived (or failed). While it is true one load operation
 * runs; when it turns false the operation ends - successfully, or with `failure` as the reason - and the screen fades out. A page
 * whose data is already there never shows it. Several pages share nothing: each passes its own key.
 */
export function usePageDataOperation(key: string, pending: boolean, failure: string | null = null) {
  const finish = useRef<((failure: string | null) => void) | null>(null);
  const failureRef = useRef(failure);
  failureRef.current = failure;

  useEffect(() => {
    if (pending && !finish.current) {
      void runOperation(
        { kind: 'load', key, successMessage: false, changesData: false },
        () => new Promise<{ ok: boolean; message?: string }>(resolve => {
          finish.current = reason => { finish.current = null; resolve(reason ? { ok: false, message: reason } : { ok: true }); };
        })
      );
    } else if (!pending && finish.current) {
      finish.current(failureRef.current);
    }
  }, [key, pending]);

  // Leaving the page (or the app) while it still loads: release the operation, nothing keeps the screen up.
  useEffect(() => () => { finish.current?.(null); }, []);
}
