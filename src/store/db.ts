import { openDB, type DBSchema } from 'idb';
import type { Project } from '../model/types';

interface Schema extends DBSchema {
  projects: { key: string; value: Project };
  meta: { key: string; value: string };
}

const db = openDB<Schema>('from-scratch', 1, {
  upgrade(d) {
    d.createObjectStore('projects', { keyPath: 'id' });
    d.createObjectStore('meta');
  },
});

export const saveProject = async (p: Project): Promise<void> => void (await (await db).put('projects', p));
export const loadProject = async (id: string): Promise<Project | undefined> => (await db).get('projects', id);
export const deleteProject = async (id: string): Promise<void> => (await db).delete('projects', id);
export const listProjects = async (): Promise<Project[]> =>
  (await (await db).getAll('projects')).sort((a, b) => b.updatedAt - a.updatedAt);
export const storedIds = async (): Promise<string[]> => (await db).getAllKeys('projects');
export const getMeta = async (key: string): Promise<string | undefined> => (await db).get('meta', key);
export const setMeta = async (key: string, value: string): Promise<void> =>
  void (await (await db).put('meta', value, key));
