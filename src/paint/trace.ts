import { resizeSvg } from '../ui/files';
import { toVector } from './BitmapEditor';
import type { Picture } from './shared';
// Part of the bundle, so it also works offline.
import TraceWorker from './trace.worker?worker&inline';

const SVG = 'http://www.w3.org/2000/svg';

async function pixels(url: string): Promise<ImageData> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/** In the background, as a large picture takes many seconds. */
const run = (image: ImageData, signal: AbortSignal): Promise<string> =>
  new Promise<string>((done, fail) => {
    signal.throwIfAborted();
    const worker = new TraceWorker();
    const end = () => worker.terminate();
    signal.addEventListener('abort', () => {
      end();
      fail(signal.reason);
    });
    worker.onmessage = (e: MessageEvent<string>) => {
      end();
      done(e.data);
    };
    worker.onerror = (e) => {
      end();
      fail(new Error(e.message));
    };
    worker.postMessage(image);
  });

/** Traces a bitmap into shapes that can be edited one by one. */
export async function traceBitmap(c: Picture, signal: AbortSignal): Promise<Picture> {
  const image = await pixels(c.data);
  const doc = new DOMParser().parseFromString(await run(image, signal), 'image/svg+xml');
  const root = doc.documentElement;
  // Nothing but faint colours: keep the picture as it is, inside a drawing.
  if (!root.querySelector('path')) return toVector(c);
  // A thin line of the same colour lies under the edges of its neighbours; it has to move along with its shape.
  for (const line of root.querySelectorAll('path[fill="none"]')) {
    const shape = line.previousElementSibling!;
    const group = doc.createElementNS(SVG, 'g');
    shape.replaceWith(group);
    group.append(shape, line);
  }
  root.setAttribute('preserveAspectRatio', 'none');
  const { width, height } = c;
  const svg = new XMLSerializer().serializeToString(root);
  return { ...c, format: 'svg', data: resizeSvg({ data: svg, width, height }, width, height) };
}
