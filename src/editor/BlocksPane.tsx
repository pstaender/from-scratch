import type { ContinuousToolbox } from '@blockly/continuous-toolbox';
import * as Blockly from 'blockly/core';
import * as Ar from 'blockly/msg/ar';
import * as De from 'blockly/msg/de';
import * as En from 'blockly/msg/en';
import * as Es from 'blockly/msg/es';
import * as Fr from 'blockly/msg/fr';
import * as Ru from 'blockly/msg/ru';
import * as Tr from 'blockly/msg/tr';
import * as Uk from 'blockly/msg/uk';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { listenForPinch } from '../ui/pinch';
import { useTranslation } from 'react-i18next';
import { isRtl, t, tb, type Locale } from '../i18n';
import { BUTTONS, buildPalette } from '../blocks/blockly/palette';
import { fromWorkspace, readStack, toWorkspace } from '../blocks/blockly/convert';
import { BLOCK_SCALE, type FixedScaleFlyout, THEMES, defineBlocks } from '../blocks/blockly/define';
import { CATEGORIES, type CategoryId } from '../blocks/palette';
import { SPEC_BY_OP, isReporterOp } from '../blocks/spec';
import { usedProcs } from '../model/procs';
import { walk, type ProcDef, type Script, type Target } from '../model/types';
import { useSettings } from '../store/settings';
import {
  redo,
  undo,
  currentTarget,
  findMonitor,
  onSettle,
  set,
  setMonitor,
  updateTarget,
  useApp,
  useTarget,
  vm,
} from '../store/store';
import { listenForDoubleClick, wholeStackSelected } from '../blocks/blockly/selection';
import { openDialog } from '../ui/dialogs';
import { MoreCategories } from './MoreCategories';
import { editing } from '../ui/keys';

const MESSAGES: Record<Locale, object> = { ar: Ar, de: De, en: En, es: Es, fr: Fr, ru: Ru, tr: Tr, uk: Uk };

function registerMenus(): void {
  const registry = Blockly.ContextMenuRegistry.registry;
  if (registry.getItem('fsShowJs')) return;
  // Blocks share one history with everything else in the project.
  for (const [id, can, run] of [
    ['undoWorkspace', 'canUndo', undo],
    ['redoWorkspace', 'canRedo', redo],
  ] as const) {
    const item = registry.getItem(id);
    if (!item || !('callback' in item)) continue;
    item.preconditionFn = () => (useApp.getState()[can] ? 'enabled' : 'disabled');
    item.callback = run;
  }
  for (const [id, view, text] of [
    ['fsShowJs', 'js', 'Show as JavaScript'],
    ['fsShowPy', 'py', 'Show as Python'],
  ] as const)
    registry.register({
      id,
      weight: -2,
      scopeType: Blockly.ContextMenuRegistry.ScopeType.BLOCK,
      displayText: () => t(text),
      preconditionFn: (s) => (s.block?.isInFlyout ? 'hidden' : 'enabled'),
      callback: (s) => set({ view, split: true, reveal: statementId(s.block!) }),
    });
  registry.register({
    id: 'fsEditProc',
    weight: -1,
    scopeType: Blockly.ContextMenuRegistry.ScopeType.BLOCK,
    displayText: () => t('Edit block…'),
    preconditionFn: (s) => (s.block && 'proc' in s.block ? 'enabled' : 'hidden'),
    callback: (s) => {
      const { id } = (s.block as unknown as { proc: ProcDef }).proc;
      const proc = currentTarget(useApp.getState()).procs.find((p) => p.id === id);
      if (proc) openDialog({ kind: 'proc', proc });
    },
  });
}

/** Reporters have no line of their own; their statement does. */
function statementId(block: Blockly.Block): string {
  let b = block;
  while (b.outputConnection && b.getParent()) b = b.getParent()!;
  return b.id;
}

/** Left edge of palette blocks that have a tick box. */
const TICK_ROOM = 44;
const TICK_SHIFT = 28;

/** Tick boxes next to palette reporters that can be shown on the stage. */
function addTickBoxes(ws: Blockly.WorkspaceSvg): void {
  const s = useApp.getState();
  const target = currentTarget(s);
  // Right to left, the palette's edge depends on its width; no block starts further out.
  const start = Math.max(...ws.getTopBlocks(false).map((b) => b.getRelativeToSurfaceXY().x));
  for (const b of ws.getTopBlocks(false)) {
    const data = b.type === 'data_variable' || b.type === 'data_list';
    const root = b.getSvgRoot();
    root.querySelector(':scope > .fsTick')?.remove();
    if (!data && !SPEC_BY_OP.get(b.type)?.monitor) continue;
    // Make room: the palette lines every block up at the left edge.
    b.moveBy((ws.RTL ? start - TICK_SHIFT : TICK_ROOM) - b.getRelativeToSurfaceXY().x, 0);
    const param = data
      ? (b.getFieldValue(b.type === 'data_variable' ? 'VARIABLE' : 'LIST') as string)
      : ((b.getFieldValue('PROPERTY') ?? b.getFieldValue('WHAT') ?? '') as string);
    const on = !!findMonitor(s.project, b.type, param, target.id);
    const g = Blockly.utils.dom.createSvgElement(
      'g',
      {
        class: `fsTick${on ? ' on' : ''}`,
        transform: `translate(${ws.RTL ? 10 : -30} ${b.height / 2 - 10})`,
        role: 'checkbox',
        'aria-checked': String(on),
        'aria-label': t('Show on stage'),
      },
      root,
    );
    Blockly.utils.dom.createSvgElement('rect', { width: 20, height: 20, rx: 5 }, g);
    Blockly.utils.dom.createSvgElement('path', { d: 'M5 10.5L8.5 14L15 6.500' }, g);
    g.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      setMonitor(b.type, param, currentTarget(useApp.getState()).id, !on);
    });
  }
}

export function BlocksPane() {
  const { t: tr } = useTranslation();
  const host = useRef<HTMLDivElement>(null);
  const wsRef = useRef<Blockly.WorkspaceSvg | null>(null);
  /** The scripts this workspace itself produced; anything else came from outside and has to be loaded. */
  const own = useRef<Script[] | null>(null);
  const shown = useRef('');
  const target = useTarget();
  const project = useApp((s) => s.project);
  const locked = useApp((s) => s.brokenCode);
  /** Room for the + at the end of Blockly's list of categories. */
  const [more, setMore] = useState<HTMLElement | null>(null);
  const jumpTo = useRef<CategoryId | null>(null);
  const [value, setValue] = useState<{ text: string; x: number; y: number } | null>(null);

  useEffect(() => {
    defineBlocks();
    registerMenus();
    const s = useApp.getState();
    const { locale, dark } = useSettings.getState();
    Blockly.setLocale(MESSAGES[locale] as Record<string, string>);
    const ws = Blockly.inject(host.current!, {
      theme: dark ? THEMES.dark : THEMES.light,
      rtl: isRtl(),
      renderer: 'zelos',
      media: './blockly-media/',
      toolbox: buildPalette(s.project, currentTarget(s)),
      plugins: {
        flyoutsVerticalToolbox: 'FixedScaleFlyout',
        metricsManager: 'ContinuousMetrics',
        toolbox: 'ContinuousToolbox',
      },
      zoom: {
        controls: true,
        wheel: false,
        pinch: true,
        startScale: BLOCK_SCALE,
        minScale: 0.3,
        maxScale: 2,
        scaleSpeed: ZOOM_STEP,
      },
      grid: { spacing: 32, length: 2, colour: '#dddddd', snap: false },
      move: { scrollbars: true, drag: true, wheel: true },
      comments: true,
      trashcan: false,
      sounds: false,
    });
    ws.MAX_UNDO = 0;
    wsRef.current = ws;
    const plus = document.createElement('div');
    plus.className = 'more-categories';
    // Blockly takes every click in here as one on a category.
    for (const type of ['pointerdown', 'click', 'keydown']) plus.addEventListener(type, (e) => e.stopPropagation());
    (ws.getToolbox() as Blockly.Toolbox).HtmlDiv!.append(plus);
    setMore(plus);
    ws.registerButtonCallback(BUTTONS.variable, () => openDialog({ kind: 'data', what: 'variables' }));
    ws.registerButtonCallback(BUTTONS.list, () => openDialog({ kind: 'data', what: 'lists' }));
    ws.registerButtonCallback(BUTTONS.proc, () => openDialog({ kind: 'proc', proc: null }));

    let timer: ReturnType<typeof setTimeout> | undefined;
    let owner = '';
    /** The input being typed into, or empty once something else has changed as well. */
    let typing: string | null = null;
    const save = (): void => {
      clearTimeout(timer);
      timer = undefined;
      const { scripts, notes, procs } = fromWorkspace(ws);
      own.current = scripts;
      const key = typing || undefined;
      typing = null;
      updateTarget(owner, (t) => ({ scripts, notes, ...adopt(t, scripts, procs) }), { key });
    };
    const showValue = (block: Blockly.BlockSvg, blocks = readStack(block, new Map())): void => {
      const { id } = currentTarget(useApp.getState());
      if (!isReporterOp(block.type)) {
        if (block.isInFlyout) vm.toggle(id, blocks);
        // Selecting a block must not stop its script, and the second click of two does not start it again.
        else if (!wholeStackSelected()) vm.startScript(id, blocks);
        return;
      }
      const r = block.pathObject.svgPath.getBoundingClientRect();
      setValue({ text: String(vm.evaluate(id, blocks[0]!)), x: r.x + r.width / 2, y: r.bottom + 6 });
    };
    ws.addChangeListener((e) => {
      if (e.type === Blockly.Events.CLICK) {
        const { targetType, blockId } = e as Blockly.Events.Click;
        const block = targetType === 'block' && blockId ? ws.getBlockById(blockId) : null;
        setValue(null);
        if (block) {
          if (timer) save();
          showValue(block.getRootBlock() as Blockly.BlockSvg);
        }
      }
      if (e.type === Blockly.Events.SELECTED) {
        const id = (e as Blockly.Events.Selected).newElementId;
        const block = id ? ws.getBlockById(id) : null;
        if (block && useApp.getState().split) set({ reveal: statementId(block) });
      }
      if (e.isUiEvent || e.type === Blockly.Events.FINISHED_LOADING) return;
      owner = useApp.getState().targetId;
      const field =
        e.type === Blockly.Events.BLOCK_FIELD_INTERMEDIATE_CHANGE ||
        (e instanceof Blockly.Events.BlockChange && e.element === 'field')
          ? `field ${(e as Blockly.Events.BlockChange).blockId} ${(e as Blockly.Events.BlockChange).name}`
          : '';
      typing = typing === null || typing === field ? field : '';
      clearTimeout(timer);
      const later = () => {
        if (ws.isDragging()) timer = setTimeout(later, 60);
        else save();
      };
      timer = setTimeout(later, 60);
    });

    const flyout = ws.getFlyout() as FixedScaleFlyout;
    flyout.afterLayout = () => addTickBoxes(flyout.getWorkspace());
    flyout.getWorkspace().addChangeListener((e) => {
      if (e.type !== Blockly.Events.CLICK) return;
      const { targetType, blockId } = e as Blockly.Events.Click;
      const block = targetType === 'block' && blockId ? flyout.getWorkspace().getBlockById(blockId) : null;
      setValue(null);
      if (block) showValue(block);
    });
    const show = flyout.show.bind(flyout);
    flyout.show = (def) => {
      // The toolbox refreshes after a short delay, by which time this workspace may be gone.
      if (wsRef.current !== ws) return;
      show(def);
    };

    const glow = (): void => {
      const { id } = currentTarget(useApp.getState());
      const running = new Set(vm.threads.filter((t) => t.actor.def.id === id).map((t) => t.blocks[0]?.id));
      for (const b of ws.getTopBlocks(false)) b.getSvgRoot().classList.toggle('fsRunning', running.has(b.id));
    };
    const offThreads = vm.on('threads', glow);
    const offDouble = listenForDoubleClick(host.current!);
    const offPinch = zoomByPinch(host.current!, ws);
    const offSettle = onSettle(() => timer && save());
    const resize = new ResizeObserver(() => Blockly.svgResize(ws));
    resize.observe(host.current!);
    return () => {
      if (timer) save();
      offThreads();
      offSettle();
      offPinch();
      offDouble();
      resize.disconnect();
      wsRef.current = null;
      own.current = null;
      ws.dispose();
    };
  }, []);

  // Load scripts that did not come from this workspace: another sprite, code, or an import.
  useEffect(() => {
    const ws = wsRef.current;
    const same = shown.current === target.id;
    if (!ws || (same && own.current === target.scripts)) return;
    own.current = target.scripts;
    shown.current = target.id;
    setValue(null);
    Blockly.Events.disable();
    try {
      ws.clear();
      Blockly.serialization.workspaces.load(toWorkspace(target, ws), ws);
    } finally {
      Blockly.Events.enable();
    }
    if (!same && ws.getTopBlocks(false).length) requestAnimationFrame(() => wsRef.current === ws && scrollHome(ws));
  }, [target]);

  const dark = useSettings((s) => s.dark);
  useEffect(() => wsRef.current?.setTheme(dark ? THEMES.dark : THEMES.light), [dark]);

  // Rebuild the palette only when something in it changed.
  const palette = JSON.stringify([
    target.id,
    target.isStage,
    project.extensions,
    target.costumes.map((c) => c.name),
    target.sounds.map((s) => s.name),
    target.procs,
    project.targets.map((t) =>
      t.isStage || t.id === target.id ? [t.variables, t.lists].map((l) => l.map((v) => [v.id, v.name])) : 0,
    ),
    project.targets[0]!.costumes.map((c) => c.name),
    project.monitors.map((m) => m.op + m.param + m.targetId),
  ]);
  const firstPalette = useRef(palette);
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws || firstPalette.current === palette) return;
    firstPalette.current = '';
    const s = useApp.getState();
    ws.updateToolbox(buildPalette(s.project, currentTarget(s)));
    ws.getToolbox()?.refreshSelection();
    const name = jumpTo.current && tb(CATEGORIES[jumpTo.current].name);
    jumpTo.current = null;
    if (!name) return;
    // The new blocks appear after a short delay.
    const timer = setTimeout(() => {
      const toolbox = ws.getToolbox() as ContinuousToolbox | null;
      toolbox?.setSelectedItem(toolbox.getCategoryByName(name));
    }, 150);
    return () => clearTimeout(timer);
  }, [palette]);

  return (
    <div className="blocks-pane">
      <div ref={host} className="blockly-host" />
      {more && createPortal(<MoreCategories onShow={(id) => (jumpTo.current = id)} />, more)}
      <PanWithSpace ws={wsRef} />
      {locked && <div className="blocks-locked">{tr('Fix the errors in your code to update the blocks.')}</div>}
      {value && (
        <output className="value-bubble" style={{ left: value.x, top: value.y }} onClick={() => setValue(null)}>
          {value.text || ' '}
        </output>
      )}
    </div>
  );
}

/** One press of a zoom button. */
const ZOOM_STEP = 1.15;

/** Pinching zooms around the pointer. Touch screens are handled by Blockly itself. */
const zoomByPinch = (host: HTMLElement, ws: Blockly.WorkspaceSvg): (() => void) =>
  listenForPinch(host, (e, factor) => {
    if (ws.isDragging() || (e.target instanceof Element && e.target.closest('.blocklyFlyout, .blocklyToolbox'))) return;
    const at = Blockly.browserEvents.mouseToSvg(e, ws.getParentSvg(), ws.getInverseScreenCTM());
    ws.zoom(at.x, at.y, Math.log(factor) / Math.log(ZOOM_STEP));
  });

function scrollHome(ws: Blockly.WorkspaceSvg): void {
  const box = ws.getBlocksBoundingBox();
  const x = ws.RTL ? ws.getWidth() * ws.scale - 24 - box.right * ws.scale : 24 - box.left * ws.scale;
  ws.scroll(x, 24 - box.top * ws.scale);
}

/** While Space is held over the blocks, the pointer becomes a hand that moves the view. */
function PanWithSpace({ ws: ref }: { ws: { current: Blockly.WorkspaceSvg | null } }) {
  const [on, setOn] = useState(false);
  /** Where the pointer was last, while dragging. */
  const at = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const ws = ref.current;
      if (e.code !== 'Space' || e.metaKey || e.ctrlKey || e.altKey || !ws || ws.isDragging() || editing(e.target))
        return;
      // Only with the pointer over the blocks; full screen and dialogs cover them.
      if (!ws.getInjectionDiv().parentElement!.parentElement!.matches(':hover')) return;
      e.preventDefault();
      // A running game still gets the key; otherwise it would start "when space key pressed" scripts.
      if (!vm.running) e.stopPropagation();
      if (!e.repeat) at.current = null;
      setOn(true);
    };
    const up = (e: KeyboardEvent) => e.code === 'Space' && setOn(false);
    const stop = () => setOn(false);
    addEventListener('keydown', down, true);
    addEventListener('keyup', up, true);
    addEventListener('blur', stop);
    return () => {
      removeEventListener('keydown', down, true);
      removeEventListener('keyup', up, true);
      removeEventListener('blur', stop);
    };
  }, []);
  if (!on) return null;
  return (
    <div
      className="pan-layer"
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        at.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerUp={() => (at.current = null)}
      onPointerMove={(e) => {
        const ws = ref.current;
        if (!ws || !at.current) return;
        ws.scroll(ws.scrollX + e.clientX - at.current.x, ws.scrollY + e.clientY - at.current.y);
        at.current = { x: e.clientX, y: e.clientY };
      }}
    />
  );
}

/** Pasted blocks can refer to things this sprite does not have yet. */
function adopt(t: Target, scripts: Script[], procs: Map<string, ProcDef>): Partial<Target> {
  const { project } = useApp.getState();
  const known = new Set([t, project.targets[0]!].flatMap((o) => [...o.variables, ...o.lists]).map((v) => v.id));
  const variables = [...t.variables];
  const lists = [...t.lists];
  for (const s of scripts)
    walk(s.blocks, (b) => {
      for (const [field, from, to] of [
        ['VARIABLE', 'variables', variables],
        ['LIST', 'lists', lists],
      ] as const) {
        const id = b.fields?.[field];
        if (!id || known.has(id)) continue;
        const source = project.targets.flatMap((x): { id: string; name: string }[] => x[from]).find((v) => v.id === id);
        if (!source) continue;
        known.add(id);
        if (to === variables) variables.push({ id, name: source.name, value: 0 });
        else lists.push({ id, name: source.name, value: [] });
      }
    });
  const all = [...t.procs, ...[...procs.values()].filter((p) => p.id && !t.procs.some((q) => q.id === p.id))];
  return { variables, lists, procs: usedProcs(scripts, all) };
}
