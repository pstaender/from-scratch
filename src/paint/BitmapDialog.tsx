import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { closeDialog, type Dialog } from '../ui/dialogs';
import { Actions, Modal } from '../ui/Modal';
import { withPixels } from './pixel-art';

/** All of them divide the stage evenly. */
const SIZES = [1, 2, 3, 4, 6, 8, 12, 16];

/** Asks how large the pixels of a new bitmap are. The finest ones are the default and look like the drawing. */
export function BitmapDialog({ d }: { d: Dialog & { kind: 'bitmap' } }) {
  const { t } = useTranslation();
  const { picture, done } = d;
  const [size, setSize] = useState(1);
  const [made, setMade] = useState({ size: 1, picture });
  useEffect(() => {
    let live = true;
    void withPixels(picture, size).then((p) => live && setMade({ size, picture: p }));
    return () => {
      live = false;
    };
  }, [size]);
  const shown = made.picture;
  const count = (units: number) => Math.round((units * 2) / made.size);
  const longest = Math.max(picture.width, picture.height) * 2;
  return (
    <Modal title={t('Convert to Bitmap')}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          // The preview may still be on its way.
          closeDialog();
          void withPixels(picture, size).then(done);
        }}
      >
        <img className="bitmap-preview" src={shown.data} alt={t('Preview')} />
        <p className="hint bitmap-count" dir="ltr">
          {count(shown.width)} × {count(shown.height)}
        </p>
        <h3 className="group-title">{t('Pixel size')}</h3>
        <div className="pixel-sizes" role="group" aria-label={t('Pixel size')}>
          {SIZES.filter((n) => n === 1 || longest / n >= 8).map((n) => (
            <button key={n} type="button" className="secondary" aria-pressed={size === n} onClick={() => setSize(n)}>
              {n}
            </button>
          ))}
        </div>
        <p className="hint">{t('1 is the finest. With larger pixels it becomes pixel art.')}</p>
        <Actions ok={t('OK')} />
      </form>
    </Modal>
  );
}
