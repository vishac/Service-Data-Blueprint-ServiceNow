import React from 'react';
import { Lock } from 'lucide-react';
import { ServiceNowWriteControl } from './ServiceNowWriteControl';

/**
 * ADMIN › Assessment mode. The one place an admin turns assessment mode on and manages the
 * ServiceNow write switches. App.tsx renders it for admins only; the server enforces the setting.
 */
export const AssessmentModeView: React.FC = () => (
  <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
    <div className="ui-page-container max-w-[1160px]">
      <div className="border-b border-[var(--color-border-default)] pb-4 flex items-center gap-3">
        <Lock className="w-6 h-6 text-[var(--color-action-primary)]" />
        <div>
          <h1 className="text-2xl font-bold text-[var(--color-text-primary)]">Assessment mode</h1>
          <p className="text-xs text-[var(--color-text-secondary)] mt-0.5 max-w-3xl">
            Turn this on before a client assessment. CI Compass then reads ServiceNow and writes nothing: provisioning, dry runs and
            IRE tools are refused by the server. Admins can turn it on and off; turning it off needs a reason, is audit-logged and
            leaves writes off. The evidence pack checks that the mode was on for the whole scan (see docs/ASSESSMENT-MODE.md).
          </p>
        </div>
      </div>
      <ServiceNowWriteControl canEdit />
    </div>
  </div>
);
