// Capture persistence in the extension origin's IndexedDB (shared by the
// service worker, popup and side panel). chrome.storage.session has a 10 MB
// quota that whole-page captures can exceed; IndexedDB does not. Only small
// metadata is mirrored into chrome.storage.session to notify listeners.
import { isCapture } from "./messages";
import type { ElementCapture } from "./types";

const DB = "web-element-capture";
const STORE = "captures";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req.result as T);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  } finally {
    db.close();
  }
}

export interface CaptureMeta {
  id: string;
  capturedAt: string;
  bytes: number;
}

export const metaKey = (tabId: number) => `captureMeta:${tabId}`;

export async function putCapture(tabId: number, capture: ElementCapture): Promise<CaptureMeta> {
  await tx("readwrite", (s) => s.put(capture, tabId));
  return { id: capture.id, capturedAt: capture.capturedAt, bytes: JSON.stringify(capture).length };
}

export async function getStoredCapture(tabId: number): Promise<ElementCapture | null> {
  const v = await tx<unknown>("readonly", (s) => s.get(tabId));
  return isCapture(v) ? v : null;
}

export async function deleteCapture(tabId: number): Promise<void> {
  await tx("readwrite", (s) => s.delete(tabId));
}
