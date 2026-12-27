# From Scratch

A block programming editor in the browser, where every script can also be read and edited as JavaScript or Python. Offline first: projects live in IndexedDB and there is no server. Alpha, so breaking changes to the data model and APIs are fine.

## Commands

- `npm run dev` – dev server; `window.fromScratch` exposes the VM and the store
- `npm test` – Vitest: code round trips, runtime, `.sb3` import (fast, no browser)
- `npm run typecheck`
- `npm run build && npm run test:e2e` – drives the built app in Chromium or an installed Chrome; screenshots go to `e2e/shots/`
- `node e2e/examples.mjs` – opens and runs every project in `sb3-examples/` (not in git; tests that need the folder skip without it)

## How it fits together

`BlockNode` trees (`src/model/types.ts`) are the single source of truth. Blockly, JavaScript, Python and the runtime are all views of the same tree; nothing else is saved.

| Path | Role |
| --- | --- |
| `src/blocks/spec.ts` | Block vocabulary: shape, text, slots, function name. Everything below reads it. |
| `src/blocks/palette.ts` | Category names and colours |
| `src/blocks/blockly/` | Blockly definitions and tree ↔ workspace conversion |
| `src/code/` | `parse-js` / `parse-py` → shared syntax tree (`syntax.ts`) → `lower.ts` → blocks; `print.ts` goes back |
| `src/vm/` | Runtime: generator-based threads at 30 fps, Canvas 2D renderer, Web Audio |
| `src/store/` | Zustand store and all project edits, IndexedDB, `.sb3` import |
| `src/editor/`, `src/ui/`, `src/paint/`, `src/sound/` | React UI |

### Adding a block

1. Add an entry to `spec.ts`.
2. Implement it in `COMMANDS` or `REPORTERS` in `src/vm/primitives.ts`.
3. If `code` is left empty the block has its own syntax: handle it in both `print.ts` and `lower.ts`.
4. For `.sb3` files, map the opcode in `src/store/sb3.ts`.

The "every block in the vocabulary" test covers the round trip automatically.

## Rules worth knowing

- **Round trips must be exact.** tree → code → tree gives the same tree in both languages, and printed code is stable.
- **Comments always sit on their own line above a statement.** Trailing, inline and nested comments are moved there. A comment followed by a blank line at the top level is a free note.
- **Literals are text** in the tree, as in a block's input field. `print.ts` decides whether to quote them.
- Names with spaces map to identifiers through `code/names.ts`; the variable id is what counts, not the name.
- Code with errors never touches the blocks. The store's `brokenCode` flag guards navigation.
- While a project runs the VM owns positions and variables. Edit through `updateTarget`, which merges the live values first.
- No autosave while a program runs: `scheduleSave` waits for the VM to stop, then saves once. Leaving the page still saves.
- `BlocksPane` reloads the workspace only when the scripts did not come from itself (`own` ref). `CodePane` does the same with `matching`.
- Lists count from 1 in blocks and in `item()`; `list[0]` in code is converted.
- Cloud variables (`☁`) are ordinary variables here; they persist in this browser only.

## Conventions

- TypeScript strict, `verbatimModuleSyntax`, no `any`. Modern CSS (nesting, custom properties) in the single file `src/styles.css`.
- No network requests at run time. Blockly's media files are copied to `public/blockly-media/`.
- Icons are Material Symbols: add the name in `scripts/icons.mjs`, then `npm run icons`.
- The UI is neutral grey with one accent colour (`--accent`); only blocks and the green flag are colourful.
- Artwork and sounds are original to this project. Do not add Scratch's logo, characters or media library.
- File names must not differ only in letter case (macOS).
- Committing directly to `main` is fine for now.
