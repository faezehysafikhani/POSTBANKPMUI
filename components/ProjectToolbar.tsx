import React from 'react';

/**
 * One button of a project's toolbar. The toolbar is only a place to show them: what each button does is decided by the tab that is
 * open (the page builds this list from that tab's own handlers and its own permissions), and a tab that has no such operation simply
 * has no such button - nothing from another tab takes its place.
 */
export interface ToolbarAction {
  key: string;
  kind: 'save' | 'send' | 'add' | 'pdf';
  icon: string;
  title: string;
  onClick: () => void;
  /** Shown but not usable now (for instance: no project exists yet). The reason is the title. */
  disabled?: boolean;
  /** An operation of this tab is running: the button spins and cannot be pressed again. */
  busy?: boolean;
}

const classOf: Record<ToolbarAction['kind'], string> = {
  save: 'save-btn',
  send: 'action-button send-approval-btn',
  add: 'action-button',
  pdf: 'action-button no-print'
};

/**
 * The buttons that used to sit in the page header, under the tab bar and above the tab's content. It keeps the header's classes, so the
 * theme, RTL and compact styles that dress those buttons still apply, and it is left out of the printed / PDF copy.
 */
export function ProjectToolbar({ tabId, actions, outputs, extra }: { tabId: string; actions: ToolbarAction[]; outputs?: React.ReactNode; extra?: React.ReactNode }): React.ReactElement | null {
  if (actions.length === 0 && !outputs && !extra) return null;
  return (
    <div className="project-toolbar page-header-actions form-header-actions no-print" role="toolbar" data-toolbar-tab={tabId} aria-label="عملیات بخش">
      {outputs}
      {extra}
      {actions.map(action => (
        <button
          key={`${tabId}:${action.key}`}
          type="button"
          className={classOf[action.kind]}
          onClick={action.onClick}
          disabled={action.disabled || action.busy}
          title={action.title}
          aria-label={action.title}
          aria-busy={action.busy || undefined}
          data-toolbar-action={action.key}
          style={action.kind === 'pdf' ? { padding: '0.6rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#ef4444', border: 'none', color: '#fff', borderRadius: '8px' } : undefined}
        >
          <span className={`material-symbols-outlined${action.busy ? ' spin' : ''}`} style={action.kind === 'pdf' ? { color: '#fff' } : undefined}>{action.busy ? 'sync' : action.icon}</span>
        </button>
      ))}
    </div>
  );
}
