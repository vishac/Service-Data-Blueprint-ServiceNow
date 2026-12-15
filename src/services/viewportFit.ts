import { useEffect, useState } from 'react';

export type ViewportDensity = 'compact' | 'comfortable' | 'spacious';
export type ViewportBreakpoint = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';

export interface ViewportProfile {
  width: number;
  height: number;
  density: ViewportDensity;
  breakpoint: ViewportBreakpoint;
  isShortViewport: boolean;
  isCompactWidth: boolean;
}

function readViewportDimensions(): { width: number; height: number } {
  if (typeof window === 'undefined') {
    return { width: 1440, height: 900 };
  }
  const vv = window.visualViewport;
  const width = Math.round(vv?.width ?? window.innerWidth);
  const height = Math.round(vv?.height ?? window.innerHeight);
  return {
    width: Math.max(240, width),
    height: Math.max(240, height),
  };
}

export function computeViewportProfile(width: number, height: number): ViewportProfile {
  const breakpoint: ViewportBreakpoint =
    width < 640
      ? 'xs'
      : width < 768
        ? 'sm'
        : width < 1024
          ? 'md'
          : width < 1280
            ? 'lg'
            : width < 1600
              ? 'xl'
              : '2xl';

  // Typical 1920x1080 laptop at 125%-150% OS scaling or inside an iframe yields 620-840px CSS height.
  const density: ViewportDensity =
    height <= 780 || width < 768 ? 'compact' : height <= 960 ? 'comfortable' : 'spacious';

  return {
    width,
    height,
    density,
    breakpoint,
    isShortViewport: height <= 780,
    isCompactWidth: width < 1280,
  };
}

function applyViewportVars(profile: ViewportProfile): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.vpDensity = profile.density;
  root.dataset.vpSize = profile.breakpoint;

  root.style.setProperty('--vp-w', `${profile.width}px`);
  root.style.setProperty('--vp-h', `${profile.height}px`);

  // Fluid spacing and table/panel bounds adapted to live resolution & zoom
  const pagePx =
    profile.width < 640
      ? '0.75rem'
      : profile.width < 1024
        ? '1rem'
        : profile.width < 1600
          ? 'clamp(1rem, 1.6vw, 1.5rem)'
          : 'clamp(1.25rem, 1.8vw, 2rem)';

  const pagePy =
    profile.density === 'compact'
      ? 'clamp(0.625rem, 1.2dvh, 1rem)'
      : profile.density === 'comfortable'
        ? 'clamp(0.875rem, 1.6dvh, 1.375rem)'
        : 'clamp(1rem, 1.8dvh, 1.75rem)';

  const sectionGap =
    profile.density === 'compact' ? '1rem' : profile.density === 'comfortable' ? '1.25rem' : '1.5rem';

  const tableMaxH = `${Math.max(220, Math.min(760, Math.round(profile.height * 0.54)))}px`;
  const panelMaxH = `${Math.max(200, Math.min(540, Math.round(profile.height * 0.44)))}px`;

  root.style.setProperty('--page-px', pagePx);
  root.style.setProperty('--page-py', pagePy);
  root.style.setProperty('--section-gap', sectionGap);
  root.style.setProperty('--table-max-h', tableMaxH);
  root.style.setProperty('--panel-max-h', panelMaxH);
}

let installed = false;
const listeners = new Set<(profile: ViewportProfile) => void>();
let currentProfile: ViewportProfile = computeViewportProfile(1440, 900);

function refreshProfile() {
  const { width, height } = readViewportDimensions();
  const next = computeViewportProfile(width, height);
  if (
    next.width === currentProfile.width &&
    next.height === currentProfile.height &&
    next.density === currentProfile.density &&
    next.breakpoint === currentProfile.breakpoint
  ) {
    return;
  }
  currentProfile = next;
  applyViewportVars(next);
  for (const listener of listeners) {
    listener(next);
  }
}

export function installViewportFit(): void {
  if (typeof window === 'undefined') return;
  const { width, height } = readViewportDimensions();
  currentProfile = computeViewportProfile(width, height);
  applyViewportVars(currentProfile);

  if (installed) return;
  installed = true;

  let rafId = 0;
  const schedule = () => {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      refreshProfile();
    });
  };

  window.addEventListener('resize', schedule, { passive: true });
  window.addEventListener('orientationchange', schedule, { passive: true });
  window.visualViewport?.addEventListener('resize', schedule, { passive: true });
}

export function useViewportFit(): ViewportProfile {
  const [profile, setProfile] = useState<ViewportProfile>(() => {
    if (typeof window !== 'undefined') {
      const { width, height } = readViewportDimensions();
      return computeViewportProfile(width, height);
    }
    return currentProfile;
  });

  useEffect(() => {
    installViewportFit();
    setProfile(currentProfile);
    const handler = (next: ViewportProfile) => setProfile(next);
    listeners.add(handler);
    return () => {
      listeners.delete(handler);
    };
  }, []);

  return profile;
}
