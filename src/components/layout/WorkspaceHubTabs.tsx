import React from 'react';

export interface WorkspaceHubTab<T extends string = string> {
  id: T;
  label: string;
  hidden?: boolean;
}

interface WorkspaceHubTabsProps<T extends string> {
  tabs: WorkspaceHubTab<T>[];
  activeTab: T;
  onSelect: (tab: T) => void;
  ariaLabel: string;
  rightSlot?: React.ReactNode;
}

export function WorkspaceHubTabs<T extends string>({
  tabs,
  activeTab,
  onSelect,
  ariaLabel,
  rightSlot,
}: WorkspaceHubTabsProps<T>) {
  const visibleTabs = tabs.filter((t) => !t.hidden);

  return (
    <div className="border-b border-[var(--color-border-default)] bg-[var(--color-bg-surface)] px-4 sm:px-6 py-2 flex items-center justify-between gap-3 flex-wrap shrink-0">
      <div role="tablist" aria-label={ariaLabel} className="flex items-center gap-1 overflow-x-auto max-w-full">
        {visibleTabs.map((tab) => {
          const active = tab.id === activeTab;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onSelect(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus-ring)] ${
                active
                  ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                  : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      {rightSlot && <div className="shrink-0">{rightSlot}</div>}
    </div>
  );
}
