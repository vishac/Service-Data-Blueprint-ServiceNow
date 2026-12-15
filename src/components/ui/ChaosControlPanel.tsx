import React, { useState, useEffect } from 'react';
import {
  X,
  Zap,
  AlertTriangle,
  RotateCcw,
  Shield,
  Flame,
  Database,
  Layers,
  Network,
} from 'lucide-react';
import { ConfigurationItem, UserRole } from '../../types/csdm';
import { triggerChaosSimulation, resolveAllIncidents } from '../../services/api';

interface ChaosControlPanelProps {
  cis: ConfigurationItem[];
  userRole: UserRole;
  activeChaos: boolean;
  onClose: () => void;
  onChaosTriggered: () => void;
  onIncidentsResolved: () => void;
}

export const ChaosControlPanel: React.FC<ChaosControlPanelProps> = ({
  cis,
  userRole,
  activeChaos,
  onClose,
  onChaosTriggered,
  onIncidentsResolved,
}) => {
  const [loading, setLoading] = useState(false);
  const [selectedCiId, setSelectedCiId] = useState<string>(cis[0]?.id || '');

  useEffect(() => {
    if (!selectedCiId && cis.length > 0) {
      setSelectedCiId(cis[0].id);
    }
  }, [cis, selectedCiId]);

  const canInjectChaos = userRole === 'enterprise_architect' || userRole === 'sre_operations';
  const targetCi = cis.find((c) => c.id === selectedCiId) || cis[0] || null;

  const failureModes = [
    {
      id: 'outage',
      title: 'Complete CI Outage / Unreachable',
      description: 'Marks the selected PDI Configuration Item critical to test upstream CSDM service impact.',
      icon: Flame,
    },
    {
      id: 'saturation',
      title: 'Resource Saturation / High Latency',
      description: 'Simulates dependency degradation across upstream Application & Business Services.',
      icon: Database,
    },
    {
      id: 'partition',
      title: 'Network / Connectivity Partition',
      description: 'Validates dependency blast radius propagation along cmdb_rel_ci edges.',
      icon: Network,
    },
    {
      id: 'crash',
      title: 'Runtime Process / Container Restart',
      description: 'Evaluates service resilience for the selected Configuration Item.',
      icon: Layers,
    },
  ];

  const handleTrigger = async (desc: string) => {
    if (!canInjectChaos || !targetCi) return;
    setLoading(true);
    try {
      await triggerChaosSimulation(targetCi.id, `${desc} (${targetCi.name})`);
      onChaosTriggered();
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleResolve = async () => {
    setLoading(true);
    try {
      await resolveAllIncidents();
      onIncidentsResolved();
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="chaos-modal-title"
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="ui-surface rounded-2xl w-full max-w-lg overflow-hidden text-xs">
        <div className="p-4 border-b border-[var(--color-border-default)] flex items-center justify-between bg-[var(--color-bg-surface-raised)]">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-[var(--color-danger-bg)] border border-red-500/40 text-[var(--color-danger-text)]">
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <h2 id="chaos-modal-title" className="text-sm font-bold text-[var(--color-text-primary)]">
                Failure Impact Simulation (Live PDI CIs)
              </h2>
              <p className="text-[var(--color-text-secondary)] text-[11px]">
                Test CSDM 5.0 dependency blast radius on any synced Configuration Item.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Failure Impact Simulation"
            className="ui-btn-secondary p-1.5 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {!canInjectChaos && (
            <div className="p-3 rounded-xl bg-[var(--color-warning-bg)] border border-amber-500/40 text-[var(--color-warning-text)] flex items-center gap-2 text-xs">
              <Shield className="w-4 h-4 shrink-0" />
              <span>
                Role <strong>{userRole.replace(/_/g, ' ')}</strong> is not authorized to run simulations.
              </span>
            </div>
          )}

          {activeChaos && (
            <div className="p-3 rounded-xl bg-[var(--color-danger-bg)] border border-red-500/40 text-[var(--color-danger-text)] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span className="font-semibold">Active Simulation Running</span>
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={handleResolve}
                className="ui-btn-primary px-3 py-1.5 rounded-lg font-bold cursor-pointer"
              >
                Restore Baseline
              </button>
            </div>
          )}

          <div>
            <label className="block text-[11px] font-semibold text-[var(--color-text-primary)] mb-1.5">
              Target PDI Configuration Item:
            </label>
            <select
              value={targetCi?.id || ''}
              onChange={(e) => setSelectedCiId(e.target.value)}
              disabled={cis.length === 0}
              className="ui-input w-full rounded-lg px-3 py-2 text-xs"
            >
              {cis.length === 0 ? (
                <option value="">No PDI CIs loaded — connect and scan PDI first</option>
              ) : (
                cis.map((c) => (
                  <option key={c.id} value={c.id}>
                    Tier {c.tier} • {c.name} ({c.ciClass || c.category})
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="space-y-2">
            <div className="text-[var(--color-text-secondary)] font-semibold text-[11px] uppercase tracking-wider">
              Select Simulation Mode:
            </div>

            {failureModes.map((sc) => {
              const Icon = sc.icon;
              return (
                <div
                  key={sc.id}
                  className="ui-surface p-3 rounded-xl flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="p-2 rounded-lg bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] shrink-0">
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[var(--color-text-primary)] font-semibold text-xs">
                        {sc.title}
                      </div>
                      <div className="text-[11px] text-[var(--color-text-secondary)]">
                        {sc.description}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={!canInjectChaos || loading || !targetCi}
                    onClick={() => handleTrigger(sc.title)}
                    className="px-3 py-1.5 rounded-lg bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] border border-red-500/40 hover:border-red-500 font-semibold transition shrink-0 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    Simulate
                  </button>
                </div>
              );
            })}
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="button"
              onClick={handleResolve}
              disabled={loading}
              className="ui-btn-secondary flex items-center gap-1.5 px-4 py-2 rounded-xl font-medium cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
              <span>Clear Simulation</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
