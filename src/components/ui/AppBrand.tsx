import React from 'react';
import { Sun, Moon } from 'lucide-react';
import { ThemePreference, useTheme } from './ThemeContext';
import { PRODUCT_NAME } from '../../config/brand';

interface AppLogoProps {
  /** 'bright' for light surfaces; 'dark' for dark surfaces. */
  variant: 'bright' | 'dark';
  height?: number;
  className?: string;
}

/**
 * Neutral product wordmark. Uses no third-party brand name, logo or image asset.
 */
export const AppLogo: React.FC<AppLogoProps> = ({
  variant,
  height = 28,
  className = '',
}) => {
  const wordColor = variant === 'dark' ? '#ffffff' : 'var(--color-text-primary)';
  const markColor = variant === 'dark' ? '#ffffff' : 'currentColor';
  const size = Math.round(height * 0.92);

  return (
    <span
      className={`inline-flex items-center gap-2 select-none shrink-0 ${className}`}
      aria-label={PRODUCT_NAME}
      role="img"
    >
      <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <rect x="3" y="3" width="11" height="11" rx="2.5" stroke={markColor} strokeWidth="2.5" />
        <rect x="18" y="3" width="11" height="11" rx="2.5" stroke={markColor} strokeWidth="2.5" />
        <rect x="10.5" y="18" width="11" height="11" rx="2.5" stroke={markColor} strokeWidth="2.5" />
        <path d="M8.5 14v2.5h15V14M16 16.5V18" stroke={markColor} strokeWidth="2" />
      </svg>
      <span
        style={{
          color: wordColor,
          fontSize: `${Math.max(15, Math.round(height * 0.6))}px`,
          letterSpacing: '-0.02em',
          lineHeight: 1,
        }}
        className="font-bold tracking-tight"
      >
        {PRODUCT_NAME}
      </span>
    </span>
  );
};

export const ThemeSwitcher: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { preference, setPreference } = useTheme();

  const options: { key: ThemePreference; label: string; icon: React.ReactNode }[] = [
    { key: 'bright', label: 'Light', icon: <Sun className="w-3.5 h-3.5" /> },
    { key: 'dark', label: 'Dark', icon: <Moon className="w-3.5 h-3.5" /> },
  ];

  return (
    <div
      role="group"
      aria-label="Color theme"
      className="inline-flex items-center p-0.5 rounded-lg border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]"
    >
      {options.map((opt) => {
        const active = preference === opt.key;
        return (
          <button
            key={opt.key}
            type="button"
            onClick={() => setPreference(opt.key)}
            aria-pressed={active}
            title={`Switch to ${opt.label} theme`}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus-ring)] ${
              active
                ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
            }`}
          >
            {opt.icon}
            {!compact && <span className="hidden sm:inline">{opt.label}</span>}
          </button>
        );
      })}
    </div>
  );
};
