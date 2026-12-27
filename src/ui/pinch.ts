import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

/** Reports pinching on a trackpad, and turning the wheel with Ctrl or Cmd, instead of zooming the whole page. */
export function listenForPinch(host: HTMLElement, zoom: (e: MouseEvent, factor: number) => void): () => void {
  const tell = (e: MouseEvent, factor: number) => {
    e.preventDefault();
    e.stopPropagation();
    zoom(e, factor);
  };
  // Browsers report a pinch as a wheel with Ctrl; a real wheel with Ctrl comes in far larger steps.
  const wheel = (e: WheelEvent) =>
    (e.ctrlKey || e.metaKey) && tell(e, Math.exp(-Math.max(-20, Math.min(20, e.deltaY)) / 100));
  // Safari has events of its own, with the scale since the start.
  let last = 1;
  const start = (e: Event) => {
    e.preventDefault();
    last = 1;
  };
  const change = (e: Event) => {
    const { scale } = e as MouseEvent & { scale: number };
    tell(e as MouseEvent, scale / last);
    last = scale;
  };
  host.addEventListener('wheel', wheel, { capture: true, passive: false });
  // iPads send these for touch as well, where a finger already draws or drags.
  const safari = 'GestureEvent' in window && !navigator.maxTouchPoints;
  if (safari) {
    host.addEventListener('gesturestart', start);
    host.addEventListener('gesturechange', change);
  }
  return () => {
    host.removeEventListener('wheel', wheel, true);
    host.removeEventListener('gesturestart', start);
    host.removeEventListener('gesturechange', change);
  };
}

/** Zooms the only child of a scrolling box. The point under the pointer stays, with the buttons the middle. */
export function usePinchZoom(
  box: RefObject<HTMLElement | null>,
  zoom: number,
  setZoom: (z: number) => void,
  [min, max]: readonly [number, number],
): void {
  const now = useRef(zoom);
  const point = useRef<{ x: number; y: number } | null>(null);
  /** Where the content was before. */
  const seen = useRef<DOMRect | null>(null);
  const content = () => box.current?.firstElementChild?.getBoundingClientRect() ?? null;
  useEffect(
    () =>
      listenForPinch(box.current!, (e, factor) => {
        const next = Math.max(min, Math.min(max, now.current * factor));
        if (next === now.current) return;
        now.current = next;
        point.current = { x: e.clientX, y: e.clientY };
        setZoom(next);
      }),
    [],
  );
  useLayoutEffect(() => {
    now.current = zoom;
    const el = box.current!;
    const [old, fresh] = [seen.current, content()];
    if (old?.width && fresh) {
      const frame = el.getBoundingClientRect();
      const p = point.current ?? { x: frame.left + frame.width / 2, y: frame.top + frame.height / 2 };
      el.scrollLeft += fresh.left + ((p.x - old.left) / old.width) * fresh.width - p.x;
      el.scrollTop += fresh.top + ((p.y - old.top) / old.height) * fresh.height - p.y;
    }
    point.current = null;
    seen.current = content();
  }, [zoom]);
  // The content may appear or change without a zoom.
  useEffect(() => {
    seen.current = content();
  });
  useEffect(() => {
    const el = box.current!;
    const look = () => (seen.current = content());
    el.addEventListener('scroll', look);
    const watch = new ResizeObserver(look);
    watch.observe(el);
    return () => {
      el.removeEventListener('scroll', look);
      watch.disconnect();
    };
  }, []);
}
