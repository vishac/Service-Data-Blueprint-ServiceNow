import React, { createContext, useContext, useEffect, useState } from 'react';

export type ThemePreference = 'bright' | 'dark';
export type ResolvedTheme = 'bright' | 'dark';

interface ThemeContextValue {
  preference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  setPreference: (pref: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  preference: 'bright',
  resolvedTheme: 'bright',
  setPreference: () => {},
});

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [preference, setPreferenceState] = useState<ThemePreference>(() => {
    try {
      const saved = localStorage.getItem('app-theme');
      if (saved === 'dark') return 'dark';
    } catch {
      // ignore storage errors
    }
    return 'bright';
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', preference);
    if (preference === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    try {
      localStorage.setItem('app-theme', preference);
    } catch {
      // ignore storage errors
    }
  }, [preference]);

  return (
    <ThemeContext.Provider
      value={{
        preference,
        resolvedTheme: preference,
        setPreference: setPreferenceState,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
};

export function useTheme() {
  return useContext(ThemeContext);
}
