import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { ProjectState } from '../types/project';

interface PozosDB extends DBSchema {
  projects: {
    key: string;
    value: ProjectState;
  };
  blobs: {
    key: string;
    value: {
      id: string;
      blob: Blob;
      mimeType: string;
      createdAt: number;
    };
  };
}

const DB_NAME = 'pozos-pwa-db';
const DB_VERSION = 1;
export const DEFAULT_PROJECT_ID = 'default-project';

let dbPromise: Promise<IDBPDatabase<PozosDB>> | null = null;

function getDb(): Promise<IDBPDatabase<PozosDB>> {
  if (!dbPromise) {
    dbPromise = openDB<PozosDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('projects')) {
          db.createObjectStore('projects', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('blobs')) {
          db.createObjectStore('blobs', { keyPath: 'id' });
        }
      },
    });
  }
  return dbPromise;
}

export async function saveImageBlob(id: string, blob: Blob): Promise<void> {
  const db = await getDb();
  await db.put('blobs', {
    id,
    blob,
    mimeType: blob.type || 'image/jpeg',
    createdAt: Date.now(),
  });
}

export async function loadImageBlob(id: string): Promise<Blob | undefined> {
  const db = await getDb();
  const rec = await db.get('blobs', id);
  return rec?.blob;
}

export async function deleteImageBlob(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('blobs', id);
}

export async function saveProjectState(project: ProjectState): Promise<void> {
  const db = await getDb();
  await db.put('projects', project);
}

export async function loadProjectState(id = DEFAULT_PROJECT_ID): Promise<ProjectState | undefined> {
  const db = await getDb();
  return db.get('projects', id);
}

export async function clearAllData(): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['projects', 'blobs'], 'readwrite');
  await Promise.all([tx.objectStore('projects').clear(), tx.objectStore('blobs').clear()]);
  await tx.done;
}
