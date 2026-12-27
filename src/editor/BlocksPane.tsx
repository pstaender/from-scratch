import * as Blockly from 'blockly/core';
import * as En from 'blockly/msg/en';
import { useEffect, useRef, useState } from 'react';
import { BUTTONS, buildPalette } from '../blocks/blockly/palette';
import { fromWorkspace, readStack, toWorkspace } from '../blocks/blockly/convert';
import { BLOCK_SCALE, type FixedScaleFlyout, THEME, defineBlocks } from '../blocks/blockly/define';
import { SPEC_BY_OP, isReporterOp } from '../blocks/spec';
import { usedProcs } from '../model/procs';
import { walk, type ProcDef, type Script, type Target } from '../model/types';
import { currentTarget, findMonitor, set, setMonitor, updateTarget, useApp, useTarget, vm } from '../store/store';
import { openDialog } from '../ui/dialogs';

Blockly.setLocale(En as unknown as Record<string, string>);

function registerMenus(): void {
  const registry = Blockly.ContextMenuRegistry.registry;
  if (registry.getItem('fsShowJs')) return;
  for (const [id, view, text] of [['fsShowJs', 'js', 'Show as JavaScript'], ['fsShowPy', 'py', 'Show as Python']] as const)
    registry.register({
      id, weight: -2, scopeType: Blockly.ContextMenuRegistry.ScopeType.BLOCK, displayText: text,
      preconditionFn: (s) => (s.block?.isInFlyout ? 'hidden' : 'enabled'),
      callback: (s) => set({ view, split: true, reveal: statementId(s.block!) }),
    });
  registry.register({
    id: 'fsEditProc', weight: -1, scopeType: Blockly.ContextMenuRegistry.ScopeType.BLOCK, displayText: 'Edit block…',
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

/** Tick boxes next to palette reporters that can be shown on the stage. */
function addTickBoxes(ws: Blockly.WorkspaceSvg): void {
  const s = useApp.getState();
  const target = currentTarget(s);
  for (const b of ws.getTopBlocks(false)) {
    const data = b.type === 'data_variable' || b.type === 'data_list';
    const root = b.getSvgRoot();
    root.querySelector(':scope > .fsTick')?.remove();
    if (!data && !SPEC_BY_OP.get(b.type)?.monitor) continue;
    // Make room: the palette lines every block up at the left edge.
    b.moveBy(TICK_ROOM - b.getRelativeToSurfaceXY().x, 0);
    const param = data
      ? (b.getFieldValue(b.type === 'data_variable' ? 'VARIABLE' : 'LIST') as string)
      : ((b.getFieldValue('PROPERTY') ?? b.getFieldValue('WHAT') ?? '') as string);
    const on = !!findMonitor(s.project, b.type, param, target.id);
    const g = Blockly.utils.dom.createSvgElement('g', {
      class: `fsTick${on ? ' on' : ''}`, transform: `translate(-30 ${b.height / 2 - 10})`,
      role: 'checkbox', 'aria-checked': String(on), 'aria-label': 'Show on stage',
    }, root);
    Blockly.utils.dom.createSvgElement('rect', { width: 20, height: 20, rx: 5 }, g);
    Blockly.utils.dom.createSvgElement('path', { d: 'M5 10.5L8.5 14L15 6.500' }, g);
    g.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      setMonitor(b.type, param, currentTarget(useApp.getState()).id, !on);
    });
  }
}

export function BlocksPane() {
  const host = useRef<HTMLDivElement>(null);
  const wsRef = useRef<Blockly.WorkspaceSvg | null>(null);
  /** The scripts this workspace itself produced; anything else came from outside and has to be loaded. */
  const own = useRef<Script[] | null>(null);
  const shown = useRef('');
  const target = useTarget();
  const project = useApp((s) => s.project);
  const locked = useApp((s) => s.brokenCode);
  const [value, setValue] = useState<{ text: string; x: number; y: number } | null>(null);

  useEffect(() => {
    defineBlocks();
    registerMenus();
    const s = useApp.getState();
    const ws = Blockly.inject(host.current!, {
      theme: THEME,
      renderer: 'zelos',
      media: './blockly-media/',
      toolbox: buildPalette(s.project, currentTarget(s)),
      plugins: { flyoutsVerticalToolbox: 'FixedScaleFlyout', metricsManager: 'ContinuousMetrics', toolbox: 'ContinuousToolbox' },
      zoom: { controls: true, wheel: false, pinch: true, startScale: BLOCK_SCALE, minScale: 0.3, maxScale: 2, scaleSpeed: 1.15 },
      grid: { spacing: 32, length: 2, colour: '#dddddd', snap: false },
      move: { scrollbars: true, drag: true, wheel: true },
      comments: true, trashcan: false, sounds: false,
    });
    wsRef.current = ws;
    ws.registerButtonCallback(BUTTONS.variable, () => openDialog({ kind: 'data', what: 'variables' }));
    ws.registerButtonCallback(BUTTONS.list, () => openDialog({ kind: 'data', what: 'lists' }));
    ws.registerButtonCallback(BUTTONS.proc, () => openDialog({ kind: 'proc', proc: null }));

    let timer: ReturnType<typeof setTimeout> | undefined;
    let owner = '';
    const save = (): void => {
      clearTimeout(timer);
      timer = undefined;
      const { scripts, notes, procs } = fromWorkspace(ws);
      own.current = scripts;
      updateTarget(owner, (t) => ({ scripts, notes, ...adopt(t, scripts, procs) }));
    };
    const showValue = (block: Blockly.BlockSvg, blocks = readStack(block, new Map())): void => {
      const { id } = currentTarget(useApp.getState());
      if (!isReporterOp(block.type)) return vm.toggle(id, blocks);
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
    const resize = new ResizeObserver(() => Blockly.svgResize(ws));
    resize.observe(host.current!);
    return () => {
      if (timer) save();
      offThreads();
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
      Blockly.serialization.workspaces.load(toWorkspace(target), ws, { recordUndo: false });
    } finally {
      Blockly.Events.enable();
    }
    ws.clearUndo();
    if (!same && ws.getTopBlocks(false).length) requestAnimationFrame(() => wsRef.current === ws && scrollHome(ws));
  }, [target]);

  // Rebuild the palette only when something in it changed.
  const palette = JSON.stringify([
    target.id, target.isStage, project.extensions, target.costumes.map((c) => c.name), target.sounds.map((s) => s.name), target.procs,
    project.targets.map((t) => (t.isStage || t.id === target.id ? [t.variables, t.lists].map((l) => l.map((v) => [v.id, v.name])) : 0)),
    project.targets[0]!.costumes.map((c) => c.name), project.monitors.map((m) => m.op + m.param + m.targetId),
  ]);
  const firstPalette = useRef(palette);
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws || firstPalette.current === palette) return;
    firstPalette.current = '';
    const s = useApp.getState();
    ws.updateToolbox(buildPalette(s.project, currentTarget(s)));
    ws.getToolbox()?.refreshSelection();
  }, [palette]);

  return (
    <div className="blocks-pane">
      <div ref={host} className="blockly-host" />
      {locked && <div className="blocks-locked">Fix the errors in your code to update the blocks.</div>}
      {value && (
        <output className="value-bubble" style={{ left: value.x, top: value.y }} onClick={() => setValue(null)}>
          {value.text || ' '}
        </output>
      )}
    </div>
  );
}

function scrollHome(ws: Blockly.WorkspaceSvg): void {
  const box = ws.getBlocksBoundingBox();
  ws.scroll(24 - box.left * ws.scale, 24 - box.top * ws.scale);
}

/** Pasted blocks can refer to things this sprite does not have yet. */
function adopt(t: Target, scripts: Script[], procs: Map<string, ProcDef>): Partial<Target> {
  const { project } = useApp.getState();
  const known = new Set([t, project.targets[0]!].flatMap((o) => [...o.variables, ...o.lists]).map((v) => v.id));
  const variables = [...t.variables];
  const lists = [...t.lists];
  for (const s of scripts)
    walk(s.blocks, (b) => {
      for (const [field, from, to] of [['VARIABLE', 'variables', variables], ['LIST', 'lists', lists]] as const) {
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
