/**
 * Offscreen document for saving large video files.
 *
 * Service workers cannot use URL.createObjectURL, and base64 encoding
 * crashes on files > 500MB. This offscreen document:
 * 1. Receives chunk batches from the service worker via messages
 * 2. Accumulates them in memory
 * 3. Creates a Blob + object URL and triggers chrome.downloads
 */

const pendingChunks: Uint8Array[] = [];

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'OFFSCREEN_ADD_CHUNKS') {
    // Receive a batch of chunks and accumulate
    const arrays: number[][] = message.payload.chunks;
    for (const arr of arrays) {
      pendingChunks.push(new Uint8Array(arr));
    }
    const totalMb = pendingChunks.reduce((s, c) => s + c.byteLength, 0) / 1024 / 1024;
    console.log('[Offscreen] Accumulated', pendingChunks.length, 'chunks (', totalMb.toFixed(1), 'MB)');
    sendResponse({ success: true });
    return true;
  }

  if (message.type === 'OFFSCREEN_SAVE') {
    const { filename, mimeType } = message.payload;
    console.log('[Offscreen] Saving', pendingChunks.length, 'chunks as', filename);

    // Create blob from all accumulated chunks
    const blob = new Blob(pendingChunks as unknown as BlobPart[], {
      type: mimeType || 'video/mp2t',
    });
    const url = URL.createObjectURL(blob);
    console.log('[Offscreen] Blob created:', (blob.size / 1024 / 1024).toFixed(1), 'MB');

    chrome.downloads.download({
      url,
      filename,
      saveAs: true,
    }).then(() => {
      console.log('[Offscreen] Download triggered!');
      setTimeout(() => {
        URL.revokeObjectURL(url);
        pendingChunks.length = 0;
      }, 600000);
      sendResponse({ success: true });
    }).catch((err: unknown) => {
      console.error('[Offscreen] Download failed:', err);
      URL.revokeObjectURL(url);
      pendingChunks.length = 0;
      sendResponse({ error: String(err) });
    });

    return true;
  }
});
