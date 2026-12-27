import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { closeDialog, type Dialog } from '../ui/dialogs';
import { imageSize } from '../ui/files';
import { Actions, Modal } from '../ui/Modal';
import { MAX_SIDE, withDensity, withPixels } from './pixel-art';
import { BITMAP_SCALE, type Picture } from './shared';

/** All of them divide the stage evenly. */
const SIZES = [1, 2, 3, 4, 6, 8, 12, 16];

/** Asks how large the pixels of a new bitmap are. The finest ones are the default and look like the drawing. */
export function BitmapDialog({ d }: { d: Dialog & { kind: 'bitmap' } }) {
  const { t } = useTranslation();
  const { drawing, picture, more, done } = d;
  const [all, setAll] = useState(false);
  /** Either the size of the pixels or their number across. */
  const [choice, setChoice] = useState<{ size: number } | { width: number }>({ size: 1 });
  const [made, setMade] = useState<{ picture: Picture; w: number; h: number }>({
    picture,
    w: Math.round(picture.width * BITMAP_SCALE),
    h: Math.round(picture.height * BITMAP_SCALE),
  });
  const most = Math.floor(MAX_SIDE * Math.min(1, picture.width / picture.height));
  // The same resolution for all, so that costumes of an animation go together.
  const make = (from: Picture, usual: Picture) =>
    'size' in choice ? withPixels(usual, choice.size) : withDensity(from, usual, choice.width / picture.width);
  const usable = 'size' in choice || (Number.isInteger(choice.width) && choice.width >= 1 && choice.width <= most);
  useEffect(() => {
    if (!usable) return;
    let live = true;
    // Large pictures take a moment, so wait until the number is complete.
    const timer = setTimeout(
      () =>
        void make(drawing, picture).then(async (p) => {
          const [w, h] = await imageSize(p);
          if (live) setMade({ picture: p, w, h });
        }),
      'size' in choice ? 0 : 250,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [choice]);
  const longest = Math.max(picture.width, picture.height) * BITMAP_SCALE;
  const shown = made.picture;
  return (
    <Modal title={t('Convert to Bitmap')}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          closeDialog();
          done(make, all);
        }}
      >
        <img
          className={shown.pixel ? 'bitmap-preview pixelated' : 'bitmap-preview'}
          src={shown.data}
          alt={t('Preview')}
        />
        <p className="hint bitmap-count" dir="ltr">
          {made.w} × {made.h}
        </p>
        <h3 className="group-title">{t('Pixel size')}</h3>
        <div className="pixel-sizes" role="group" aria-label={t('Pixel size')}>
          {SIZES.filter((n) => n === 1 || longest / n >= 8).map((n) => (
            <button
              key={n}
              type="button"
              className="secondary"
              aria-pressed={'size' in choice && choice.size === n}
              onClick={() => setChoice({ size: n })}
            >
              {n}
            </button>
          ))}
        </div>
        <p className="hint">{t('1 is the finest. With larger pixels it becomes pixel art.')}</p>
        <label className="bitmap-width">
          {t('Or pixels across, up to {{n}}', { n: most })}
          <input
            type="number"
            min={1}
            max={most}
            step={1}
            required={'width' in choice}
            placeholder={String(made.w)}
            value={'width' in choice ? choice.width || '' : ''}
            onChange={(e) => setChoice({ width: Number(e.target.value) })}
          />
        </label>
        {more && (
          <label className="check">
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
            {t('Convert all images')}
          </label>
        )}
        <Actions ok={t('OK')} />
      </form>
    </Modal>
  );
}
