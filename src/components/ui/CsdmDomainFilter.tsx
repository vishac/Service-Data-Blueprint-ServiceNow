import React from 'react';
import { CsdmDomain, ConfigurationItem } from '../../types/csdm';
import { CSDM_DOMAINS_INFO } from '../../data/mockCsdmData';

interface CsdmDomainFilterProps {
  activeDomains: Set<CsdmDomain>;
  onToggleDomain: (domain: CsdmDomain) => void;
  onSelectAll: () => void;
  cis: ConfigurationItem[];
}

export const CsdmDomainFilter: React.FC<CsdmDomainFilterProps> = ({
  activeDomains,
  onToggleDomain,
  onSelectAll,
  cis,
}) => {
  const getDomainCount = (domainId: string) => {
    return cis.filter((c) => c.domain === domainId).length;
  };

  const allSelected = activeDomains.size === CSDM_DOMAINS_INFO.length;

  return (
    <div className="bg-[var(--color-bg-surface)] border-b border-[var(--color-border-default)] px-4 py-2 flex items-center justify-between text-xs overflow-x-auto gap-3 shrink-0">
      <div className="flex items-center gap-2">
        <span className="text-[11px] font-mono uppercase tracking-wider text-[var(--color-text-secondary)] font-semibold hidden md:inline">
          CSDM 5.0 Domains:
        </span>

        {CSDM_DOMAINS_INFO.map((domain) => {
          const isActive = activeDomains.has(domain.id as CsdmDomain);
          const count = getDomainCount(domain.id);

          return (
            <button
              key={domain.id}
              id={`filter-domain-${domain.id}`}
              type="button"
              onClick={() => onToggleDomain(domain.id as CsdmDomain)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-all whitespace-nowrap cursor-pointer ${
                isActive
                  ? 'bg-[var(--color-bg-surface-raised)] text-[var(--color-text-primary)] shadow-sm font-semibold'
                  : 'bg-[var(--color-bg-subtle)] text-[var(--color-text-disabled)] border-[var(--color-border-default)] hover:text-[var(--color-text-primary)]'
              }`}
              style={{
                borderColor: isActive ? domain.color : undefined,
              }}
              title={domain.description}
            >
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: domain.color, opacity: isActive ? 1 : 0.45 }}
              />
              <span>{domain.name}</span>
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono tabular-nums ${
                  isActive
                    ? 'bg-[var(--color-bg-subtle)] text-[var(--color-text-primary)] border border-[var(--color-border-default)]'
                    : 'bg-[var(--color-bg-surface)] text-[var(--color-text-disabled)]'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          id="btn-filter-all"
          type="button"
          onClick={onSelectAll}
          className={`px-3 py-1 text-xs rounded-lg border transition cursor-pointer ${
            allSelected
              ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border-[var(--color-border-strong)] font-semibold'
              : 'ui-btn-secondary font-medium'
          }`}
        >
          {allSelected ? 'Showing All 5 Layers' : 'Reset Filter'}
        </button>
      </div>
    </div>
  );
};
