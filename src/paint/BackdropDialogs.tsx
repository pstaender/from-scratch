import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GRADIENTS, colorBackdrop, spriteCostume, type Gradient } from '../assets/library';
import type { Text } from '../i18n';
import { STAGE_H, STAGE_W } from '../model/types';
import { addCostume, setTab, updateCostume, useApp } from '../store/store';
import { closeDialog } from '../ui/dialogs';
import { resizeSvg } from '../ui/files';
import { Actions, Modal } from '../ui/Modal';
import { costumeUrl } from '../vm/images';
import { MAX_SIZE, centered, fitSize, moveTo, placeOf, resize, sizeOf, sizesOf } from './placing';

const DIRECTIONS: Record<Gradient, Text> = {
  down: 'Top to bottom',
  right: 'Left to right',
  diagonal: 'Diagonal',
  center: 'From the center',
};

export function ColorBackdropDialog() {
  const { t } = useTranslation();
  const stage = useApp((s) => s.project.targets[0]!);
  const [two, setTwo] = useState(false);
  const [first, setFirst] = useState('#2f8fe0');
  const [second, setSecond] = useState('#d6f0ff');
  const [direction, setDirection] = useState<Gradient>('down');
  const made = spriteCostume(colorBackdrop(first, two ? { to: second, direction } : undefined));
  return (
    <Modal title={t('Color or gradient')}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          addCostume(stage.id, made);
          setTab('costumes');
          closeDialog();
        }}
      >
        <img className="backdrop-preview" src={costumeUrl(made)} alt="" />
        <fieldset className="choice">
          <label>
            <input type="radio" name="fill" checked={!two} onChange={() => setTwo(false)} />
            {t('Plain color')}
          </label>
          <label>
            <input type="radio" name="fill" checked={two} onChange={() => setTwo(true)} />
            {t('Gradient')}
          </label>
        </fieldset>
        <div className="row backdrop-colors">
          <label>
            {t('Color')}
            <input type="color" value={first} onChange={(e) => setFirst(e.target.value)} />
          </label>
          {two && (
            <>
              <label>
                {t('Second color')}
                <input type="color" value={second} onChange={(e) => setSecond(e.target.value)} />
              </label>
              <label>
                {t('Direction')}
                <select value={direction} onChange={(e) => setDirection(e.target.value as Gradient)}>
                  {GRADIENTS.map((g) => (
                    <option key={g} value={g}>
                      {t(DIRECTIONS[g])}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
        </div>
        <Actions ok={t('Add')} />
      </form>
    </Modal>
  );
}

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** Moves and scales a backdrop behind the stage. The picture itself keeps every pixel. */
export function AdjustDialog({ id }: { id: string }) {
  const { t } = useTranslation();
  const stage = useApp((s) => s.project.targets[0]!);
  const costume = stage.costumes.find((c) => c.id === id);
  const [place, setPlace] = useState(() => placeOf(costume ?? { width: 1, height: 1, cx: 0, cy: 0 }));
  const [grab, setGrab] = useState<{ x: number; y: number } | null>(null);
  if (!costume) return null;
  const size = sizeOf(place);
  const least = Math.min(fitSize(place), size);
  const save = () => {
    const sizes = sizesOf(place);
    const scaled = Math.abs(place.width - costume.width) > 0.001;
    updateCostume(stage.id, id, {
      ...sizes,
      ...(costume.format === 'svg' && scaled ? { data: resizeSvg(costume, place.width, place.height) } : {}),
    });
    closeDialog();
  };
  return (
    <Modal title={t('Size and position')} wide>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div
          className="adjust"
          dir="ltr"
          role="group"
          tabIndex={0}
          aria-label={t('Backdrop')}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setGrab({ x: e.clientX - place.left, y: e.clientY - place.top });
          }}
          onPointerMove={(e) => grab && setPlace(moveTo(place, e.clientX - grab.x, e.clientY - grab.y))}
          onPointerUp={() => setGrab(null)}
          onPointerCancel={() => setGrab(null)}
          onKeyDown={(e) => {
            const by = ARROWS[e.key];
            if (!by) return;
            e.preventDefault();
            const step = e.shiftKey ? 10 : 1;
            setPlace(moveTo(place, place.left + by[0] * step, place.top + by[1] * step));
          }}
          style={{ width: STAGE_W, height: STAGE_H }}
        >
          <img
            src={costumeUrl(costume)}
            alt=""
            draggable={false}
            style={{ left: place.left, top: place.top, width: place.width, height: place.height }}
          />
        </div>
        <p className="hint">{t('Drag the picture or use the arrow keys to move it.')}</p>
        <label className="adjust-size">
          {t('Size')}
          <input
            type="range"
            min={Math.floor(least * 100)}
            max={Math.ceil(Math.max(MAX_SIZE, size) * 100)}
            value={Math.round(size * 100)}
            onChange={(e) => setPlace(resize(place, Number(e.target.value) / 100))}
          />
          <output>{Math.round(size * 100)} %</output>
        </label>
        <div className="row">
          <button type="button" className="secondary" onClick={() => setPlace(resize(place, 1))}>
            {t('Fill the stage')}
          </button>
          <button type="button" className="secondary" onClick={() => setPlace(centered(resize(place, fitSize(place))))}>
            {t('Show the whole picture')}
          </button>
          <button type="button" className="secondary" onClick={() => setPlace(centered(place))}>
            {t('Center')}
          </button>
        </div>
        <Actions ok={t('OK')} />
      </form>
    </Modal>
  );
}
