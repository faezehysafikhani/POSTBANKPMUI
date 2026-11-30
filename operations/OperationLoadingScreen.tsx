import React from 'react';
import { LONG_RUNNING_TEXT } from './operationMessages';
import { toPersianDigits } from '../utils';

/**
 * What the processing screen shows: the system's logo inside a turning ring in the theme's colour, the operation's heading and a
 * short line. A progress bar appears only when the backend reports real progress; otherwise only the ring turns.
 */
export function OperationLoadingScreen({ logo, systemName, title, description, longRunning, progress, extraCount }: {
  logo: string;
  systemName: string;
  title: string;
  description: string;
  longRunning: boolean;
  progress: number | null;
  /** How many other operations are running too (0: none). */
  extraCount: number;
}) {
  return (
    <div className="gop-card">
      <div className="gop-mark" aria-hidden="true">
        <svg className="gop-ring" viewBox="0 0 120 120" focusable="false">
          <circle className="gop-ring-track" cx="60" cy="60" r="54" />
          <circle className="gop-ring-arc" cx="60" cy="60" r="54" pathLength="100" />
        </svg>
        <img className="gop-logo" src={logo} alt="" draggable={false} />
      </div>
      <h2 className="gop-title" id="gop-title">{title}</h2>
      <p className="gop-description" id="gop-description">{longRunning ? LONG_RUNNING_TEXT : description}</p>
      {progress !== null && (
        <div className="gop-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} aria-label="میزان پیشرفت">
          <span className="gop-progress-bar" style={{ inlineSize: `${progress}%` }} />
          <span className="gop-progress-text">{toPersianDigits(String(progress))}٪</span>
        </div>
      )}
      {extraCount > 0 && <p className="gop-more">{`${toPersianDigits(String(extraCount))} عملیات دیگر نیز در حال انجام است.`}</p>}
      <span className="gop-system">{systemName}</span>
    </div>
  );
}
