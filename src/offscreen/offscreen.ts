/**
 * Offscreen document for saving large video files.
 *
 * Service workers cannot use URL.createObjectURL, and
 * chrome.runtime.sendMessage has a 64MiB limit per message.
 *
 * This offscreen document:
 * 1. Reads video segments from IndexedDB (written by the service worker)
 * 2. Creates a Blob from all segments in order
 * 3. Triggers chrome.downloads via an object URL
 *
 * IndexedDB is shared between the service worker and offscreen document
 * since both live in the same extension origin — no message passing needed
 * for the actual video data.
 */

const CHUNK_DB_NAME = 'VideoDownloaderChunks';
const CHUNK_STORE_NAME = 'segments';

function openChunkDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(CHUNK_DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(CHUNK_STORE_NAME)) {
        req.result.createObjectStore(CHUNK_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function readChunk(db: IDBDatabase, key: number): Promise<ArrayBuffer | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CHUNK_STORE_NAME, 'readonly');
    const req = tx.objectStore(CHUNK_STORE_NAME).get(key);
    req.onsuccess = () => resolve(req.result as ArrayBuffer | undefined);
    req.onerror = () => reject(req.error);
  });
}

function clearChunkDB(db: IDBDatabase): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CHUNK_STORE_NAME, 'readwrite');
    tx.objectStore(CHUNK_STORE_NAME).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'OFFSCREEN_SAVE_FROM_IDB') {
    handleSaveFromIDB(message.payload)
      .then((result) => sendResponse({ success: true, ...result }))
      .catch((err: unknown) => {
        console.error('[Offscreen] Save failed:', err);
        sendResponse({ success: false, error: String(err) });
      });
    return true; // Keep channel open for async response
  }
});

async function handleSaveFromIDB(payload: {
  indices: number[];
  filename: string;
  mimeType: string;
}): Promise<{ blobUrl: string; blobSizeMb: string }> {
  const { indices, mimeType } = payload;
  console.log('[Offscreen] Reading', indices.length, 'segments from IndexedDB...');

  const db = await openChunkDB();
  const parts: BlobPart[] = [];
  let loadedSize = 0;
  let emptyCount = 0;

  for (let i = 0; i < indices.length; i++) {
    const data = await readChunk(db, indices[i]);
    if (data && data.byteLength > 0) {
      parts.push(data);
      loadedSize += data.byteLength;
    } else {
      emptyCount++;
    }
    if ((i + 1) % 200 === 0) {
      console.log(`[Offscreen] Read ${i + 1}/${indices.length} (${(loadedSize / 1024 / 1024).toFixed(1)} MB)`);
    }
  }

  console.log(`[Offscreen] Loaded ${parts.length} segments (${emptyCount} empty), ${(loadedSize / 1024 / 1024).toFixed(1)} MB`);

  if (parts.length === 0) {
    db.close();
    throw new Error(`No segment data found in IndexedDB (requested ${indices.length} indices)`);
  }

  const blob = new Blob(parts, { type: mimeType || 'video/mp2t' });
  const blobUrl = URL.createObjectURL(blob);
  const blobSizeMb = (blob.size / 1024 / 1024).toFixed(1);
  console.log('[Offscreen] Blob created:', blobSizeMb, 'MB → returning URL to service worker');

  // Clean up blob URL after 10 minutes
  setTimeout(async () => {
    URL.revokeObjectURL(blobUrl);
    try { await clearChunkDB(db); } catch { /* ignore */ }
    db.close();
  }, 600_000);

  // Return blob URL — service worker will call chrome.downloads.download
  return { blobUrl, blobSizeMb };
}
