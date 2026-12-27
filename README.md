# From Scratch

Build programs with blocks, JavaScript or Python, and switch between them at any time. Runs entirely in the browser, works offline and keeps projects in IndexedDB.

```sh
npm install
npm run dev
```

Opens `.sb3` projects through **File → Open project file…**. From Scratch is an independent project; it is not affiliated with the Scratch Foundation.

Every push to `main` is tested and published on GitHub Pages (`.github/workflows/pages.yml`).

## License

The code is under the [MIT License](LICENSE). These parts are not:

- **`public/scratch/`**, the "Scratch" collection of sprites, backdrops and sounds: [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0/). It comes from [Scratch](https://scratch.mit.edu), a project of the Scratch Foundation in collaboration with the Lifelong Kindergarten Group at the MIT Media Lab. The Scratch Cat, Gobo, Pico, Nano, Tera and Giga are trademarks of the Scratch Foundation.
- **The voices** of the block "say … in a … voice", which are part of the published site but not of this repository: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The speech models are [Pocket TTS](https://huggingface.co/kyutai/pocket-tts) by Kyutai, made smaller by `scripts/voices.mjs`; the speakers are p229 and p360 of the [VCTK corpus](https://datashare.ed.ac.uk/handle/10283/3443) of the University of Edinburgh. They run on [phonon-tts](https://github.com/gradium-ai/xn-ptts) (MIT or Apache 2.0).
- **The green flag and stop icons**, from scratch-gui: BSD 3-Clause (`public/licenses/scratch-gui.txt`).
- **The fscratch logo and the robot Robbi** (`logo/`, `sprite.svg`, `src/assets/robbi.ts`, `public/favicon.png`).
- **`src/vendor/vector-krum/`**, the tracer that turns bitmaps into vector drawings, from [vector-krum](https://github.com/hotelroyale/vector-krum): used with permission. For everybody else its own terms apply: for educational purposes only, no commercial use.
- **The backdrops "Waterfall", "Forest", "School", "Underwater" and "Space"** (`src/assets/backdrops/`), which are generated images.
- **`sb3-examples/`**, which belong to their authors.
