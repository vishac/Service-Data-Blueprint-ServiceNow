import React from 'react';
import { ChevronRight } from 'lucide-react';
import type { BreadcrumbAction, BreadcrumbSegment } from '../../services/navRoute';

interface HeaderBreadcrumbsProps {
  segments: BreadcrumbSegment[];
  onNavigate: (action: BreadcrumbAction) => void;
}

export const HeaderBreadcrumbs: React.FC<HeaderBreadcrumbsProps> = ({ segments, onNavigate }) => {
  return (
    <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 min-w-0 overflow-hidden">
      {segments.map((crumb, idx) => {
        const isLast = idx === segments.length - 1;
        const isClickable = !isLast && Boolean(crumb.href && crumb.action);
        return (
          <React.Fragment key={`${crumb.label}-${idx}`}>
            {idx > 0 && <ChevronRight className="w-3.5 h-3.5 opacity-60 shrink-0" />}
            {isClickable && crumb.href && crumb.action ? (
              <a
                href={crumb.href}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate(crumb.action!);
                }}
                title={`Go back to ${crumb.label}`}
                className="truncate text-[var(--color-text-secondary)] hover:text-[var(--color-action-primary)] hover:underline underline-offset-2 transition-colors cursor-pointer"
              >
                {crumb.label}
              </a>
            ) : (
              <span
                aria-current={isLast ? 'page' : undefined}
                className={`truncate ${
                  isLast ? 'text-[var(--color-text-primary)] font-bold' : ''
                }`}
              >
                {crumb.label}
              </span>
            )}
          </React.Fragment>
        );
      })}
    </nav>
  );
};
