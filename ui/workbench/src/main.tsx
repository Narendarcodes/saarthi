import {StrictMode, useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Theme} from '@astryxdesign/core/theme';
import {neutralTheme} from '@astryxdesign/theme-neutral/built';
import {App, type ColorMode} from './App';
import './styles.css';
import './tokens.css'; // Spec 07: one colour system, loaded after the Astryx theme
import {AuthGate, AuthProvider} from './auth/auth';
import {SettingsProvider, THEME_DEFAULTS, useSettingsScope} from './settings/store';

/** t12: Appearance and Font size come from the settings document (theme namespace). */
function ThemeSync({onMode}: {onMode: (m: ColorMode) => void}) {
  const t = useSettingsScope('theme', THEME_DEFAULTS);
  useEffect(() => { if (t.loaded) onMode(t.value.appearance); }, [t.loaded, t.value.appearance, onMode]);
  useEffect(() => { document.documentElement.style.setProperty('--hy-conv-scale', String(t.value.fontSize / 14)); }, [t.value.fontSize]);
  return null;
}

const KEY = 'hyperion.workbench.colorMode';

function Root() {
  const [mode, setMode] = useState<ColorMode>(() => {
    const saved = localStorage.getItem(KEY);
    return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system';
  });
  useEffect(() => localStorage.setItem(KEY, mode), [mode]);
  return (
    <Theme theme={neutralTheme} mode={mode}>
      <AuthProvider><AuthGate><SettingsProvider><ThemeSync onMode={setMode} /><App mode={mode} onModeChange={setMode} /></SettingsProvider></AuthGate></AuthProvider>
    </Theme>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
