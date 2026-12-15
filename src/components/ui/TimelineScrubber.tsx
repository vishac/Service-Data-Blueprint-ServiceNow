import React, { useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Clock,
  Tag,
  AlertCircle,
  GitCommit,
  ArrowUpCircle,
  Zap,
} from 'lucide-react';
import { HistoricalEvent } from '../../types/csdm';

interface TimelineScrubberProps {
  events: HistoricalEvent[];
  currentTimeOffset: number; // 0 (now) to -120 (2 hours ago)
  onScrub: (offsetMin: number) => void;
  isLive: boolean;
  onToggleLive: () => void;
  onSelectEvent: (event: HistoricalEvent) => void;
}

export const TimelineScrubber: React.FC<TimelineScrubberProps> = ({
  events,
  currentTimeOffset,
  onScrub,
  isLive,
  onToggleLive,
  onSelectEvent,
}) => {
  const [isPlaying, setIsPlaying] = useState(false);

  // Playback timer effect
  React.useEffect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;
    if (isPlaying && !isLive) {
      interval = setInterval(() => {
        onScrub(Math.min(0, currentTimeOffset + 5));
        if (currentTimeOffset >= 0) {
          setIsPlaying(false);
          onToggleLive();
        }
      }, 1000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isPlaying, isLive, currentTimeOffset, onScrub, onToggleLive]);

  const getEventIcon = (type: string) => {
    switch (type) {
      case 'deployment':
        return <GitCommit className="w-3 h-3 text-[#0a76db] dark:text-[#6fb5f7]" />;
      case 'change_request':
        return <Tag className="w-3 h-3 text-[#0a76db] dark:text-[#6fb5f7]" />;
      case 'incident':
        return <AlertCircle className="w-3 h-3 text-red-600 dark:text-red-400" />;
      case 'auto_scale':
        return <ArrowUpCircle className="w-3 h-3 text-[var(--color-action-primary)]" />;
      default:
        return <Zap className="w-3 h-3 text-amber-600 dark:text-amber-400" />;
    }
  };

  return (
    <div className="h-16 bg-[var(--color-bg-surface)] border-t border-[var(--color-border-default)] px-4 flex items-center justify-between z-30 relative text-xs gap-4 shrink-0">
      {/* Left: Playback Controls & Status Mode */}
      <div className="flex items-center gap-3 shrink-0">
        <button
          id="btn-toggle-live"
          type="button"
          onClick={onToggleLive}
          className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border transition cursor-pointer ${
            isLive
              ? 'bg-[var(--color-success-bg)] text-[var(--color-success-text)] border-[var(--color-action-primary)] shadow-sm'
              : 'ui-btn-secondary text-[var(--color-text-secondary)]'
          }`}
          title="Switch to Real-Time Authoritative Streaming"
        >
          <span
            className={`w-2 h-2 rounded-full ${
              isLive ? 'bg-[var(--color-action-primary)] animate-ping' : 'bg-[var(--color-text-disabled)]'
            }`}
          />
          <span className="font-mono text-[11px] font-bold">
            {isLive ? 'LIVE STREAM' : 'HISTORICAL CORRELATION'}
          </span>
        </button>

        {!isLive && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setIsPlaying(!isPlaying)}
              className="ui-btn-secondary p-1.5 rounded-lg cursor-pointer"
              title={isPlaying ? 'Pause Playback' : 'Play Historical Evolution'}
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => {
                onScrub(-120);
                setIsPlaying(false);
              }}
              className="ui-btn-secondary p-1.5 rounded-lg cursor-pointer"
              title="Rewind to -120m"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="text-[var(--color-text-secondary)] font-mono text-[11px] hidden sm:block tabular-nums">
          {currentTimeOffset === 0 ? (
            <span className="text-[var(--color-action-primary)] font-bold">Now (T-0m)</span>
          ) : (
            <span className="text-amber-600 dark:text-amber-400 font-bold">T{currentTimeOffset}m ago</span>
          )}
        </div>
      </div>

      {/* Center: Interactive Scrubber Track & Markers */}
      <div className="flex-1 relative flex flex-col justify-center px-2">
        <div className="relative w-full flex items-center">
          <input
            id="input-timeline-slider"
            type="range"
            min="-120"
            max="0"
            step="1"
            value={currentTimeOffset}
            onChange={(e) => {
              onScrub(parseInt(e.target.value, 10));
              if (isLive) onToggleLive();
            }}
            aria-label="Historical telemetry time offset"
            className="w-full accent-[var(--color-action-primary)] h-1.5 bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg cursor-pointer"
          />

          {/* Event Flags on Timeline */}
          {events.map((evt) => {
            const pct = ((evt.timeOffsetMin + 120) / 120) * 100;
            return (
              <button
                key={evt.id}
                type="button"
                onClick={() => {
                  onScrub(evt.timeOffsetMin);
                  if (isLive) onToggleLive();
                  onSelectEvent(evt);
                }}
                style={{ left: `${pct}%` }}
                className="ui-surface absolute -top-3.5 -translate-x-1/2 p-1 rounded-full hover:scale-125 hover:border-[var(--color-action-primary)] transition-all z-10 group cursor-pointer"
                title={`${evt.title} (${evt.timeOffsetMin}m ago)`}
              >
                {getEventIcon(evt.type)}
                <div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 hidden group-hover:block pointer-events-none z-50">
                  <div className="ui-surface rounded-lg px-2.5 py-1 text-[10px] text-[var(--color-text-primary)] whitespace-nowrap">
                    <span className="font-semibold text-[#0a76db] dark:text-[#6fb5f7]">
                      [{evt.type.toUpperCase()}]
                    </span>{' '}
                    {evt.title} ({evt.timeOffsetMin}m)
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        <div className="flex justify-between text-[10px] font-mono text-[var(--color-text-disabled)] mt-1">
          <span>-2h</span>
          <span>-1h</span>
          <span>-30m</span>
          <span>Live Now</span>
        </div>
      </div>

      {/* Right: Active Event Legend */}
      <div className="hidden lg:flex items-center gap-2 text-[11px] text-[var(--color-text-secondary)] shrink-0">
        <Clock className="w-3.5 h-3.5 text-[#0a76db] dark:text-[#6fb5f7]" />
        <span>
          {events.length > 0
            ? `${events.length} PDI event(s) in last 2h`
            : 'No PDI events in last 2h'}
        </span>
      </div>
    </div>
  );
};
