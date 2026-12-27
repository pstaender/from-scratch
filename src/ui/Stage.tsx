import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { dataName, tb } from '../i18n';
import { CATEGORIES } from '../blocks/palette';
import { SPEC_BY_OP } from '../blocks/spec';
import { STAGE_H, STAGE_W, type Monitor, type Scalar } from '../model/types';
import { useSettings } from '../store/settings';
import { set, setMonitor, setVariable, toggleFullScreen, updateMonitor, useApp, vm } from '../store/store';
import type { Actor } from '../vm/actor';
import { toNum } from '../vm/values';
import { IconButton } from './Icon';
import { GREEN_FLAG, STOP_ALL } from './icons';
import { editing } from './keys';
import { VoiceStatus } from './VoiceStatus';

const KEY_NAMES: Record<string, string> = {
  ' ': 'space',
  ArrowUp: 'up arrow',
  ArrowDown: 'down arrow',
  ArrowLeft: 'left arrow',
  ArrowRight: 'right arrow',
  Enter: 'enter',
};

export function StagePane() {
  const { t } = useTranslation();
  const size = useApp((s) => s.stageSize);
  const running = useRunning();
  const monitors = useApp((s) => s.project.monitors);
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const watch = new ResizeObserver(([e]) => {
      const { width } = e!.contentRect;
      setScale(width / STAGE_W);
      vm.renderer.resize(width * devicePixelRatio);
    });
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const full = useApp.getState().stageSize === 'full';
      if (
        e.type === 'keydown' &&
        e.key === 'Escape' &&
        full &&
        !(e.target instanceof HTMLElement && e.target.closest('dialog'))
      )
        toggleFullScreen();
      const name = KEY_NAMES[e.key] ?? (e.key.length === 1 ? e.key.toLowerCase() : null);
      if (!name) return;
      if (e.type === 'keyup') return vm.key(name, false);
      if (editing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      // In full screen the keys belong to the project, so Space never presses a button left in focus.
      if (full && e.target instanceof HTMLButtonElement) e.target.blur();
      const onButton = !full && e.target instanceof HTMLButtonElement;
      // Space and arrows would otherwise press buttons or scroll.
      if (onButton ? e.key !== 'Enter' && e.key !== ' ' : e.key in KEY_NAMES) e.preventDefault();
      if (onButton && (e.key === ' ' || e.key === 'Enter')) return;
      vm.key(name, true);
    };
    const release = () => vm.keys.clear();
    addEventListener('keydown', key);
    addEventListener('keyup', key);
    addEventListener('blur', release);
    return () => {
      removeEventListener('keydown', key);
      removeEventListener('keyup', key);
      removeEventListener('blur', release);
    };
  }, []);

  return (
    <section className={`stage-pane ${size}`} aria-label={t('Stage')}>
      {/* After a mouse click the buttons let go of the focus, so Space goes to the project. */}
      <div
        className="stage-controls"
        onClick={(e) => {
          if (e.detail && document.activeElement instanceof HTMLElement) document.activeElement.blur();
        }}
      >
        <button
          className={`go ${running ? 'active' : ''}`}
          title={t('Go')}
          aria-label={t('Green flag')}
          onClick={() => vm.greenFlag()}
        >
          <img src={GREEN_FLAG} alt="" draggable={false} />
        </button>
        <button
          className={`halt ${running ? 'active' : ''}`}
          title={t('Stop')}
          aria-label={t('Stop all')}
          onClick={() => vm.stopAll()}
        >
          <img src={STOP_ALL} alt="" draggable={false} />
        </button>
        <span className="spacer" />
        {size !== 'full' && (
          <IconButton
            icon="small"
            label={t('Small stage')}
            active={size === 'small'}
            onClick={() => set({ stageSize: 'small' })}
          />
        )}
        {size !== 'full' && (
          <IconButton
            icon="large"
            label={t('Large stage')}
            active={size === 'large'}
            onClick={() => set({ stageSize: 'large' })}
          />
        )}
        <IconButton
          icon={size === 'full' ? 'shrink' : 'full'}
          label={size === 'full' ? t('Leave full screen') : t('Full screen')}
          onClick={toggleFullScreen}
        />
      </div>
      <div className="stage" ref={box} dir="ltr">
        <StageCanvas />
        <div className="overlay" style={{ width: STAGE_W, height: STAGE_H, scale: String(scale) }}>
          {monitors.map((m) => (
            <MonitorView key={m.id} m={m} scale={scale} />
          ))}
          <Question />
        </div>
        <VoiceStatus />
      </div>
    </section>
  );
}

function useRunning(): boolean {
  const [running, setRunning] = useState(vm.running);
  useEffect(() => vm.on('threads', () => setRunning(vm.running)), []);
  return running;
}

function StageCanvas() {
  const { t } = useTranslation();
  const ref = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{
    actor: Actor;
    dx: number;
    dy: number;
    x0: number;
    y0: number;
    moved: boolean;
    can: boolean;
  } | null>(null);
  useEffect(() => {
    vm.renderer.attach(ref.current);
    return () => vm.renderer.attach(null);
  }, []);
  const smooth = useSettings((s) => s.smooth);
  useEffect(() => {
    vm.renderer.smooth = smooth;
    vm.redraw();
  }, [smooth]);

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const r = ref.current!.getBoundingClientRect();
      const { mouse } = vm;
      mouse.x = Math.max(-240, Math.min(240, ((e.clientX - r.left) / r.width) * STAGE_W - 240));
      mouse.y = Math.max(-180, Math.min(180, 180 - ((e.clientY - r.top) / r.height) * STAGE_H));
      const d = drag.current;
      if (!d) return;
      if (!d.moved && Math.hypot(mouse.x - d.x0, mouse.y - d.y0) < 3) return;
      d.moved = true;
      if (d.can && !d.actor.dead) vm.moveTo(d.actor, Math.round(mouse.x + d.dx), Math.round(mouse.y + d.dy));
    };
    const up = () => {
      vm.mouse.down = false;
      const d = drag.current;
      drag.current = null;
      // A sprite that can be dragged reacts on release, so dragging does not count as a click.
      if (d?.can && !d.moved) vm.click(d.actor);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
    return () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
    };
  }, []);

  const down = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const { mouse } = vm;
    mouse.down = true;
    const actor = vm.actorAt(mouse.x, mouse.y);
    // While editing every sprite can be moved; full screen plays by the project's rules.
    const can = !actor.def.isStage && (useApp.getState().stageSize !== 'full' || actor.draggable);
    drag.current = { actor, dx: actor.x - mouse.x, dy: actor.y - mouse.y, x0: mouse.x, y0: mouse.y, moved: false, can };
    if (!can) vm.click(actor);
  };
  return <canvas ref={ref} onPointerDown={down} aria-label={t('Project output')} role="img" />;
}

function Question() {
  const { t } = useTranslation();
  const [q, setQ] = useState(vm.question);
  const [text, setText] = useState('');
  useEffect(
    () =>
      vm.on('ask', () => {
        setQ(vm.question);
        setText('');
      }),
    [],
  );
  if (!q) return null;
  return (
    <form
      className="question"
      onSubmit={(e) => {
        e.preventDefault();
        vm.reply(text);
      }}
    >
      {q.text && <label htmlFor="answer">{q.text}</label>}
      <input
        id="answer"
        aria-label={q.text || t('Answer')}
        autoFocus
        autoComplete="off"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <button aria-label={t('Send answer')}>{t('OK')}</button>
    </form>
  );
}

const display = (v: Scalar): string =>
  typeof v === 'number' && !Number.isInteger(v) ? String(Number(v.toFixed(6))) : String(v);

/** Re-renders when the watched value changes; checked once per frame. */
function useLive<T>(read: () => T, key: (v: T) => string): T {
  const [value, setValue] = useState(read);
  const latest = useRef({ read, key, shown: key(value) });
  latest.current.read = read;
  useEffect(
    () =>
      vm.on('frame', () => {
        const l = latest.current;
        const v = l.read();
        const k = l.key(v);
        if (k === l.shown) return;
        l.shown = k;
        setValue(v);
      }),
    [],
  );
  return value;
}

function MonitorView({ m, scale }: { m: Monitor; scale: number }) {
  const { t } = useTranslation();
  const project = useApp((s) => s.project);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const owner = project.targets.find((t) => t.id === m.targetId);
  const isList = m.op === 'data_list';
  const slot = m.op === 'data_variable' ? 'VARIABLE' : m.op === 'sensing_current' ? 'WHAT' : 'PROPERTY';
  const text = useLive(
    () =>
      isList || !m.targetId ? '' : display(vm.evaluate(m.targetId, { id: '', op: m.op, fields: { [slot]: m.param } })),
    (v) => v,
  );
  const items = useLive(
    () => (isList && m.targetId ? [...(vm.original(m.targetId)?.lists.get(m.param) ?? [])] : []),
    (l) => `${l.length}\u0000${l.slice(0, 200).join('\u0000')}`,
  );
  const spec = SPEC_BY_OP.get(m.op);
  if (!spec || !owner) return null;
  const name =
    m.op === 'data_variable' || isList
      ? dataName([...owner.variables, ...owner.lists].find((v) => v.id === m.param)?.name ?? '')
      : tb(spec.text)
          .replace(/\{.*?\}/, tb(m.param))
          .trim();
  const label =
    owner.isStage || (spec.only !== 'sprite' && m.op !== 'data_variable' && !isList) ? name : `${owner.name}: ${name}`;
  const cat = CATEGORIES[spec.cat];

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('input, ol')) return;
    const start = { px: e.clientX, py: e.clientY };
    const el = e.currentTarget;
    let at = { x: m.x, y: m.y };
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      at = {
        x: Math.round(Math.max(0, Math.min(STAGE_W - 24, m.x + (ev.clientX - start.px) / scale))),
        y: Math.round(Math.max(0, Math.min(STAGE_H - 16, m.y + (ev.clientY - start.py) / scale))),
      };
      setPos(at);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      if (at.x !== m.x || at.y !== m.y) updateMonitor(m.id, at);
      setPos(null);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };
  const cycle = () => {
    if (isList) return;
    const modes: Monitor['mode'][] = m.op === 'data_variable' ? ['normal', 'large', 'slider'] : ['normal', 'large'];
    updateMonitor(m.id, { mode: modes[(modes.indexOf(m.mode) + 1) % modes.length]! });
  };
  return (
    <div
      className={`monitor ${isList ? 'list' : m.mode}`}
      style={{ left: (pos ?? m).x, top: (pos ?? m).y }}
      title={t('Drag to move. Double-click to change the look.')}
      onPointerDown={down}
      onDoubleClick={cycle}
      onContextMenu={(e) => {
        e.preventDefault();
        setMonitor(m.op, m.param, m.targetId!, false);
      }}
    >
      {isList ? (
        <>
          <span className="name">{label}</span>
          <ol>
            {items.slice(0, 200).map((x, i) => (
              <li key={i}>
                <span style={{ background: cat.primary }}>{display(x)}</span>
              </li>
            ))}
          </ol>
          <small>{t('length {{n}}', { n: items.length })}</small>
        </>
      ) : (
        <>
          {m.mode !== 'large' && <span className="name">{label}</span>}
          <output style={{ background: cat.primary }}>{text}</output>
          {m.mode === 'slider' && (
            <input
              type="range"
              aria-label={label}
              min={m.min}
              max={m.max}
              value={toNum(text)}
              onChange={(e) => setVariable(m.param, Number(e.target.value))}
            />
          )}
        </>
      )}
    </div>
  );
}
