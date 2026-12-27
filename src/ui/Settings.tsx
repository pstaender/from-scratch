import { useTranslation } from 'react-i18next';
import { useRef, useState, type KeyboardEvent } from 'react';
import { LOCALES, type Locale, type Text } from '../i18n';
import {
  ACTIONS,
  DEFAULT_SHORTCUTS,
  MAX_KEEP,
  THEMES,
  changeSettings,
  useSettings,
  type Action,
  type ThemeChoice,
} from '../store/settings';
import { limitProjects } from '../store/store';
import { browserKeeps, comboOf, isUsable, showCombo } from './keys';
import { Modal } from './Modal';

export const ACTION_NAMES: Record<Action, Text> = {
  run: 'Start / stop the project',
  save: 'Save',
  download: 'Download project',
  fullscreen: 'Full screen on / off',
  newProject: 'New project',
};
const THEME_NAMES: Record<ThemeChoice, Text> = { light: 'Light', dark: 'Dark', auto: 'Auto' };

export function SettingsDialog() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<'general' | 'keys'>('general');
  const tabs = [
    ['general', 'General'],
    ['keys', 'Shortcuts'],
  ] as const;
  return (
    <Modal title={t('Settings')} wide>
      <div className="settings">
        <div className="segmented" role="tablist">
          {tabs.map(([id, name]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
              {t(name)}
            </button>
          ))}
        </div>
        <div role="tabpanel">{tab === 'general' ? <General /> : <Keys />}</div>
      </div>
    </Modal>
  );
}

function General() {
  const { t } = useTranslation();
  const s = useSettings();
  return (
    <div className="settings-list">
      <label className="setting">
        {t('Language')}
        <select value={s.language} onChange={(e) => changeSettings({ language: e.target.value as Locale | 'auto' })}>
          <option value="auto">{t('Auto')}</option>
          {Object.entries(LOCALES).map(([id, name]) => (
            <option key={id} value={id} lang={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label className="setting">
        {t('Theme')}
        <select value={s.theme} onChange={(e) => changeSettings({ theme: e.target.value as ThemeChoice })}>
          {THEMES.map((id) => (
            <option key={id} value={id}>
              {t(THEME_NAMES[id])}
            </option>
          ))}
        </select>
      </label>
      <Check
        label={t('Smooth enlarged images')}
        hint={t('Pictures larger than they are look softer. Otherwise their pixels stay sharp.')}
        checked={s.smooth}
        onChange={(smooth) => changeSettings({ smooth })}
      />
      <Check
        label={t('Disable autosave')}
        hint={t('Changes are kept only when you save them yourself.')}
        checked={!s.autosave}
        onChange={(off) => changeSettings({ autosave: !off })}
      />
      <Check
        label={t('Remember last opened project')}
        hint={t('Opens it again the next time you start.')}
        checked={s.remember}
        onChange={(remember) => changeSettings({ remember })}
      />
      <Limit />
    </div>
  );
}

/** Applies once the field is left: while typing "15" it would be 1 for a moment, which deletes projects. */
function Limit() {
  const { t } = useTranslation();
  const keep = useSettings((s) => s.keep);
  const [text, setText] = useState<string | null>(null);
  const apply = async () => {
    const n = text?.trim() ? Math.round(Number(text)) : NaN;
    if (n >= 0 && n !== keep) await limitProjects(Math.min(MAX_KEEP, n));
    setText(null);
  };
  return (
    <div>
      <label className="setting">
        {t('Number of stored projects')}
        <input
          type="number"
          min={0}
          max={MAX_KEEP}
          value={text ?? keep}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => void apply()}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </label>
      <p className="hint">
        {t('When there are more, those edited longest ago are deleted. With 0, no project is stored in this browser.')}
      </p>
    </div>
  );
}

const Check = ({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) => (
  <div>
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
    <p className="hint">{hint}</p>
  </div>
);

function Keys() {
  const { t } = useTranslation();
  const { shortcuts } = useSettings();
  const [recording, setRecording] = useState<Action | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const recorded = useRef(false);
  const store = (a: Action, combo: string) => {
    setRecording(null);
    setProblem(null);
    changeSettings({ shortcuts: { ...shortcuts, [a]: combo } });
  };
  const record = (a: Action, e: KeyboardEvent) => {
    if (recording !== a || e.key === 'Tab') return;
    e.preventDefault();
    e.stopPropagation();
    // Enter still held down from pressing the button is not the new shortcut.
    if (e.repeat) return;
    recorded.current = true;
    if (e.key === 'Escape') return setRecording(null);
    if (e.key === 'Backspace' || e.key === 'Delete') return store(a, '');
    const combo = comboOf(e.nativeEvent);
    if (!combo) return;
    const other = ACTIONS.find((x) => x !== a && shortcuts[x] === combo);
    if (other)
      return setProblem(
        t('{{keys}} is already used for "{{name}}".', { keys: showCombo(combo), name: t(ACTION_NAMES[other]) }),
      );
    if (!isUsable(combo)) return setProblem(t('{{keys}} cannot be used as a shortcut.', { keys: showCombo(combo) }));
    store(a, combo);
  };
  // An installed app window has no tabs, so nothing gets in the way there.
  const kept = matchMedia('(display-mode: browser)').matches
    ? ACTIONS.map((a) => shortcuts[a]).filter(browserKeeps)
    : [];
  return (
    <div className="settings-list">
      <p className="hint">{t('Click a shortcut and press the new keys. Escape cancels, Backspace removes it.')}</p>
      <ul className="keys">
        {ACTIONS.map((a) => (
          <li key={a} className="setting">
            {t(ACTION_NAMES[a])}
            <button
              className={recording === a ? 'key recording' : 'key'}
              aria-label={t('Change shortcut for "{{name}}"', { name: t(ACTION_NAMES[a]) })}
              onClick={() => {
                setProblem(null);
                setRecording(a);
              }}
              onKeyDown={(e) => record(a, e)}
              // Letting go of a Space just recorded must not press this button again.
              onKeyUp={(e) => {
                if (e.key === ' ' && recorded.current) e.preventDefault();
                recorded.current = false;
              }}
              onBlur={() => {
                setRecording(null);
                setProblem(null);
              }}
            >
              {recording === a ? (
                t('Press keys…')
              ) : (
                <kbd dir="ltr">{shortcuts[a] ? showCombo(shortcuts[a]) : t('None')}</kbd>
              )}
            </button>
          </li>
        ))}
      </ul>
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
      {kept.map((c) => (
        <p key={c} className="hint">
          {t(
            'Most browsers keep {{keys}} for themselves, so it may not work in a browser tab. Pick other keys if it does not.',
            { keys: showCombo(c) },
          )}
        </p>
      ))}
      <div className="actions">
        <button
          className="secondary"
          onClick={() => {
            setProblem(null);
            changeSettings({ shortcuts: DEFAULT_SHORTCUTS });
          }}
        >
          {t('Load default shortcuts')}
        </button>
      </div>
    </div>
  );
}
