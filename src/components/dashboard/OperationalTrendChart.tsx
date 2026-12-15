import React from 'react';
import type { TrendPoint } from '../../services/executiveInsights';

interface OperationalTrendChartProps {
  data: TrendPoint[];
}

export const OperationalTrendChart: React.FC<OperationalTrendChartProps> = ({ data }) => {
  const width = 340;
  const height = 112;
  const padLeft = 28;
  const padRight = 10;
  const padTop = 12;
  const padBottom = 22;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const maxOpened = Math.max(1, ...data.map((d) => d.opened));
  const groupW = plotW / Math.max(1, data.length);

  return (
    <div className="w-full space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--color-text-secondary)]">
        <span>6-Month Incident Volume</span>
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-2 h-2 rounded-xs bg-[var(--color-action-primary)]/45" />
            Standard
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-2 h-2 rounded-xs bg-[var(--color-danger-text)]" />
            P1 / P2
          </span>
        </div>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-28 overflow-visible"
        role="img"
        aria-label="Incidents opened per month over the last six months"
      >
        {[0, 0.5, 1].map((tick) => {
          const y = padTop + plotH * (1 - tick);
          const val = Math.round(maxOpened * tick);
          return (
            <g key={tick}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                stroke="var(--color-border-default)"
                strokeDasharray={tick === 0 ? undefined : '2 2'}
                strokeWidth="1"
              />
              <text
                x={padLeft - 5}
                y={y + 3}
                textAnchor="end"
                fill="var(--color-text-secondary)"
                fontSize="9"
                className="font-mono tabular-nums"
              >
                {val}
              </text>
            </g>
          );
        })}

        {data.map((t, idx) => {
          const cx = padLeft + groupW * idx + groupW / 2;
          const barW = Math.min(24, groupW * 0.58);
          const totalH = t.opened > 0 ? Math.max(2, (t.opened / maxOpened) * plotH) : 0;
          const p1p2H = t.p1p2 > 0 ? Math.max(2, (t.p1p2 / maxOpened) * plotH) : 0;
          const stdH = Math.max(0, totalH - p1p2H);

          return (
            <g key={t.month}>
              <title>{`${t.month}: ${t.opened} opened (${t.p1p2} P1/P2)`}</title>
              {stdH > 0 && (
                <rect
                  x={cx - barW / 2}
                  y={padTop + plotH - totalH}
                  width={barW}
                  height={stdH}
                  fill="var(--color-action-primary)"
                  fillOpacity="0.4"
                  rx="2"
                />
              )}
              {p1p2H > 0 && (
                <rect
                  x={cx - barW / 2}
                  y={padTop + plotH - p1p2H}
                  width={barW}
                  height={p1p2H}
                  fill="var(--color-danger-text)"
                  rx="2"
                />
              )}
              <text
                x={cx}
                y={height - 5}
                textAnchor="middle"
                fill="var(--color-text-secondary)"
                fontSize="9"
                className="font-mono"
              >
                {t.month.slice(5)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};
