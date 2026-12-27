import { PROC_DEF, isReporterOp } from '../blocks/spec';
import { type BlockNode, type Project, type Scalar, type Script, type Target } from '../model/types';
import { Actor, LIVE_PROPS, noEffects } from './actor';
import { allowVoices } from '../speech/voices';
import { AudioEngine } from './audio';
import { applyEdits, begin, end, wording, type Call } from './lasting';
import { keepReady } from './images';
import { placesOf } from './places';
import { COMMANDS, REPORTERS } from './primitives';
import { Renderer } from './renderer';
import { toBool, toNum, toStr } from './values';

/** `tick`: let other scripts run, then go on. `wait`: nothing to do before the next frame. */
export type Pause = 'tick' | 'wait';
export type Run = Generator<Pause, void, void>;

export const FRAME_MS = 1000 / 30;
const MAX_CLONES = 300;
const WARP_BUDGET_MS = 500;

/** Thrown to unwind a script from inside nested blocks. */
export class StopThread extends Error {}
export class StopProcedure extends Error {}

export class Thread {
  /** Values of the innermost custom block's inputs. */
  params: Record<string, Scalar> = {};
  /** The custom block it is in. */
  call: Call | null = null;
  inProcedure = 0;
  warp = 0;
  done = false;
  waiting = false;
  run!: Run;
  /** The scripts as they were at the start. As long as they are the same, there is nothing to look up. */
  private readonly origin: readonly Script[];
  /** Not part of the sprite's scripts, such as a block clicked in the palette. */
  readonly loose: boolean;
  constructor(
    readonly vm: VM,
    readonly actor: Actor,
    readonly blocks: readonly BlockNode[],
  ) {
    this.origin = actor.def.scripts;
    this.loose = !blocks[0] || !placesOf(this.origin).has(blocks[0].id);
  }

  /** The block as it is now: edits count at once, also in the middle of a run. */
  latest(b: BlockNode): BlockNode {
    const { scripts } = this.actor.def;
    return scripts === this.origin || this.loose ? b : (placesOf(scripts).get(b.id)?.node ?? b);
  }
  /** Whether a block is still in the script this thread runs, or in a custom block it calls. */
  private belongs(b: BlockNode): boolean {
    const now = placesOf(this.actor.def.scripts);
    const head = now.get(b.id)?.head;
    if (!head) return false;
    return head === now.get(this.blocks[0]!.id)?.head || (this.inProcedure > 0 && head.op === PROC_DEF);
  }

  value(b: BlockNode, name: string): Scalar {
    const v = this.latest(b).inputs?.[name];
    if (v === null || v === undefined) return '';
    if (typeof v === 'string') return v;
    return this.report(v);
  }
  num(b: BlockNode, name: string): number {
    return toNum(this.value(b, name));
  }
  str(b: BlockNode, name: string): string {
    return toStr(this.value(b, name));
  }
  bool(b: BlockNode, name: string): boolean {
    return toBool(this.value(b, name));
  }
  field(b: BlockNode, name: string): string {
    return this.latest(b).fields?.[name] ?? '';
  }
  report(b: BlockNode): Scalar {
    return REPORTERS[b.op]?.(this, b) ?? '';
  }

  /** A value that is worked out once, and again only when the block is edited while it runs. */
  live<T>(b: BlockNode, read: () => T): () => T {
    let node = this.latest(b);
    let value = read();
    return () => {
      const now = this.latest(b);
      if (now !== node && wording(now) !== wording(node)) value = read();
      node = now;
      return value;
    };
  }

  /** Runs the blocks in one mouth of a C-shaped block. */
  mouth(b: BlockNode, name: string): Run {
    return this.stack(this.latest(b).stacks?.[name]);
  }
  *stack(blocks: readonly BlockNode[] | undefined, from = 0): Run {
    if (!blocks) return;
    let list = blocks;
    let seen = this.actor.def.scripts;
    const edited = () => !this.loose && this.actor.def.scripts !== seen;
    for (let i = from; i < list.length; i++) {
      const b = list[i]!;
      const home = this.loose ? '' : placesOf(seen).get(b.id)?.home;
      const stayed = (x: BlockNode) => placesOf(this.actor.def.scripts).get(x.id)?.home === home && this.belongs(x);
      const mark = begin(this, b);
      const run = COMMANDS[b.op]?.(this, b);
      let whole = true;
      if (run)
        for (let step = run.next(); !step.done; step = run.next()) {
          yield step.value;
          // Taken out while it was running: it ends right here, with everything inside it.
          if (edited() && !stayed(b)) {
            run.return();
            whole = false;
            break;
          }
        }
      if (mark && whole) end(mark);
      if (!edited()) continue;
      // Go on after this block, or after a removed one with what is left.
      const here = stayed(b) ? b : list.slice(i + 1).find(stayed);
      if (!here) return;
      const { scripts } = this.actor.def;
      const place = placesOf(scripts).get(here.id)!;
      list = place.list;
      i = here === b ? place.index : place.index - 1;
      seen = scripts;
    }
  }

  /** End of a loop pass. Custom blocks without screen refresh keep going. */
  *loop(): Run {
    if (!this.warp || performance.now() > this.vm.warpDeadline) yield 'tick';
  }
  *sleep(ms: () => number): Run {
    const start = this.vm.now();
    yield 'wait';
    while (this.vm.now() < start + ms()) yield 'wait';
  }
}

export interface VMEvents {
  /** After every frame. */
  frame: () => void;
  /** A script started or stopped. */
  threads: () => void;
  ask: () => void;
}

export class VM {
  project!: Project;
  readonly renderer = new Renderer();
  readonly audio = new AudioEngine();
  /** Back to front; the stage is always first. */
  actors: Actor[] = [];
  threads: Thread[] = [];
  answer: Scalar = '';
  username = '';
  question: { text: string; actor: Actor; answer: (text: string) => void } | null = null;
  readonly mouse = { x: 0, y: 0, down: false };
  readonly keys = new Set<string>();
  warpDeadline = 0;
  /** Set by the app: writes monitor visibility into the project. */
  onMonitor: (op: string, id: string, actor: Actor, show: boolean) => void = () => {};
  private timerStart = performance.now();
  private readonly edges = new Map<string, boolean>();
  private readonly listeners: { [K in keyof VMEvents]: Set<VMEvents[K]> } = {
    frame: new Set(),
    threads: new Set(),
    ask: new Set(),
  };
  private raf = 0;
  private last = 0;

  now(): number {
    return performance.now();
  }
  on<K extends keyof VMEvents>(event: K, fn: VMEvents[K]): () => void {
    this.listeners[event].add(fn);
    return () => void this.listeners[event].delete(fn);
  }
  private emit(event: keyof VMEvents): void {
    for (const fn of this.listeners[event]) fn();
  }

  // ---- project ----

  load(project: Project): void {
    this.stopAll();
    this.project = project;
    keepReady(project.targets.flatMap((t) => t.costumes));
    this.actors = project.targets.map((t) => new Actor(t));
    this.renderer.penClear();
    this.answer = '';
  }

  /**
   * Takes over edits. Running values win unless the edit itself changed them. Edited blocks that have already run
   * show their new values at once; the result says whether that changed something.
   */
  sync(next: Project): boolean {
    const prev = this.project;
    this.project = next;
    if (prev === next) return false;
    const edited = new Set<string>();
    if (next.targets.some((t, i) => t.costumes !== prev.targets[i]?.costumes))
      keepReady(next.targets.flatMap((t) => t.costumes));
    const kept = this.actors.filter((a) => next.targets.some((t) => t.id === a.def.id));
    for (const a of this.actors) if (!kept.includes(a)) this.remove(a);
    next.targets.forEach((t, i) => {
      if (kept.some((a) => a.def.id === t.id)) return;
      // A sprite brought back by undo belongs below the one it was below before.
      const above = next.targets[i + 1]?.id;
      const at = kept.findIndex((a) => !a.isClone && a.def.id === above);
      kept.splice(at < 0 ? kept.length : at, 0, new Actor(t));
    });
    this.actors = kept;
    // Sprites given another place in the overview: only those that were there before tell.
    const order = (p: Project, other: Project) =>
      p.targets.map((t) => t.id).filter((id) => other.targets.some((t) => t.id === id));
    if (order(next, prev).join() !== order(prev, next).join()) this.arrange();
    for (const a of kept) {
      const old = a.def;
      const def = next.targets.find((t) => t.id === old.id)!;
      if (old === def) continue;
      a.def = def;
      if (old.scripts !== def.scripts) edited.add(def.id);
      if (!a.isClone)
        for (const p of LIVE_PROPS) if (old[p] !== def[p]) (a as unknown as Record<string, unknown>)[p] = def[p];
      a.costume = Math.max(0, Math.min(a.costume, def.costumes.length - 1));
      const before = new Map([...old.variables, ...old.lists].map((v) => [v.id, v.value]));
      for (const v of def.variables)
        if (!a.vars.has(v.id) || (!a.isClone && before.get(v.id) !== v.value)) a.vars.set(v.id, v.value);
      for (const l of def.lists)
        if (!a.lists.has(l.id) || (!a.isClone && before.get(l.id) !== l.value)) a.lists.set(l.id, [...l.value]);
    }
    this.renderer.dirty = true;
    return edited.size > 0 && applyEdits(this, edited);
  }

  get stage(): Actor {
    return this.actors[0]!;
  }
  original(id: string): Actor | undefined {
    return this.actors.find((a) => a.def.id === id && !a.isClone);
  }
  byName(name: string): Actor | undefined {
    return name === 'Stage' ? this.stage : this.actors.find((a) => !a.isClone && !a.def.isStage && a.def.name === name);
  }
  instances(name: string): Actor[] {
    return this.actors.filter((a) => !a.def.isStage && a.def.name === name);
  }

  /** Finds the map that holds a variable: the sprite's own, or the stage's. */
  varHome(actor: Actor, id: string): Map<string, Scalar> {
    return actor.vars.has(id) ? actor.vars : this.stage.vars;
  }
  list(actor: Actor, id: string): Scalar[] {
    const home = actor.lists.has(id) ? actor.lists : this.stage.lists;
    let l = home.get(id);
    if (!l) home.set(id, (l = []));
    return l;
  }

  // ---- running ----

  start(): void {
    const step = (t: number) => {
      this.raf = requestAnimationFrame(step);
      if (t - this.last < FRAME_MS - 2) return;
      this.last = t;
      this.frame();
    };
    this.raf = requestAnimationFrame(step);
  }
  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.stopAll();
  }

  get running(): boolean {
    return this.threads.length > 0;
  }

  spawn(actor: Actor, blocks: readonly BlockNode[]): Thread {
    const thread = new Thread(this, actor, blocks);
    thread.run = thread.stack(blocks);
    this.threads.push(thread);
    return thread;
  }

  /** Starts every script whose hat matches; restarts the ones already running. */
  fire(op: string, match: (hat: BlockNode, actor: Actor) => boolean = () => true, only?: Actor): Thread[] {
    const started: Thread[] = [];
    for (const actor of only ? [only] : [...this.actors].reverse())
      for (const script of actor.def.scripts) {
        const hat = script.blocks[0];
        if (hat?.op !== op || !match(hat, actor)) continue;
        const running = this.threads.find((t) => t.actor === actor && t.blocks[0]?.id === hat.id && !t.done);
        // Holding a key repeats the event; let the first run finish.
        if (running && op === 'event_key') continue;
        if (running) running.done = true;
        started.push(this.spawn(actor, script.blocks));
      }
    if (started.length) this.emit('threads');
    return started;
  }

  greenFlag(): void {
    this.stopAll();
    allowVoices();
    this.timerStart = this.now();
    // Every run starts with the layers of the overview, whatever the last one did to them.
    this.arrange();
    for (const a of this.actors) {
      a.effects = noEffects();
      a.bubble = null;
      a.text = null;
    }
    this.fire('event_flag');
  }

  stopAll(): void {
    for (const t of this.threads) t.done = true;
    this.threads = [];
    this.audio.stopAll();
    this.question = null;
    this.actors = this.actors.filter((a) => {
      if (a.isClone) a.dead = true;
      a.bubble = null;
      a.soundEffects = { pitch: 0, pan: 0 };
      return !a.isClone;
    });
    this.edges.clear();
    this.renderer.dirty = true;
    this.emit('threads');
    this.emit('ask');
  }

  /** Starts a script unless it is already running. */
  startScript(targetId: string, blocks: readonly BlockNode[]): void {
    if (!this.runsOf(targetId, blocks).length) this.toggle(targetId, blocks);
  }
  /** Starts a script, or stops it when it is already running. */
  toggle(targetId: string, blocks: readonly BlockNode[]): void {
    const actor = this.original(targetId);
    if (!actor || !blocks[0] || blocks[0].op === PROC_DEF) return;
    const running = this.runsOf(targetId, blocks);
    if (running.length) for (const t of running) t.done = true;
    else {
      allowVoices();
      this.spawn(actor, blocks);
    }
    this.emit('threads');
  }
  private runsOf(targetId: string, blocks: readonly BlockNode[]): Thread[] {
    const actor = this.original(targetId);
    return this.threads.filter((t) => t.actor === actor && t.blocks[0]?.id === blocks[0]?.id);
  }
  evaluate(targetId: string, block: BlockNode): Scalar {
    const actor = this.original(targetId);
    return actor && isReporterOp(block.op) ? new Thread(this, actor, []).report(block) : '';
  }

  private step(t: Thread): Pause | null {
    try {
      this.warpDeadline = performance.now() + WARP_BUDGET_MS;
      const r = t.run.next();
      if (!r.done) return r.value;
    } catch (e) {
      if (!(e instanceof StopThread) && !(e instanceof StopProcedure)) console.error('Script stopped by an error', e);
    }
    t.done = true;
    return null;
  }

  private frame(): void {
    if (!this.project) return;
    this.checkEdges();
    const before = this.threads.length;
    const deadline = performance.now() + FRAME_MS * 0.7;
    for (const t of this.threads) t.waiting = false;
    // Scripts that change nothing visible get as many passes as fit in a frame.
    while (this.threads.length) {
      let busy = false;
      for (let i = 0; i < this.threads.length; i++) {
        const t = this.threads[i]!;
        if (t.done || t.waiting) continue;
        const pause = t.actor.dead ? null : this.step(t);
        if (t.actor.dead) t.done = true;
        if (pause === 'wait') t.waiting = true;
        if (pause === 'tick') busy = true;
      }
      this.threads = this.threads.filter((t) => !t.done);
      if (!busy || this.renderer.dirty || performance.now() > deadline) break;
    }
    if (this.threads.length !== before) this.emit('threads');
    if (this.renderer.dirty) this.renderer.draw(this.actors);
    this.emit('frame');
  }

  private checkEdges(): void {
    for (const actor of [...this.actors])
      actor.def.scripts.forEach((s) => {
        const hat = s.blocks[0];
        if (hat?.op !== 'event_greaterthan') return;
        const key = `${hat.id}:${this.actors.indexOf(actor)}`;
        const value = hat.fields?.WHAT === 'timer' ? this.timer() : this.audio.loudness();
        const over = value > new Thread(this, actor, []).num(hat, 'VALUE');
        if (over && !this.edges.get(key)) this.spawn(actor, s.blocks);
        this.edges.set(key, over);
      });
  }

  // ---- input ----

  timer(): number {
    return (this.now() - this.timerStart) / 1000;
  }
  resetTimer(): void {
    this.timerStart = this.now();
  }
  key(name: string, down: boolean): void {
    if (!down) return void this.keys.delete(name);
    this.keys.add(name);
    this.fire('event_key', (h) => h.fields?.KEY === name || h.fields?.KEY === 'any');
  }
  /** Topmost visible sprite under a point, or the stage. */
  actorAt(x: number, y: number): Actor {
    return (
      this.actors.findLast((a) => !a.def.isStage && a.visible && this.renderer.touchingPoint(a, x, y)) ?? this.stage
    );
  }
  click(actor: Actor): void {
    this.fire(actor.def.isStage ? 'event_stageclicked' : 'event_spriteclicked', undefined, actor);
  }
  cancelQuestion(): void {
    this.question = null;
    this.emit('ask');
  }
  ask(text: string, actor: Actor, answer: (text: string) => void): void {
    this.question = { text, actor, answer };
    this.emit('ask');
  }
  /** Another text for the open question. */
  reword(text: string): void {
    if (!this.question) return;
    this.question = { ...this.question, text };
    this.emit('ask');
  }
  reply(text: string): void {
    const q = this.question;
    this.question = null;
    this.answer = text;
    q?.answer(text);
    this.emit('ask');
  }

  // ---- changes made by blocks ----

  redraw(): void {
    this.renderer.dirty = true;
  }
  moveTo(a: Actor, x: number, y: number): void {
    if (a.def.isStage) return;
    // Keep a sliver on stage, so sprites cannot get lost.
    const b = this.renderer.bounds(a);
    const reach = 15;
    const nx = Math.min(
      Math.max(x, -240 + Math.min(reach, b.right - b.left) - (b.right - a.x)),
      240 - Math.min(reach, b.right - b.left) - (b.left - a.x),
    );
    const ny = Math.min(
      Math.max(y, -180 + Math.min(reach, b.top - b.bottom) - (b.top - a.y)),
      180 - Math.min(reach, b.top - b.bottom) - (b.bottom - a.y),
    );
    if (a.pen.down) this.renderer.penLine(a, a.x, a.y, nx, ny);
    a.x = nx;
    a.y = ny;
    this.redraw();
  }
  setCostume(a: Actor, index: number): void {
    const n = a.def.costumes.length;
    if (!n || !Number.isFinite(index)) return;
    a.costume = ((Math.round(index) % n) + n) % n;
    this.redraw();
  }
  setBackdrop(index: number): Thread[] {
    this.setCostume(this.stage, index);
    const name = this.stage.currentCostume?.name;
    return this.fire('event_backdrop', (h) => h.fields?.BACKDROP === name);
  }
  createClone(of: Actor): void {
    if (this.actors.filter((a) => a.isClone).length >= MAX_CLONES || of.def.isStage) return;
    const c = of.clone();
    this.actors.splice(this.actors.indexOf(of), 0, c);
    this.fire('control_startasclone', undefined, c);
    this.redraw();
  }
  remove(a: Actor): void {
    a.dead = true;
    this.actors = this.actors.filter((x) => x !== a);
    this.audio.stopAll(a);
    if (this.question?.actor === a) {
      this.question = null;
      this.emit('ask');
    }
    this.redraw();
  }
  /** Layers follow the order of the sprites in the project, the last one in front. Clones stay with their sprite. */
  private arrange(): void {
    const rank = new Map(this.project.targets.map((t, i) => [t.id, i]));
    this.actors = [...this.actors].sort((a, b) => rank.get(a.def.id)! - rank.get(b.def.id)!);
    this.redraw();
  }
  setLayer(a: Actor, index: number): void {
    const rest = this.actors.filter((x) => x !== a);
    rest.splice(Math.max(1, Math.min(rest.length, index)), 0, a);
    this.actors = rest;
    this.redraw();
  }

  /** The project with everything the running scripts changed, or the same object if nothing did. */
  snapshot(): Project {
    let changed = false;
    const targets = this.project.targets.map((t): Target => {
      const a = this.original(t.id);
      if (!a) return t;
      const patch: Partial<Target> = {};
      for (const p of LIVE_PROPS) if (a[p] !== t[p]) (patch as Record<string, unknown>)[p] = a[p];
      if (t.variables.some((v) => a.vars.get(v.id) !== v.value))
        patch.variables = t.variables.map((v) => ({ ...v, value: a.vars.get(v.id) ?? v.value }));
      const listChanged = (id: string, value: Scalar[]) => {
        const live = a.lists.get(id);
        return !!live && (live.length !== value.length || live.some((x, i) => x !== value[i]));
      };
      if (t.lists.some((l) => listChanged(l.id, l.value)))
        patch.lists = t.lists.map((l) => (listChanged(l.id, l.value) ? { ...l, value: [...a.lists.get(l.id)!] } : l));
      if (!Object.keys(patch).length) return t;
      changed = true;
      return { ...t, ...patch };
    });
    return changed ? { ...this.project, targets } : this.project;
  }
}
