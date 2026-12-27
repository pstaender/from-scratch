import { acceptCompletion, autocompletion, type Completion } from '@codemirror/autocomplete';
import { indentLess, indentMore } from '@codemirror/commands';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { HighlightStyle, getIndentUnit, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { setDiagnostics, type Diagnostic } from '@codemirror/lint';
import { Annotation, Compartment, EditorSelection, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, keymap, type Command, type DecorationSet } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { basicSetup } from 'codemirror';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { t as translate, tb } from '../i18n';
import { CATEGORIES } from '../blocks/palette';
import { SPECS } from '../blocks/spec';
import { compile, printTarget, type Lang, type Printed } from '../code';
import { codeName } from '../code/names';
import { usedProcs } from '../model/procs';
import { walk, type Script, type Target } from '../model/types';
import { useSettings } from '../store/settings';
import { currentTarget, onSettle, set, updateTarget, useApp, useTarget } from '../store/store';

/** Marks text we put in ourselves, so it is not compiled again. */
const FromBlocks = Annotation.define<boolean>();

const highlight = StateEffect.define<{ from: number; to: number } | null>();
const highlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    let next = deco.map(tr.changes);
    for (const e of tr.effects)
      if (e.is(highlight)) {
        const lines = [];
        if (e.value)
          for (let n = e.value.from; n <= Math.min(e.value.to, tr.state.doc.lines); n++)
            lines.push(Decoration.line({ class: 'cm-block' }).range(tr.state.doc.line(n).from));
        next = Decoration.set(lines);
      }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const completions = (lang: Lang, isStage: boolean): Completion[] =>
  SPECS.filter((s) => s.code && s.only !== (isStage ? 'sprite' : 'stage')).map((s) => ({
    label: codeName(s.code, lang),
    type: 'function',
    detail: tb(CATEGORIES[s.cat].name),
    info: tb(s.text)
      .replace(/\{#(\w+)\}/g, '$1')
      .replace(/\{(\w+)\}/g, (_, n: string) => `[${n.toLowerCase()}]`),
  }));

/** GitHub Light. */
const LIGHT = [
  EditorView.theme({
    '&': { color: '#24292f', backgroundColor: '#ffffff' },
    '.cm-gutters': { color: '#6e7781', backgroundColor: '#ffffff', borderColor: 'transparent' },
    '.cm-activeLine': { backgroundColor: '#eaeef266' },
    '.cm-activeLineGutter': { color: '#24292f', backgroundColor: '#eaeef266' },
    '.cm-cursor': { borderLeftColor: '#0969da' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': {
      backgroundColor: '#bbdfff',
    },
    '.cm-tooltip, .cm-panels': { color: '#24292f', backgroundColor: '#ffffff', borderColor: '#d0d7de' },
  }),
  syntaxHighlighting(
    HighlightStyle.define([
      { tag: [tags.keyword, tags.operatorKeyword, tags.operator], color: '#cf222e' },
      { tag: [tags.string, tags.special(tags.string)], color: '#0a3069' },
      { tag: [tags.number, tags.bool, tags.null, tags.self, tags.propertyName], color: '#0550ae' },
      { tag: tags.comment, color: '#6e7781' },
      { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.meta], color: '#8250df' },
      { tag: tags.definition(tags.variableName), color: '#953800' },
    ]),
  ),
];
/** Colours for the dark theme. */
const DARK = [
  EditorView.theme(
    {
      '&': { color: '#dfe1e4', backgroundColor: '#26282b' },
      '.cm-gutters': { color: '#85898f', backgroundColor: '#2d2f33', borderColor: '#404347' },
      '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: '#ffffff0d' },
      '.cm-cursor': { borderLeftColor: '#ffffff' },
      '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': {
        backgroundColor: '#4d5966',
      },
      '.cm-tooltip, .cm-panels': { color: '#dfe1e4', backgroundColor: '#35383c', borderColor: '#4a4d52' },
    },
    { dark: true },
  ),
  syntaxHighlighting(
    HighlightStyle.define([
      { tag: [tags.keyword, tags.operatorKeyword, tags.self], color: '#d7a4f2' },
      { tag: [tags.string, tags.special(tags.string)], color: '#a5d6a0' },
      { tag: [tags.number, tags.bool, tags.null], color: '#f5b07a' },
      { tag: tags.comment, color: '#949aa1', fontStyle: 'italic' },
      { tag: [tags.function(tags.variableName), tags.meta], color: '#8fc3f5' },
      { tag: [tags.definition(tags.variableName), tags.propertyName], color: '#8bd3d8' },
    ]),
  ),
];
const theme = new Compartment();

/** Spaces up to the next step at the cursor; a selection is indented as a whole. */
const indent: Command = (view) => {
  const { state } = view;
  if (state.selection.ranges.some((r) => !r.empty)) return indentMore(view);
  const step = getIndentUnit(state);
  view.dispatch(
    state.changeByRange(({ head }) => {
      const insert = ' '.repeat(step - ((head - state.doc.lineAt(head).from) % step));
      return { changes: { from: head, insert }, range: EditorSelection.cursor(head + insert.length) };
    }),
    { scrollIntoView: true, userEvent: 'input' },
  );
  return true;
};

/** Things typed names created along the way ("s", "sc", "sco"…) should not pile up. */
function tidy(
  patch: Pick<Target, 'scripts' | 'variables' | 'lists' | 'procs' | 'notes'>,
  before: ReadonlySet<string>,
  now: Target,
): Partial<Target> {
  const used = new Set<string>();
  for (const s of patch.scripts) walk(s.blocks, (b) => used.add(b.fields?.VARIABLE ?? b.fields?.LIST ?? ''));
  const keep = <T extends { id: string }>(list: T[], live: T[]): T[] =>
    list.filter((v) => before.has(v.id) || used.has(v.id)).map((v) => live.find((x) => x.id === v.id) ?? v);
  return {
    ...patch,
    variables: keep(patch.variables, now.variables),
    lists: keep(patch.lists, now.lists),
    procs: usedProcs(patch.scripts, patch.procs),
  };
}

export function CodePane({ lang }: { lang: Lang }) {
  const { t } = useTranslation();
  const dark = useSettings((s) => s.dark);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const printed = useRef<Printed>({ code: '', lines: new Map() });
  /** Scripts that match the text in the editor. */
  const matching = useRef<Script[] | null>(null);
  const target = useTarget();
  const reveal = useApp((s) => s.reveal);
  const [errors, setErrors] = useState<{ message: string; line: number }[]>([]);
  /** Typed text that has not been compiled yet. */
  const [pending, setPending] = useState(false);

  const reprint = (): void => {
    const s = useApp.getState();
    const t = currentTarget(s);
    const ed = view.current;
    if (!ed) return;
    printed.current = printTarget(s.project, t, lang);
    matching.current = t.scripts;
    if (ed.state.doc.toString() !== printed.current.code)
      ed.dispatch({
        changes: { from: 0, to: ed.state.doc.length, insert: printed.current.code },
        annotations: FromBlocks.of(true),
      });
    ed.dispatch(setDiagnostics(ed.state, []));
    setErrors([]);
    set({ brokenCode: false });
  };

  useEffect(() => {
    const start = currentTarget(useApp.getState());
    const before = new Set([...start.variables, ...start.lists].map((v) => v.id));
    let timer: ReturnType<typeof setTimeout> | undefined;

    const apply = (): void => {
      if (timer === undefined) return;
      clearTimeout(timer);
      timer = undefined;
      setPending(false);
      const s = useApp.getState();
      const t = s.project.targets.find((x) => x.id === start.id);
      if (!t) return;
      const source = ed.state.doc.toString();
      const result = compile(source, s.project, t, lang);
      if (result.ok) {
        const patch = tidy(result.patch, before, t);
        matching.current = patch.scripts!;
        updateTarget(t.id, patch, { key: `code ${t.id}` });
        printed.current = { code: source, lines: new Map() };
        ed.dispatch(setDiagnostics(ed.state, []));
        setErrors([]);
        set({ brokenCode: false });
        return;
      }
      const max = ed.state.doc.length;
      const marks = result.errors.map((e): Diagnostic => {
        const to = Math.min(max, Math.max(e.to, e.from + 1));
        return { from: Math.min(e.from, to), to, severity: 'error', message: e.message };
      });
      marks.sort((a, b) => a.from - b.from);
      ed.dispatch(setDiagnostics(ed.state, marks));
      setErrors(marks.map((m) => ({ message: m.message, line: ed.state.doc.lineAt(m.from).number })));
      set({ brokenCode: true });
    };

    const words = completions(lang, start.isStage);
    const ed = new EditorView({
      parent: host.current!,
      extensions: [
        // Escape and then Tab still leaves the editor, for people without a mouse.
        keymap.of([
          { key: 'Tab', run: acceptCompletion },
          { key: 'Tab', run: indent, shift: indentLess },
        ]),
        basicSetup,
        lang === 'js' ? javascript() : python(),
        indentUnit.of(lang === 'js' ? '  ' : '    '),
        autocompletion({
          override: [
            (ctx) => {
              const word = ctx.matchBefore(/[\w$]+/);
              if (!word && !ctx.explicit) return null;
              const t = currentTarget(useApp.getState());
              const names = [...t.variables, ...t.lists]
                .map((v): Completion => ({ label: v.name, type: 'variable' }))
                .filter((v) => /^[\w$]+$/.test(v.label));
              return { from: word?.from ?? ctx.pos, options: [...words, ...names], validFor: /^[\w$]*$/ };
            },
          ],
        }),
        theme.of(useSettings.getState().dark ? DARK : LIGHT),
        highlightField,
        EditorView.contentAttributes.of({ 'aria-label': translate(lang === 'js' ? 'JavaScript code' : 'Python code') }),
        EditorView.updateListener.of((u) => {
          if (!u.docChanged || u.transactions.some((t) => t.annotation(FromBlocks))) return;
          clearTimeout(timer);
          timer = setTimeout(apply, 350);
          setPending(true);
        }),
        // Run what is on screen: finish pending edits before the focus moves to the green flag.
        EditorView.domEventHandlers({ blur: () => apply() }),
      ],
    });
    view.current = ed;
    reprint();
    const off = onSettle(apply);
    return () => {
      off();
      apply();
      view.current = null;
      ed.destroy();
    };
    // The parent gives this component a new key per sprite and language.
  }, []);

  useEffect(() => view.current?.dispatch({ effects: theme.reconfigure(dark ? DARK : LIGHT) }), [dark]);

  useEffect(() => {
    if (matching.current !== target.scripts) reprint();
  }, [target.scripts]);

  useEffect(() => {
    const ed = view.current;
    if (!ed) return;
    // Hand-typed text has no line map, so work it out from the blocks it became.
    if (reveal && !printed.current.lines.size && !useApp.getState().brokenCode) {
      const s = useApp.getState();
      const fresh = printTarget(s.project, currentTarget(s), lang);
      if (fresh.code === ed.state.doc.toString()) printed.current = fresh;
      else return;
    }
    const at = reveal ? printed.current.lines.get(reveal) : undefined;
    ed.dispatch({
      effects: [
        highlight.of(at ?? null),
        ...(at && at.from <= ed.state.doc.lines
          ? [EditorView.scrollIntoView(ed.state.doc.line(at.from).from, { y: 'center' })]
          : []),
      ],
    });
  }, [reveal, target.scripts]);

  return (
    <div className="code-pane">
      <div ref={host} className="code-host" dir="ltr" />
      <footer className={errors.length ? 'code-status bad' : 'code-status'}>
        {errors.length ? (
          <ul>
            {errors.map((e, i) => (
              <li key={i}>
                <button
                  onClick={() => {
                    const ed = view.current!;
                    ed.dispatch({
                      selection: { anchor: ed.state.doc.line(Math.min(e.line, ed.state.doc.lines)).from },
                      scrollIntoView: true,
                    });
                    ed.focus();
                  }}
                >
                  {t('Line {{n}}', { n: e.line })}
                </button>
                <span dir="ltr">{e.message}</span>
              </li>
            ))}
          </ul>
        ) : (
          <span>{pending ? t('Updating blocks…') : t('Code and blocks match')}</span>
        )}
        <button
          className="quiet"
          onClick={reprint}
          title={
            errors.length ? t('Go back to the code that matches the blocks') : t('Rewrite the code in standard form')
          }
        >
          {errors.length ? t('Undo to last working code') : t('Tidy up')}
        </button>
      </footer>
    </div>
  );
}
