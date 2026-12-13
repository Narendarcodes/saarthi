import {useEffect, useId, useRef, useState} from 'react';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {canAdmin, useAuth} from '../auth/auth';
import {ASK_DEFAULTS, THEME_DEFAULTS, useSettingsScope} from './store';
import {listGeneralItems, probeSections, registerGeneralItem, registerSection, visibleSections} from './registry';
import {ModelsSection} from './ModelsSection';
import {AccountSection} from './AccountSection';
import {AccountsSection} from './AccountsSection';
import {accountAvailable} from './accounts';
import './settings.css';
import './models.css';

/**
 * t12 Settings shell, after Hyperion ui-settings-general SettingsRoot: a modal panel with the section nav rail
 * and one section at a time. Close paths: the close button, a click outside, Escape. Focus enters on Close and
 * returns to the opener. Every row below is an editable preference saved to the settings document.
 */
export function SettingsRoot({onClose, initial}: {onClose: () => void; initial?: string}) {
  const auth = useAuth();
  const [available, setAvailable] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => { let live = true; void probeSections().then(s => { if (live) setAvailable(s); }); return () => { live = false; }; }, [auth.enabled, auth.user?.username]);
  const rows = visibleSections(canAdmin(auth), available);
  const [activeId, setActiveId] = useState(initial);
  useEffect(() => { if (initial) setActiveId(initial); }, [initial]);
  const active = rows.find(r => r.id === activeId) ?? rows[0];
  const titleId = useId();
  const close = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); opener?.focus?.(); };
  }, [onClose]);
  return (
    <div className="hy-set" role="presentation">
      <div className="hy-set__mask" aria-hidden="true" onClick={onClose} />
      <div className="hy-set__panel" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <nav className="hy-set__nav" aria-label="Settings sections">
          <div className="hy-set__title" id={titleId}>Settings</div>
          <div className="hy-set__navlist">
            {rows.map(r => (
              <button key={r.id} type="button" className="hy-set__navcell" aria-current={r.id === active?.id ? 'true' : undefined} onClick={() => setActiveId(r.id)}>
                {r.label}
              </button>
            ))}
          </div>
        </nav>
        <div className="hy-set__content">
          <div className="hy-set__head">
            <button ref={close} type="button" className="hy-set__close" onClick={onClose} aria-label="Close settings">✕</button>
          </div>
          <div className="hy-set__options">{active?.render()}</div>
        </div>
      </div>
    </div>
  );
}

function GeneralSection() {
  return <div className="hy-set__section" aria-label="General">{listGeneralItems().map(g => <div key={g.id} className="hy-set__row">{g.render()}</div>)}</div>;
}

function SaveError({error}: {error: string | null}) {
  return error ? <p role="alert" className="hy-set__err">{error}</p> : null;
}

function AppearanceRow() {
  const s = useSettingsScope('theme', THEME_DEFAULTS);
  return (
    <>
      <div className="hy-set__label"><span>Appearance</span></div>
      <SegmentedControl label="Appearance" size="sm" value={s.value.appearance} isDisabled={!s.loaded}
        onChange={v => void s.set('appearance', v)}>
        <SegmentedControlItem value="light" label="Light" />
        <SegmentedControlItem value="dark" label="Dark" />
        <SegmentedControlItem value="system" label="System" />
      </SegmentedControl>
      <SaveError error={s.error} />
    </>
  );
}

function FontSizeRow() {
  const s = useSettingsScope('theme', THEME_DEFAULTS);
  const n = s.value.fontSize;
  const step = (d: number) => void s.set('fontSize', Math.min(20, Math.max(12, n + d)));
  return (
    <>
      <div className="hy-set__label"><span>Font size</span><small>Only affects the assistant's conversation text</small></div>
      <div className="hy-set__stepper">
        <button type="button" aria-label="Decrease font size" disabled={!s.loaded || n <= 12} onClick={() => step(-1)}>−</button>
        <output aria-live="polite">{n} px</output>
        <button type="button" aria-label="Increase font size" disabled={!s.loaded || n >= 20} onClick={() => step(1)}>+</button>
      </div>
    </>
  );
}

function AnswerViewRow() {
  const s = useSettingsScope('ask', ASK_DEFAULTS);
  return (
    <>
      <div className="hy-set__label"><span>Answer view</span><small>Compact keeps the worked steps folded under each answer</small></div>
      <SegmentedControl label="Answer view" size="sm" value={s.value.transcriptView} isDisabled={!s.loaded}
        onChange={v => void s.set('transcriptView', v)}>
        <SegmentedControlItem value="normal" label="Normal" />
        <SegmentedControlItem value="compact" label="Compact" />
      </SegmentedControl>
    </>
  );
}

// Registrations (Hyperion order: general 0; appearance 10, font-size 11, transcript-view 12).
registerSection({id: 'general', order: 0, label: 'General', render: () => <GeneralSection />});
registerSection({id: 'account', order: 1, label: 'My account', available: () => accountAvailable(), render: () => <AccountSection />});
registerSection({id: 'accounts', order: 5, label: 'Accounts', adminOnly: true, render: () => <AccountsSection />});
registerSection({id: 'models', order: 10, label: 'Models', adminOnly: true, render: () => <ModelsSection />});
registerGeneralItem({id: 'appearance', order: 10, render: () => <AppearanceRow />});
registerGeneralItem({id: 'font-size', order: 11, render: () => <FontSizeRow />});
registerGeneralItem({id: 'transcript-view', order: 12, render: () => <AnswerViewRow />});
