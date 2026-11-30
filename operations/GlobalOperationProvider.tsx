import React from 'react';
import { GlobalOperationOverlay } from './GlobalOperationOverlay';
import { ToastHost } from './ToastHost';
import './operation-overlay.css';

/**
 * Mounted once at the root of the app (App.tsx): draws the processing screen and the notices for every operation of every module.
 * The operations themselves run through OperationService (runOperation / withOperations / useGlobalOperation), which needs no
 * React context, so the data contexts can use it too.
 */
export function GlobalOperationProvider({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <GlobalOperationOverlay />
      <ToastHost />
    </>
  );
}
