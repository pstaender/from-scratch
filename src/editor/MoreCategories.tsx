import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CATEGORIES, EXTRAS, type CategoryId } from '../blocks/palette';
import { isRtl, tb } from '../i18n';
import { update, useApp } from '../store/store';
import { Icon } from '../ui/Icon';

/** The + below the categories, which shows and hides the additional ones. */
export function MoreCategories({ onShow }: { onShow: (id: CategoryId) => void }) {
  const { t } = useTranslation();
  const extensions = useApp((s) => s.project.extensions);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLUListElement>(null);
  const [at, setAt] = useState<{ side: number; bottom: number } | null>(null);
  useEffect(() => {
    if (!at) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      const inside = [button, menu].some((r) => r.current?.contains(e.target as Node));
      if (e.type === 'pointerdown' && inside) return;
      setAt(null);
    };
    // Blockly keeps some of these to itself, so listen before it does.
    for (const type of ['pointerdown', 'keydown', 'resize']) addEventListener(type, close, true);
    return () => {
      for (const type of ['pointerdown', 'keydown', 'resize']) removeEventListener(type, close, true);
    };
  }, [at]);
  const open = () => {
    const r = button.current!.getBoundingClientRect();
    setAt({ side: (isRtl() ? innerWidth - r.left : r.right) + 6, bottom: innerHeight - r.bottom });
  };
  const toggle = (id: CategoryId) => {
    const on = !extensions.includes(id);
    update({ extensions: on ? [...extensions, id] : extensions.filter((x) => x !== id) });
    if (on) onShow(id);
  };
  return (
    <>
      <button
        ref={button}
        type="button"
        className="more-button"
        title={t('More categories')}
        aria-label={t('More categories')}
        aria-haspopup="menu"
        aria-expanded={!!at}
        onClick={() => (at ? setAt(null) : open())}
      >
        <Icon name="plus" size={22} />
      </button>
      {at && (
        <ul
          ref={menu}
          role="menu"
          className="more-menu"
          aria-label={t('More categories')}
          style={{ insetInlineStart: at.side, bottom: at.bottom }}
        >
          {EXTRAS.map(({ id, hint }) => (
            <li key={id} role="none">
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={extensions.includes(id)}
                onClick={() => toggle(id)}
              >
                <span className="dot" style={{ background: CATEGORIES[id].primary }} />
                <span>
                  <strong>{tb(CATEGORIES[id].name)}</strong>
                  <small>{t(hint)}</small>
                </span>
                <span className="switch" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
