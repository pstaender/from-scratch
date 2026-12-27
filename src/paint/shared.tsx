import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Text } from '../i18n';
import type { Costume } from '../model/types';
import { Icon, IconButton, type IconName } from '../ui/Icon';

export type Picture = Pick<Costume, 'format' | 'data' | 'width' | 'height' | 'cx' | 'cy' | 'pixel'>;
export const samePicture = (a: Picture | null, b: Picture): boolean =>
  !!a && a.data === b.data && a.width === b.width && a.height === b.height && a.cx === b.cx && a.cy === b.cy;
export interface EditorProps {
  costume: Costume;
  onChange: (p: Picture) => void;
}
/** Bitmaps keep two pixels per stage unit. */
export const BITMAP_SCALE = 2;
export const NONE = 'none';

export interface PaintStyle {
  fill: string;
  stroke: string;
  width: number;
  brush: number;
}
/** Remembered while moving between costumes. */
let last: PaintStyle = { fill: '#e4572e', stroke: '#1d3b3a', width: 3, brush: 12 };
export function usePaintStyle(): [PaintStyle, (p: Partial<PaintStyle>) => void] {
  const [style, setStyle] = useState(last);
  return [style, (p) => setStyle((s) => (last = { ...s, ...p }))];
}

const SWATCHES = [
  '#1d3b3a',
  '#ffffff',
  '#8a9490',
  '#7a4b1e',
  '#e4572e',
  '#f2a541',
  '#f7d774',
  '#6fae5a',
  '#2f8f83',
  '#6cc3dc',
  '#3a6fc8',
  '#8b62e6',
  '#ec7fa4',
  '#f3c9a5',
];

export function ColorPick({
  label,
  value,
  onChange,
  allowNone = true,
}: {
  label: string;
  value: string;
  onChange: (c: string) => void;
  allowNone?: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <div className="color-pick" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}
        <span
          className={value === NONE ? 'chip none' : 'chip'}
          style={value === NONE ? undefined : { background: value }}
        />
      </button>
      {open && (
        <div className="swatches" tabIndex={-1}>
          {allowNone && (
            <button type="button" className="chip none" aria-label={t('No color')} onClick={() => onChange(NONE)} />
          )}
          {SWATCHES.map((c) => (
            <button
              type="button"
              key={c}
              className="chip"
              style={{ background: c }}
              aria-label={c}
              onClick={() => onChange(c)}
            />
          ))}
          <label>
            {t('Any color')}
            <input type="color" value={value === NONE ? '#000000' : value} onChange={(e) => onChange(e.target.value)} />
          </label>
        </div>
      )}
    </div>
  );
}
export const SizeField = ({
  label,
  value,
  max,
  onChange,
}: {
  label: string;
  value: number;
  max: number;
  onChange: (n: number) => void;
}) => (
  <label className="size-field">
    {label}
    <input
      type="number"
      min={0}
      max={max}
      value={value}
      onChange={(e) => onChange(Math.max(0, Math.min(max, Number(e.target.value) || 0)))}
    />
  </label>
);

export function ToolColumn<T extends string>({
  tools,
  tool,
  onPick,
}: {
  /** The last one is the key that picks the tool, if there is one. */
  tools: [T, IconName, Text, string?][];
  tool: T;
  onPick: (t: T) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="tools" role="group" aria-label={t('Tools')}>
      {tools.map(([id, icon, label, key]) => (
        <button
          type="button"
          key={id}
          aria-pressed={tool === id}
          title={key ? `${t(label)} (${key})` : t(label)}
          aria-label={t(label)}
          onClick={() => onPick(id)}
        >
          <Icon name={icon} size={22} />
        </button>
      ))}
    </div>
  );
}

/** Undo history of whole snapshots. */
export class History<T> {
  private items: T[] = [];
  private at = -1;
  constructor(private readonly max: number) {}
  reset(first: T): void {
    this.items = [first];
    this.at = 0;
  }
  push(x: T): void {
    this.items = [...this.items.slice(0, this.at + 1), x].slice(-this.max);
    this.at = this.items.length - 1;
  }
  go(by: number): T | undefined {
    const x = this.items[this.at + by];
    if (x !== undefined) this.at += by;
    return x;
  }
}

export interface Shortcuts {
  undo: () => void;
  redo: () => void;
  copy?: () => void;
  paste?: () => void;
  remove?: () => void;
}
export function useShortcuts(actions: Shortcuts): void {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea, select, dialog')) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      const run =
        mod && k === 'z'
          ? e.shiftKey
            ? actions.redo
            : actions.undo
          : mod && k === 'y'
            ? actions.redo
            : mod && k === 'c'
              ? actions.copy
              : mod && k === 'v'
                ? actions.paste
                : k === 'delete' || k === 'backspace'
                  ? actions.remove
                  : undefined;
      if (!run) return;
      e.preventDefault();
      run();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  });
}
export function UndoButtons({ undo, redo }: Shortcuts) {
  const { t } = useTranslation();
  return (
    <>
      <IconButton icon="undo" label={t('Undo')} onClick={undo} />
      <IconButton icon="redo" label={t('Redo')} onClick={redo} />
    </>
  );
}
