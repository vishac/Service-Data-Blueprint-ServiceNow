import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ThemeProvider } from './components/ui/ThemeContext.tsx';
import './index.css';
import { installAutosaveLifecycle } from './services/autosave';
import { installViewportFit } from './services/viewportFit';

// Dynamically measure viewport dimensions & browser zoom for all views on mount and resize.
installViewportFit();

// Save pending form edits when the tab is hidden or closed and retry when the network returns.
installAutosaveLifecycle();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </StrictMode>,
);
