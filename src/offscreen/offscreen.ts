/**
 * Offscreen document for creating blob URLs and triggering downloads.
 * Service workers CANNOT use URL.createObjectURL — this document can.
 *
 * Protocol (via chrome.runtime port):
 *   Background → CHUNKS { data: number[][] }  (batches of segments)
 *   Offscreen  → CHUNK_ACK                    (ready for more)
 *   Background → FINALIZE { filename, mimeType }
 *   Offscreen  → DOWNLOAD_STARTED | ERROR
 */

const collectedChunks: Uint8Array[] = [];

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'download-stream') return;

  port.onMessage.addListener(async (msg) => {
    try {
      if (msg.type === 'CHUNKS') {
        // Receive chunk batch and convert back to Uint8Arrays
        for (const arr of msg.data) {
          collectedChunks.push(new Uint8Array(arr));
        }
        port.postMessage({ type: 'CHUNK_ACK' });

      } else if (msg.type === 'FINALIZE') {
        console.log('[Offscreen] Finalizing download:', collectedChunks.length, 'chunks');

        // Create blob from all collected chunks
        const blob = new Blob(collectedChunks as unknown as BlobPart[], {
          type: msg.mimeType || 'video/mp2t',
        });
        const url = URL.createObjectURL(blob);

        console.log('[Offscreen] Blob created:', (blob.size / 1024 / 1024).toFixed(1), 'MB');

        // Trigger download
        await chrome.downloads.download({
          url,
          filename: msg.filename,
          saveAs: true,
        });

        port.postMessage({ type: 'DOWNLOAD_STARTED' });

        // Clean up after download starts (delay to let browser grab the blob)
        setTimeout(() => {
          URL.revokeObjectURL(url);
          collectedChunks.length = 0;
        }, 600000); // 10 min
      }
    } catch (err) {
      port.postMessage({ type: 'ERROR', error: String(err) });
    }
  });

  // Signal ready
  port.postMessage({ type: 'READY' });
});
