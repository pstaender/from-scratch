import { create } from 'zustand';
import type { ProcDef } from '../model/types';
import type { Picture } from '../paint/shared';

export type Dialog =
  | { kind: 'text'; title: string; label: string; value: string; done: (v: string | null) => void }
  | { kind: 'data'; what: 'variables' | 'lists' }
  | { kind: 'proc'; proc: ProcDef | null }
  | { kind: 'new' }
  | { kind: 'settings' }
  | { kind: 'color' }
  | {
      kind: 'bitmap';
      drawing: Picture;
      /** The drawing as a bitmap of the usual resolution. */
      picture: Picture;
      /** Whether there are more drawings to convert. */
      more: boolean;
      done: (make: (drawing: Picture, picture: Picture) => Promise<Picture>, all: boolean) => void;
    }
  | {
      kind: 'pixels';
      title: string;
      hint?: string;
      sizes: [number, number][];
      value: [number, number];
      canScale?: boolean;
      done: (size: [number, number], scale: boolean) => void;
    }
  | { kind: 'busy'; title: string; cancel: () => void }
  | { kind: 'adjust'; id: string }
  | { kind: 'export' }
  | { kind: 'projects' }
  | { kind: 'library'; what: 'sprites' | 'costumes' | 'sounds' }
  | { kind: 'warnings'; title: string; lines: string[] };

export const useDialog = create<{ dialog: Dialog | null }>(() => ({ dialog: null }));
export const openDialog = (dialog: Dialog): void => useDialog.setState({ dialog });
export const closeDialog = (): void => useDialog.setState({ dialog: null });

/** Resolves to null when cancelled. */
export const askText = (title: string, label: string, value: string): Promise<string | null> =>
  new Promise((done) => openDialog({ kind: 'text', title, label, value, done }));
