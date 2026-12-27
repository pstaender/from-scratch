// Fetches the voices of the block "say … in a … voice" into public/voices/ (not part of the repository, 175 MB). Kyutai's
// Pocket TTS models are shrunk on the way: the part for cloning voices is left out, large weights get 8 bits.
// Everything is pinned by hash. What is already there is kept. After a change here raise CACHE in src/speech/voices.ts.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';

const REVISION = '0fc18535ef60b43603130f82832a2b6dbbe6b04b';
const FROM = `https://huggingface.co/kyutai/pocket-tts-without-voice-cloning/resolve/${REVISION}/languages`;
const OUT = new URL('../public/voices/', import.meta.url);

// Codec settings that all models share.
const MIMI = {
  channels: 1,
  sample_rate: 24000,
  frame_rate: 12.5,
  quantizer_dimension: 32,
  n_residual_layers: 1,
  ratios: [6, 5, 4],
  last_kernel_size: 3,
  residual_kernel_size: 3,
  dilation_base: 2,
  compress: 2,
  transformer_layer_scale: 0.01,
  transformer_max_period: 10000,
};
// Both are from the VCTK corpus (CC BY 4.0): p229 and p360.
const NAMES = { 'embeddings/vera.safetensors': 'female.safetensors', 'embeddings/michael.safetensors': 'male.safetensors' };
const SPEECH = { lsd_decode_steps: 1, model_id: null };

// The numbers come from pocket_tts/config/*.yaml in https://github.com/kyutai-labs/pocket-tts.
const MODELS = {
  english: {
    folder: 'english_18m_refl_2026-10',
    files: {
      'model.safetensors': '4e7a106c1ac5e3c43226565df57523184e574127c4c30c1ea6aadc4ba5e9bafb',
      'tokenizer.json': 'f498428e1eafee50492f7be13dc9bfafcfc12e508cd0eb1b01c92ecd5d8c6687',
      'embeddings/vera.safetensors': '489c2e9468887b589a7410c15295a2264a3b3c2cf580eb142570daecd71b3043',
      'embeddings/michael.safetensors': '0c2ce79817211a343f784db121570e66e658f146eabc4ccd68fcdbb01b4556e3',
    },
    config: {
      ...SPEECH,
      eos_threshold: -1,
      flow_lm: {
        d_model: 512,
        num_heads: 8,
        num_layers: 8,
        dim_feedforward: 512,
        max_period: 10000,
        n_bins: 4000,
        lut_dim: 512,
        flow_dim: 192,
        flow_depth: 4,
        flow_type: 'drifting',
        z_dim: 64,
        ldim: 32,
      },
      mimi: {
        ...MIMI,
        dimension: 128,
        quantizer_output_dimension: 128,
        n_filters: 32,
        kernel_size: 3,
        transformer_d_model: 128,
        transformer_num_heads: 4,
        transformer_num_layers: 12,
        transformer_context: 50,
        transformer_dim_feedforward: 384,
      },
    },
  },
  german: {
    folder: 'german',
    files: {
      'model.safetensors': '9fe42605604832349e3f495177bde56b77ae8fee73b2ed4b63236092ccde7621',
      'tokenizer.json': '2d77849811e3d1b6ae80e5b11b203f57e1847901104d8a0573b34f46f8dddb53',
      'embeddings/vera.safetensors': 'b3e44170a5a4fa97ecdabaac23706cc06e03bd3e9c0492b2aa43582c6cdc18cc',
      'embeddings/michael.safetensors': 'cf14510456e4a0047160f052ccaa35a24b012eddf260b593b64dfa9fa1fe6d73',
    },
    config: {
      ...SPEECH,
      eos_threshold: -4,
      flow_lm: {
        d_model: 1024,
        num_heads: 16,
        num_layers: 6,
        dim_feedforward: 4096,
        max_period: 10000,
        n_bins: 4000,
        lut_dim: 1024,
        flow_dim: 512,
        flow_depth: 6,
        ldim: 32,
      },
      mimi: {
        ...MIMI,
        dimension: 512,
        quantizer_output_dimension: 512,
        n_filters: 64,
        kernel_size: 7,
        transformer_d_model: 512,
        transformer_num_heads: 8,
        transformer_num_layers: 2,
        transformer_context: 250,
        transformer_dim_feedforward: 2048,
      },
    },
  },
};

// ---- safetensors → GGUF -------------------------------------------------------------------------------------------

const TYPE = { F32: 0, Q8: 8, BF16: 30 };
const CLONING = /^mimi\.(encoder|downsample\.)|^flow_lm\.flow(_net)?\.w_s_t/;
const LARGE = /^flow_lm\.transformer\.layers\..*(linear1|linear2|self_attn\.in_proj|self_attn\.out_proj)\.weight$/;

function readTensors(file) {
  const length = Number(file.readBigUInt64LE(0));
  const header = JSON.parse(file.toString('utf8', 8, 8 + length));
  delete header.__metadata__;
  return Object.entries(header).map(([name, { dtype, shape, data_offsets: [from, to] }]) => {
    const bytes = file.subarray(8 + length + from, 8 + length + to);
    const values = new Float32Array(shape.reduce((a, b) => a * b, 1));
    const bits = new Uint32Array(values.buffer);
    if (dtype === 'F32') for (let i = 0; i < values.length; i++) values[i] = bytes.readFloatLE(i * 4);
    else if (dtype === 'BF16') for (let i = 0; i < values.length; i++) bits[i] = bytes.readUInt16LE(i * 2) << 16;
    else throw new Error(`${name}: unexpected type ${dtype}`);
    return { name, shape, values };
  });
}

/** The upper half of a float, rounded to the nearest even. */
function toBf16(values) {
  const bits = new Uint32Array(values.buffer);
  const out = Buffer.alloc(values.length * 2);
  for (let i = 0; i < bits.length; i++) {
    const up = (bits[i] & 0x8000) !== 0 && (bits[i] & 0x17fff) !== 0;
    out.writeUInt16LE(((bits[i] >>> 16) + (up ? 1 : 0)) & 0xffff, i * 2);
  }
  return out;
}

function toHalf(x) {
  const f = new Float32Array([x]);
  const b = new Uint32Array(f.buffer)[0];
  const e = ((b >>> 23) & 255) - 112;
  if (x === 0 || e < -10) return 0;
  if (e >= 31) throw new Error('Weight out of range');
  const m = (b & 0x7fffff) | 0x800000;
  const shift = e > 0 ? 13 : 14 - e;
  const rounded = (m + (1 << (shift - 1))) >>> shift;
  return e > 0 ? ((e - 1) << 10) + rounded : rounded;
}

/** ggml's Q8_0: blocks of 32 values, each with a half precision scale in front. */
function toQ8(values) {
  const out = Buffer.alloc((values.length / 32) * 34);
  for (let i = 0, at = 0; i < values.length; i += 32, at += 34) {
    let max = 0;
    for (let j = 0; j < 32; j++) max = Math.max(max, Math.abs(values[i + j]));
    const scale = max / 127;
    out.writeUInt16LE(toHalf(scale), at);
    for (let j = 0; j < 32; j++) out.writeInt8(scale ? Math.round(values[i + j] / scale) : 0, at + 2 + j);
  }
  return out;
}

function gguf(tensors) {
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
  const pad = (n) => Buffer.alloc((32 - (n % 32)) % 32);
  const head = [Buffer.from('GGUF'), u32(3), u64(tensors.length), u64(0)];
  const body = [];
  let at = 0;
  for (const { name, shape, type, data } of tensors) {
    head.push(u64(Buffer.byteLength(name)), Buffer.from(name), u32(shape.length), ...[...shape].reverse().map(u64), u32(type), u64(at));
    const fill = pad(data.length);
    body.push(data, fill);
    at += data.length + fill.length;
  }
  const start = Buffer.concat(head);
  return Buffer.concat([start, pad(start.length), ...body]);
}

const shrink = (file) =>
  gguf(
    readTensors(file)
      .filter((t) => !CLONING.test(t.name))
      .map(({ name, shape, values }) =>
        LARGE.test(name) && shape.at(-1) % 32 === 0
          ? { name, shape, type: TYPE.Q8, data: toQ8(values) }
          : { name, shape, type: TYPE.BF16, data: toBf16(values) },
      ),
  );

// ---- files --------------------------------------------------------------------------------------------------------

async function get(url, sha256) {
  for (let attempt = 1; ; attempt++)
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(300_000) });
      if (!res.ok) throw new Error(`${res.status} for ${url}`);
      const data = Buffer.from(await res.arrayBuffer());
      const hash = createHash('sha256').update(data).digest('hex');
      if (hash !== sha256) throw new Error(`${url} has changed: ${hash}`);
      return data;
    } catch (e) {
      if (attempt === 3) throw e;
    }
}

async function save(url, data) {
  await writeFile(new URL(`${url.href}.part`), data);
  await rename(new URL(`${url.href}.part`), url);
  console.log(`${url.pathname.split('/public/')[1]}  ${(data.length / 1e6).toFixed(1)} MB`);
}

const exists = (url) => stat(url).then(() => true, () => false);

await mkdir(OUT, { recursive: true });
await writeFile(
  new URL('LICENSE.txt', OUT),
  `Speech models: Pocket TTS by Kyutai, https://huggingface.co/kyutai/pocket-tts, CC BY 4.0.
Changed: without the voice cloning part, weights stored with 8 and 16 bits.
Voices: speakers p229 (female) and p360 (male) of the CSTR VCTK Corpus, University of Edinburgh, CC BY 4.0,
https://datashare.ed.ac.uk/handle/10283/3443.
https://creativecommons.org/licenses/by/4.0/
`,
);
await Promise.all(
  Object.entries(MODELS).map(async ([language, { folder, files, config }]) => {
    const out = new URL(`${language}/`, OUT);
    await mkdir(out, { recursive: true });
    await writeFile(new URL('config.json', out), JSON.stringify(config));
    await Promise.all(
      Object.entries(files).map(async ([file, sha256]) => {
        const model = file === 'model.safetensors';
        const target = new URL(model ? 'model.gguf' : (NAMES[file] ?? file), out);
        if (await exists(target)) return;
        const data = await get(`${FROM}/${folder}/${file}`, sha256);
        await save(target, model ? shrink(data) : data);
      }),
    );
  }),
);

// The app shows how much there is to download; not every server tells.
const sizes = {};
for (const language of Object.keys(MODELS)) {
  sizes[language] = {};
  for (const file of ['model.gguf', 'tokenizer.json', 'config.json', 'female.safetensors', 'male.safetensors'])
    sizes[language][file] = (await stat(new URL(`${language}/${file}`, OUT))).size;
}
await writeFile(new URL('../src/speech/sizes.json', import.meta.url), `${JSON.stringify(sizes, null, 2)}\n`);
