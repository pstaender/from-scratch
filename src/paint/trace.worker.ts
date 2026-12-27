import { classifyImage } from '../vendor/vector-krum/classify';
import { fromRgba8, premultiply } from '../vendor/vector-krum/image';
import { vectorize } from '../vendor/vector-krum/index';

/** Longer side of the picture that is traced. Photos fall apart into thousands of shapes when they are larger. */
const MAX_DRAWING = 960;
const MAX_PHOTO = 540;

self.onmessage = ({ data: { width, height, data } }: MessageEvent<ImageData>) => {
  const image = fromRgba8(width, height, data);
  const { type } = classifyImage(premultiply(image));
  const photo = type === 'photo';
  const { svg } = vectorize(image, {
    type,
    quality: photo ? 1 : 2,
    // Finding a small palette would drop colours of small details.
    palette: 'flexible',
    maxSide: photo ? MAX_PHOTO : MAX_DRAWING,
  });
  self.postMessage(svg);
};
