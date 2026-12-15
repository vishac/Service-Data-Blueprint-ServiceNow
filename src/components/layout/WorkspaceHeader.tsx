import React from 'react';
import { Download, FileCode, LogOut, Menu, MoreHorizontal, Table2 } from 'lucide-react';
import { EnterpriseUser, ROLE_LABELS } from '../../types/enterprise';
import { type BreadcrumbAction, type BreadcrumbSegment } from '../../services/navRoute';
import { HeaderBreadcrumbs } from './HeaderBreadcrumbs';
import { ThemeSwitcher } from '../ui/AppBrand';

interface WorkspaceHeaderProps {
  breadcrumbs: BreadcrumbSegment[];
  currentUser: EnterpriseUser;
  toolsMenuOpen: boolean;
  onToggleToolsMenu: () => void;
  onCloseToolsMenu: () => void;
  onOpenMobileNav: () => void;
  onBreadcrumbNavigate: (action: BreadcrumbAction) => void;
  onOpenExportModal: () => void;
  onOpenBundles: () => void;
  onOpenApiDocs: () => void;
  onLogout: () => void;
}

export const WorkspaceHeader: React.FC<WorkspaceHeaderProps> = ({
  breadcrumbs,
  currentUser,
  toolsMenuOpen,
  onToggleToolsMenu,
  onCloseToolsMenu,
  onOpenMobileNav,
  onBreadcrumbNavigate,
  onOpenExportModal,
  onOpenBundles,
  onOpenApiDocs,
  onLogout,
}) => (
  <header className="min-h-14 py-1.5 bg-[var(--color-bg-surface)] border-b border-[var(--color-border-default)] px-3 sm:px-5 flex flex-wrap items-center justify-between gap-2 sm:gap-3 shrink-0 z-30">
    {/* Zone 1: Mobile trigger + Breadcrumb trail */}
    <div className="flex items-center gap-2 text-xs text-[var(--color-text-secondary)] min-w-0 flex-1">
      <button
        type="button"
        onClick={onOpenMobileNav}
        aria-label="Open navigation menu"
        className="lg:hidden ui-btn-secondary p-1.5 rounded-lg shrink-0"
      >
        <Menu className="w-4 h-4" />
      </button>
      <HeaderBreadcrumbs segments={breadcrumbs} onNavigate={onBreadcrumbNavigate} />
    </div>

    {/* Zone 2: Theme toggle + Quick tools + Authenticated user */}
    <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2 shrink-0 max-w-full">
      <ThemeSwitcher compact />

      <div className="relative">
        <button
          type="button"
          onClick={onToggleToolsMenu}
          className="ui-btn-secondary p-1.5 rounded-lg"
          title="Tools and Exports"
          aria-label="Tools and Exports"
        >
          <MoreHorizontal className="w-4 h-4" />
        </button>
        {toolsMenuOpen && (
          <div className="ui-surface absolute right-0 top-full mt-1.5 w-48 rounded-xl p-1.5 z-50 text-xs">
            <button
              type="button"
              onClick={() => {
                onCloseToolsMenu();
                onOpenExportModal();
              }}
              className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-[var(--color-bg-hover)] text-[var(--color-text-primary)] flex items-center gap-2"
            >
              <Download className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
              <span>Export CMDB JSON/CSV</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onCloseToolsMenu();
                onOpenBundles();
              }}
              className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-[var(--color-bg-hover)] text-[var(--color-text-primary)] flex items-center gap-2"
            >
              <Table2 className="w-3.5 h-3.5 text-[var(--color-link)]" />
              <span>CMDB &amp; CSDM Bundles</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onCloseToolsMenu();
                onOpenApiDocs();
              }}
              className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-[var(--color-bg-hover)] text-[var(--color-text-primary)] flex items-center gap-2"
            >
              <FileCode className="w-3.5 h-3.5 text-[var(--color-text-secondary)]" />
              <span>API Documentation</span>
            </button>
          </div>
        )}
      </div>

      <div className="flex items-center gap-2.5 pl-2 ml-1 border-l border-[var(--color-border-default)]">
        <div className="hidden xl:block text-right">
          <div className="text-xs font-bold text-[var(--color-text-primary)] leading-tight">
            {currentUser.fullName}
          </div>
          <div className="text-[10px] font-semibold text-[var(--color-link)] leading-tight">
            {ROLE_LABELS[currentUser.role]}
          </div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="ui-btn-secondary flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0"
          title="Sign out"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Sign Out</span>
        </button>
      </div>
    </div>
  </header>
);
