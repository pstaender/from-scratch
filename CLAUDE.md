# From Scratch

A block programming editor in the browser, where every script can also be read and edited as JavaScript or Python. Offline first: projects live in IndexedDB and there is no server. Beta; the version in `package.json` is shown next to the logo. It is early, so breaking changes to the data model and APIs are fine.

## Commands

- `npm run dev` – dev server; `window.fromScratch` exposes the VM and the store
- `npm test` – Vitest: code round trips, runtime, `.sb3` import (fast, no browser)
- `npm run typecheck`
- `npm run format` – formats all TypeScript and CSS; `npm run format:check` only reports
- `npm run build && npm run test:e2e` – drives the built app in Chromium or an installed Chrome; screenshots go to `e2e/shots/`
- `npm run voices` – fetches and shrinks the speech models into `public/voices/` (175 MB, not in git); needed once for the speech block and its browser test
- `npm run scratch-assets` – updates `public/scratch/`, the "Scratch" collection (46 MB)
- Pushing to `main` tests, builds and deploys to GitHub Pages (`.github/workflows/pages.yml`)
- `node e2e/examples.mjs` – opens and runs every project in `sb3-examples/`

## How it fits together

`BlockNode` trees (`src/model/types.ts`) are the single source of truth. Blockly, JavaScript, Python and the runtime are all views of the same tree; nothing else is saved.

| Path | Role |
| --- | --- |
| `src/blocks/spec.ts` | Block vocabulary: shape, text, slots, function name. Everything below reads it. |
| `src/blocks/palette.ts` | Category names and colours |
| `src/blocks/blockly/` | Blockly definitions and tree ↔ workspace conversion |
| `src/code/` | `parse-js` / `parse-py` → shared syntax tree (`syntax.ts`) → `lower.ts` → blocks; `print.ts` goes back |
| `src/vm/` | Runtime: generator-based threads at 30 fps, Canvas 2D renderer, Web Audio |
| `src/store/` | Zustand store and all project edits, IndexedDB, settings (localStorage), `.sb3` import (`sb3.ts`) and export (`sb3-write.ts`) |
| `src/speech/` | Voices of the block "say … in a … voice": download, cache, speaking |
| `src/i18n/` | i18next setup and one JSON file per language |
| `src/editor/`, `src/ui/`, `src/paint/`, `src/sound/` | React UI |

### Adding a block

1. Add an entry to `spec.ts`.
2. Implement it in `COMMANDS` or `REPORTERS` in `src/vm/primitives.ts`.
3. If `code` is left empty the block has its own syntax: handle it in both `print.ts` and `lower.ts`.
4. For `.sb3` files, map the opcode in `src/store/sb3.ts`; the exporter reads the same table.
5. Add its text and any new dropdown entries to `blocks` in every file in `src/i18n/locales/`.

A category that is not always shown goes into `EXTRAS` in `palette.ts`; the + below the categories switches it on per project (`extensions`).

The "every block in the vocabulary" test covers the round trip automatically.

## Rules worth knowing

- **Round trips must be exact.** tree → code → tree gives the same tree in both languages, and printed code is stable.
- **Comments always sit on their own line above a statement.** Trailing, inline and nested comments are moved there. A comment followed by a blank line at the top level is a free note.
- **Literals are text** in the tree, as in a block's input field. `print.ts` decides whether to quote them.
- Names with spaces map to identifiers through `code/names.ts`; the variable id is what counts, not the name.
- Code with errors never touches the blocks. The store's `brokenCode` flag guards navigation.
- Edits reach running scripts at once. Threads find their blocks again by id (`src/vm/places.ts`), so primitives read slots through `t.value` / `t.field` / `t.mouth`, never `b.inputs` directly. `Thread.stack` ends a block that is removed while it runs; clean up in `finally`. `keepIds` carries the ids over when code is compiled.
- **Every change to a block must show on the stage at once. This holds for ALL blocks and every attribute**, whether the program runs, waits inside that block or has already ended, and for undo and redo too. It has been forgotten several times, so check it for every new block:
  - A block that leaves something behind (position, size, text, variable …) goes into `LASTING` in `src/vm/lasting.ts`, with what it changes. After an edit its old effect is taken back and it runs again; when it is deleted or dragged out of its script, the effect is only taken back. What later blocks did is put on top again. Anything changed by hand since is left alone.
  - A block that takes time reads its values through `t.live(b, …)`, never once at the start; `SETTLE` in `primitives.ts` holds its outcome for edits made afterwards.
  - Only blocks that do something once (play a sound, broadcast, make a clone, change a list, show a monitor) take effect the next time they run. A test in `tests/vm.test.ts` fails for a block that is in none of these groups.
- Clicking a script starts it but never stops it: the click also selects, and editing must not interrupt the program.
- A click selects one block, a double click the whole stack from there on; dragging, copying and deleting follow the selection (`src/blocks/blockly/selection.ts`).
- While a project runs the VM owns positions and variables. Edit through `updateTarget`, which merges the live values first.
- Undo and redo are one history for the whole project (`src/store/history.ts`), filled by `commit`: blocks, sprites, costumes, sounds, paint strokes. Editors have none of their own, except the text of the code editor. A step takes back what the edit changed, and for blocks also what they did (`lasting.ts`); other positions and variables a program changed since stay. `key` joins quick edits (typing), `history.together` several calls, and `quiet` leaves an edit out, such as choosing a costume. Because deleting can be undone, it does not ask first; only deleting a stored project does.
- Only edits are autosaved, never what a program changed (`commit(…, byProgram)`): neither while it runs, nor when it stops or the page closes. Edits made while it runs are saved once it stops. Saving by hand, and the next edit, store the whole project as it is then. With autosave turned off in the settings only `saveNow` writes, and `unsaved()` guards against losing changes.
- `keep` in the settings limits how many projects are stored; `prune` in the store deletes the surplus after each save. With 0 nothing is ever written (`stores()`), and a download counts as saving.
- Every number can be changed by pressing on it and moving up or down (`src/ui/scrub.ts`): `<input type="number">`, `inputMode="decimal"` and number slots in blocks get it by themselves. A field that only applies its value when it is left has to ask `isScrubbing()`, so that the change shows at once.
- Editors that hold back changes for a moment register with `onSettle`, so saving and exporting include them.
- Keys, dropdown values and names in the tree are always English; only what is shown goes through `t` / `tb`. The variable "my variable" is shown through `dataName`. The English text is the translation key. Compiler messages are English only.
- In Arabic Blockly runs right to left. The x of a script counts in reading direction (`toWorkspace` / `fromWorkspace`), so stored projects do not depend on the language.
- `BlocksPane` reloads the workspace only when the scripts did not come from itself (`own` ref). `CodePane` does the same with `matching`.
- Lists count from 1 in blocks and in `item()`; `list[0]` in code is converted.
- Cloud variables (`☁`) are ordinary variables here; they persist in this browser only.

## Conventions

- TypeScript strict, `verbatimModuleSyntax`, no `any`. Modern CSS (nesting, custom properties) in the single file `src/styles.css`.
- No network requests at run time, with one exception: the first use of a voice downloads it from our own site (`src/speech/voices.ts`), which the stage shows with progress and a cancel button (`VoiceStatus`). It then stays in a cache of its own, which the service worker leaves alone. Blockly's media files are copied to `public/blockly-media/`.
- Icons are Material Symbols: add the name in `scripts/icons.mjs`, then `npm run icons`.
- The interface font is Inter, the code editor uses Fira Code; both are bundled through Fontsource. "show text" bundles none: it offers common system fonts with fallbacks (`font` in `menus.ts`, `src/vm/fonts.ts`).
- "show text" writes in front of everything, at its own x and y ("aligned" says whether x is the start, the middle or the end of the lines), also while the sprite is hidden. Each sprite and the stage has one text. An empty text removes it; it stays when the program stops and goes at the next green flag. In `.sb3` files it becomes "say".
- TypeScript and CSS are formatted by Prettier. The pre-commit hook does it for staged files, and GitHub Actions checks it.
- Every colour must work in both themes: use the custom properties at the top of `src/styles.css`.
- The UI is neutral grey with the logo's blue for the top bar (`--bar`) and its orange as the accent (`--accent`); otherwise only blocks and the green flag are colourful.
- The code is MIT. `logo/` holds the project's logo; the top bar shows `logo/logo-text.svg`.
- Our own artwork and sounds are original. Everything from Scratch stays unchanged in `public/scratch/` under CC BY-SA 2.0 (`LICENSE.txt` there); do not use Scratch's logo or characters for the app itself. The green flag and stop icons are from an old BSD-licensed scratch-gui; its current version is AGPL, so copy nothing from there.
- New projects start with Robbi. Its costumes are cut from `sprite.svg` by `npm run robbi`.
- A backdrop may be larger than the stage: `width`, `height`, `cx` and `cy` say how it is scaled and which part shows (`src/paint/placing.ts`), its pixels stay as they are. The bitmap editor keeps what lies outside its board. `.sb3` files need whole pixels per stage unit, so `exportSb3File` redraws scaled ones.
- The stage always has a backdrop: deleting the last one puts "Plain" there.
- Pixel art is a PNG costume with `pixel`, the number of image pixels per drawn pixel. The file is enlarged, so it is sharp everywhere, also in `.sb3`; `src/paint/pixel-art.ts` converts, `pixels.ts` holds the drawing logic without any DOM, `PixelEditor.tsx` the editor. The bitmap editor and the pixel editor switch by setting or removing `pixel`. The costumes with `pixel` are the frames of the preview. Backdrops are pictures of their own: no preview, frames per second, new frame or previous frame there.
- Bitmaps have two pixels per stage unit unless "Convert to Bitmap" was given a width. The board of the bitmap editor is the stage; for finer pictures it is only the picture (`frameOf`), so painting keeps every pixel.
- Pictures drawn larger than they are keep sharp pixels (`staysSharp` in `src/vm/images.ts`), unless "Smooth enlarged images" is on in the settings. Ask it wherever a picture is scaled. The stage canvas has as many pixels as the screen shows (`Renderer.resize`), so the browser never enlarges it.
- All costumes of the open project are loaded ahead (`keepReady` in `src/vm/images.ts`), so that none is missing when a program first shows it.
- Enter and Space can be shortcuts. They still press what has the focus while somebody moves through the editor by keyboard, and in full screen they belong to the project (`pressBelongsTo` in `src/ui/actions.ts`).
- Animated GIFs, animated PNGs and Piskel files become one costume per frame: `src/paint/animation.ts` reads the formats without any DOM, `import-frames.ts` makes the costumes.
- Pinching zooms every editor: `listenForPinch` and `usePinchZoom` in `src/ui/pinch.ts`.
- "Convert to Vector" traces the picture in a worker (`src/paint/trace.ts`). The engine in `src/vendor/vector-krum/` is copied from another project under its own terms; see the README there, and do not reformat it.
- Pixel art backdrops are kept in their original size (one image pixel per drawn pixel) in `src/assets/backdrops/` and enlarged by a whole number without smoothing when added. They are files of their own, listed in `PIXEL_BACKDROPS` in `collections.ts`.
- Speech is Kyutai's Pocket TTS, run by `phonon-tts` (WebAssembly in a worker). Models and speakers are chosen in `scripts/voices.mjs`; use only speakers whose licence allows it (not Expresso, EARS or "juergen"). The models stumble over digits, so `src/speech/numbers.ts` writes numbers out; a new language needs that too. In `.sb3` files a speech block becomes Scratch's three: set voice, set language, speak.
- "Download project" writes `.fscratch`, the project exactly as it is. `.sb3` is an export for Scratch ("Export") and loses what Scratch does not know, such as `pixel`.
- Blocks are exported as SVG by `src/blocks/blockly/svg.ts`: a hidden workspace draws them, and the copy carries its colours, fonts and icons with it. Dropdowns ask `withTarget` whose blocks they belong to.
- The order of the sprites in the overview is their layer, the last one in front. Changing it shows at once (`VM.arrange`). Layer blocks only change it for the running program: the next green flag starts with the order of the overview again, unlike in Scratch.
- Text can have several lines. In a block they are pasted, and each line break shows as ↵ (`FieldLines`); the tree holds a real line break.
- The stage can be renamed, but that is only shown (`targetName`). Blocks, code and `.sb3` files always say "Stage".
- Asset groups for the library dialog are listed in `COLLECTIONS` in `src/assets/collections.ts`.
- File names must not differ only in letter case (macOS).
- Committing directly to `main` is fine for now.
