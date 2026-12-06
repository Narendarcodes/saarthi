import {StrictMode, useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Theme} from '@astryxdesign/core/theme';
import {neutralTheme} from '@astryxdesign/theme-neutral/built';
import {App, type ColorMode} from './App';
import './styles.css';

const KEY = 'hyperion.workbench.colorMode';

function Root() {
  const [mode, setMode] = useState<ColorMode>(() => {
    const saved = localStorage.getItem(KEY);
    return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system';
  });
  useEffect(() => localStorage.setItem(KEY, mode), [mode]);
  return (
    <Theme theme={neutralTheme} mode={mode}>
      <App mode={mode} onModeChange={setMode} />
    </Theme>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
