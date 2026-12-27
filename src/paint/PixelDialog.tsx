import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Dialog } from '../ui/dialogs';
import { closeDialog } from '../ui/dialogs';
import { Actions, Modal } from '../ui/Modal';
import { MAX_CELLS } from './pixels';

/** Asks how many pixels a picture has. */
export function PixelDialog({ d }: { d: Dialog & { kind: 'pixels' } }) {
  const { t } = useTranslation();
  const [size, setSize] = useState(d.value);
  const [scale, setScale] = useState(false);
  const field = (label: string, i: 0 | 1) => (
    <label>
      {label}
      <input
        type="number"
        min={1}
        max={MAX_CELLS}
        required
        value={size[i] || ''}
        onChange={(e) => setSize(i ? [size[0], Number(e.target.value)] : [Number(e.target.value), size[1]])}
      />
    </label>
  );
  return (
    <Modal title={d.title}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          closeDialog();
          d.done([Math.round(size[0]), Math.round(size[1])], scale);
        }}
      >
        {d.hint && <p className="hint">{d.hint}</p>}
        <div className="pixel-sizes" role="group" aria-label={t('Size')}>
          {d.sizes.map(([w, h]) => (
            <button
              key={`${w}x${h}`}
              type="button"
              className="secondary"
              aria-pressed={size[0] === w && size[1] === h}
              onClick={() => setSize([w, h])}
            >
              {w} × {h}
            </button>
          ))}
        </div>
        <div className="pixel-size">
          {field(t('Pixels across'), 0)}
          {field(t('Pixels down'), 1)}
        </div>
        {d.canScale && (
          <label className="check">
            <input type="checkbox" checked={scale} onChange={(e) => setScale(e.target.checked)} />
            {t('Scale the picture, too')}
          </label>
        )}
        <Actions ok={t('OK')} />
      </form>
    </Modal>
  );
}
