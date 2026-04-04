/**
 * Offscreen document for creating blob URLs from large video data.
 * Service workers can't reliably use URL.createObjectURL for large blobs,
 * but offscreen documents have full DOM access.
 */

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'CREATE_BLOB_DOWNLOAD') {
    handleBlobDownload(message.payload)
      .then(sendResponse)
      .catch(err => sendResponse({ error: String(err) }));
    return true;
  }
});

async function handleBlobDownload(payload: {
  chunks: number[][];
  mimeType: string;
  filename: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    // Reconstruct Uint8Arrays from serialized chunks
    const blobParts: BlobPart[] = payload.chunks.map(c => new Uint8Array(c) as unknown as BlobPart);
    const blob = new Blob(blobParts, { type: payload.mimeType || 'video/mp2t' });
    const url = URL.createObjectURL(blob);

    // Trigger download
    const downloadId = await chrome.downloads.download({
      url,
      filename: payload.filename,
      saveAs: true,
    });

    // Clean up after download completes or fails
    if (downloadId) {
      chrome.downloads.onChanged.addListener(function listener(delta) {
        if (delta.id === downloadId && delta.state?.current === 'complete') {
          URL.revokeObjectURL(url);
          chrome.downloads.onChanged.removeListener(listener);
        } else if (delta.id === downloadId && delta.state?.current === 'interrupted') {
          URL.revokeObjectURL(url);
          chrome.downloads.onChanged.removeListener(listener);
        }
      });
    }

    return { success: true };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}
