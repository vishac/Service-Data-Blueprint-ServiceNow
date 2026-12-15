import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { fetchAuthConfig } from '../../services/enterpriseApi';

/**
 * Always-visible strip while the testing-only demo login is on. It cannot be dismissed: the point
 * is that nobody mistakes a demo-enabled environment for a production one.
 * Publishes its rendered height to `--demo-banner-h` so scrollable views never clip behind it.
 */
export const DemoModeBanner: React.FC = () => {
  const [appEnv, setAppEnv] = useState<string | null>(null);
  const bannerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    fetchAuthConfig()
      .then((cfg) => setAppEnv(cfg.demoLoginActive ? cfg.appEnv : null))
      .catch(() => setAppEnv(null));
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    if (!appEnv || !bannerRef.current) {
      root.style.setProperty('--demo-banner-h', '0px');
      return;
    }

    const updateHeight = () => {
      if (!bannerRef.current) return;
      const h = Math.ceil(bannerRef.current.getBoundingClientRect().height);
      root.style.setProperty('--demo-banner-h', `${h}px`);
    };

    updateHeight();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateHeight) : null;
    ro?.observe(bannerRef.current);
    window.addEventListener('resize', updateHeight, { passive: true });
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateHeight);
      root.style.setProperty('--demo-banner-h', '0px');
    };
  }, [appEnv]);

  if (!appEnv) return null;
  return (
    <div
      ref={bannerRef}
      role="alert"
      className="fixed bottom-0 inset-x-0 z-[100] flex items-center justify-center gap-2 px-3 py-1 text-[11px] leading-snug text-center font-semibold bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] border-t-2 border-[var(--color-danger-text)]"
    >
      <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>
        DEMO LOGIN IS ON ({appEnv}). Anyone who can reach this app can sign in as any role. Testing only: switch it off
        before go-live.
      </span>
    </div>
  );
};
