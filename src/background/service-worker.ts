import {
  MessageType,
  VideoSourceType,
  VideoFormat,
  DownloadStatus,
  VIDEO_CONTENT_TYPES,
  STREAM_CONTENT_TYPES,
  VIDEO_URL_PATTERNS,
  MIN_VIDEO_SIZE,
  type DetectedVideo,
  type ExtensionMessage,
  type VideoDetectedMessage,
  type GetVideosMessage,
  type DownloadVideoMessage,
  type DownloadAllMessage,
  type DownloadProgress,
} from '../types/index';

// ─── State Management ────────────────────────────────────────────────────────

async function getVideosForTab(tabId: number): Promise<DetectedVideo[]> {
  const key = `tab_${tabId}`;
  const result = await chrome.storage.session.get(key);
  return (result[key] as DetectedVideo[]) ?? [];
}

async function saveVideosForTab(tabId: number, videos: DetectedVideo[]): Promise<void> {
  const key = `tab_${tabId}`;
  await chrome.storage.session.set({ [key]: videos });
}

async function addVideoForTab(tabId: number, video: DetectedVideo): Promise<void> {
  const videos = await getVideosForTab(tabId);

  // Deduplicate by normalized URL
  const normalizedUrl = normalizeUrl(video.url);
  const exists = videos.some(v => normalizeUrl(v.url) === normalizedUrl);
  if (exists) return;

  videos.push(video);
  await saveVideosForTab(tabId, videos);
  await updateBadge(tabId, videos.length);
}

function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    // Remove common cache-busting / auth params for dedup
    u.searchParams.delete('_');
    u.searchParams.delete('t');
    u.searchParams.delete('token');
    u.searchParams.delete('expire');
    u.searchParams.delete('hash');
    return u.origin + u.pathname;
  } catch {
    return url;
  }
}

// ─── Badge ───────────────────────────────────────────────────────────────────

async function updateBadge(tabId: number, count: number): Promise<void> {
  try {
    await chrome.action.setBadgeText({
      text: count > 0 ? String(count) : '',
      tabId,
    });
    await chrome.action.setBadgeBackgroundColor({
      color: '#E53935',
      tabId,
    });
  } catch {
    // Tab may no longer exist
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ─── IndexedDB for large file transfer to offscreen document ─────────────────
// Service workers can't use URL.createObjectURL and chrome.runtime.sendMessage
// has a 64MiB limit. IndexedDB is shared between SW and offscreen document,
// so we store segments there and let the offscreen doc read + save them.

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

function storeChunk(db: IDBDatabase, key: number, data: ArrayBuffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CHUNK_STORE_NAME, 'readwrite');
    tx.objectStore(CHUNK_STORE_NAME).put(data, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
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

function broadcastProgress(progress: DownloadProgress): void {
  chrome.runtime.sendMessage({
    type: MessageType.DOWNLOAD_PROGRESS,
    payload: progress,
  }).catch(() => {}); // Popup may not be open
}

function broadcastComplete(videoId: string): void {
  chrome.runtime.sendMessage({
    type: MessageType.DOWNLOAD_COMPLETE,
    payload: { videoId },
  }).catch(() => {});
}

function broadcastError(videoId: string, error: string): void {
  chrome.runtime.sendMessage({
    type: MessageType.DOWNLOAD_ERROR,
    payload: { videoId, error },
  }).catch(() => {});
}

// ─── URL Analysis ────────────────────────────────────────────────────────────

function detectFormatFromUrl(url: string): VideoFormat {
  const lowerUrl = url.toLowerCase();
  if (lowerUrl.includes('.m3u8')) return VideoFormat.M3U8;
  if (lowerUrl.includes('.mpd')) return VideoFormat.MPD;
  if (lowerUrl.includes('.mp4')) return VideoFormat.MP4;
  if (lowerUrl.includes('.webm')) return VideoFormat.WEBM;
  if (lowerUrl.includes('.ogg')) return VideoFormat.OGG;
  if (lowerUrl.includes('.ts') && !lowerUrl.includes('.tsx') && !lowerUrl.includes('.typescript')) {
    return VideoFormat.TS;
  }
  return VideoFormat.UNKNOWN;
}

function detectSourceType(url: string, contentType?: string): VideoSourceType {
  if (url.startsWith('blob:')) return VideoSourceType.BLOB;

  const ct = contentType?.toLowerCase() ?? '';
  if (ct.includes('mpegurl') || url.includes('.m3u8')) return VideoSourceType.HLS;
  if (ct.includes('dash') || url.includes('.mpd')) return VideoSourceType.DASH;
  if (VIDEO_CONTENT_TYPES.some(t => ct.includes(t)) || VIDEO_URL_PATTERNS.some(p => p.test(url))) {
    return VideoSourceType.DIRECT;
  }
  return VideoSourceType.DIRECT;
}

function isVideoContentType(contentType: string): boolean {
  const ct = contentType.toLowerCase();
  return (
    VIDEO_CONTENT_TYPES.some(t => ct.includes(t)) ||
    STREAM_CONTENT_TYPES.some(t => ct.includes(t))
  );
}

function isVideoUrl(url: string): boolean {
  return VIDEO_URL_PATTERNS.some(pattern => pattern.test(url));
}

function extractFilename(url: string): string {
  try {
    const pathname = new URL(url).pathname;
    const segments = pathname.split('/');
    const last = segments[segments.length - 1];
    if (last && last.includes('.')) {
      return decodeURIComponent(last);
    }
  } catch {
    // ignore
  }
  return 'video';
}

function generateVideoId(): string {
  return `vid_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
}

// ─── Network Request Interception ────────────────────────────────────────────

chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.tabId < 0) return; // Not associated with a tab

    const contentTypeHeader = details.responseHeaders?.find(
      h => h.name.toLowerCase() === 'content-type'
    );
    const contentType = contentTypeHeader?.value ?? '';

    const contentLengthHeader = details.responseHeaders?.find(
      h => h.name.toLowerCase() === 'content-length'
    );
    const contentLength = contentLengthHeader?.value ? parseInt(contentLengthHeader.value, 10) : undefined;

    // Filter small files (tracking pixels, etc.)
    if (contentLength !== undefined && contentLength < MIN_VIDEO_SIZE) return;

    const isVideoByContentType = isVideoContentType(contentType);
    const isVideoByUrl = isVideoUrl(details.url);

    if (!isVideoByContentType && !isVideoByUrl) return;

    console.log('[VideoDownloader] 🎬 Network video detected:', {
      url: details.url.substring(0, 120),
      contentType,
      contentLength,
      tabId: details.tabId,
      frameId: details.frameId,
    });

    // Filter out .ts files that are TypeScript (not MPEG-TS segments)
    if (details.url.includes('.ts') && !contentType.includes('video') && !contentType.includes('MP2T')) {
      // If we can't confirm it's a video .ts, check URL context
      if (details.url.includes('.tsx') || details.url.includes('typescript') || details.url.includes('/src/')) {
        return;
      }
    }

    const sourceType = detectSourceType(details.url, contentType);
    const format = detectFormatFromUrl(details.url);

    // Skip individual TS segments — we'll detect the master m3u8 instead
    if (format === VideoFormat.TS) return;

    const video: DetectedVideo = {
      id: generateVideoId(),
      url: details.url,
      title: extractFilename(details.url),
      sourceType,
      format,
      fileSize: contentLength,
      tabId: details.tabId,
      timestamp: Date.now(),
      pageUrl: details.url,
    };

    addVideoForTab(details.tabId, video).catch(console.error);
  },
  { urls: ['<all_urls>'] },
  ['responseHeaders']
);

// Also intercept on request to catch URL patterns before response
chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (details.tabId < 0) return;

    // Specifically watch for m3u8 and mpd requests
    const url = details.url.toLowerCase();
    if (!url.includes('.m3u8') && !url.includes('.mpd')) return;

    console.log('[VideoDownloader] 🎬 Stream URL detected (onBeforeRequest):', {
      url: details.url.substring(0, 120),
      tabId: details.tabId,
      frameId: details.frameId,
    });

    const sourceType = url.includes('.m3u8') ? VideoSourceType.HLS : VideoSourceType.DASH;
    const format = url.includes('.m3u8') ? VideoFormat.M3U8 : VideoFormat.MPD;

    const video: DetectedVideo = {
      id: generateVideoId(),
      url: details.url,
      title: extractFilename(details.url),
      sourceType,
      format,
      tabId: details.tabId,
      timestamp: Date.now(),
      pageUrl: details.url,
    };

    addVideoForTab(details.tabId, video).catch(console.error);
  },
  { urls: ['<all_urls>'] }
);

// ─── Message Handling ────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener(
  (message: ExtensionMessage, sender, sendResponse) => {
    handleMessage(message, sender)
      .then(sendResponse)
      .catch(err => {
        console.error('[VideoDownloader] Message handler error:', err);
        sendResponse({ error: String(err) });
      });
    return true; // Keep channel open for async response
  }
);

async function handleMessage(
  message: ExtensionMessage,
  sender: chrome.runtime.MessageSender
): Promise<unknown> {
  switch (message.type) {
    case MessageType.VIDEO_DETECTED: {
      const msg = message as VideoDetectedMessage;
      const tabId = sender.tab?.id ?? msg.payload.tabId;
      if (tabId === undefined) return { success: false };
      await addVideoForTab(tabId, { ...msg.payload, tabId });
      return { success: true };
    }

    case MessageType.GET_VIDEOS: {
      const msg = message as GetVideosMessage;
      const tabId = sender.tab?.id ?? msg.payload.tabId;
      const videos = await getVideosForTab(tabId);
      console.log('[VideoDownloader] GET_VIDEOS for tab', tabId, '→', videos.length, 'videos');
      return videos;
    }

    case MessageType.DOWNLOAD_VIDEO: {
      const msg = message as DownloadVideoMessage;
      const videos = await getVideosForTab(msg.payload.tabId);
      const video = videos.find(v => v.id === msg.payload.videoId);
      if (!video) return { success: false, error: 'Video not found' };
      await downloadVideo(video);
      return { success: true };
    }

    case MessageType.DOWNLOAD_VIDEO_QUICK: {
      const msg = message as DownloadVideoMessage;
      const videos = await getVideosForTab(msg.payload.tabId);
      const video = videos.find(v => v.id === msg.payload.videoId);
      if (!video) return { success: false, error: 'Video not found' };
      await quickDownloadVideo(video);
      return { success: true };
    }

    case MessageType.DOWNLOAD_ALL: {
      const msg = message as DownloadAllMessage;
      const videos = await getVideosForTab(msg.payload.tabId);
      for (const video of videos) {
        await downloadVideo(video);
      }
      return { success: true, count: videos.length };
    }

    case MessageType.PAGE_UNLOAD: {
      const tabId = sender.tab?.id;
      if (tabId !== undefined) {
        await saveVideosForTab(tabId, []);
        await updateBadge(tabId, 0);
      }
      return { success: true };
    }

    default:
      return { success: false, error: 'Unknown message type' };
  }
}

// ─── Download ────────────────────────────────────────────────────────────────

async function downloadVideo(video: DetectedVideo): Promise<void> {
  // Strip file extension from title to avoid double-extensions
  const rawTitle = (video.title || 'video').replace(/\.(mp4|webm|ogg|m3u8|mpd|ts|m4s|html?)$/i, '');
  const filename = sanitizeFilename(rawTitle);

  broadcastProgress({
    videoId: video.id, status: DownloadStatus.STARTING,
    percent: 0, downloaded: 0, total: 0, failed: 0,
  });

  try {
    if (video.sourceType === VideoSourceType.HLS) {
      await downloadHlsVideo(video, filename);
    } else if (video.sourceType === VideoSourceType.BLOB) {
      await downloadBlobVideo(video, filename);
    } else if (video.sourceType === VideoSourceType.EMBEDDED) {
      console.log('[VideoDownloader] Embedded video — opening URL:', video.url);
      await chrome.tabs.create({ url: video.url });
      broadcastError(video.id, 'Opened in new tab — use the site\'s own download option');
      return;
    } else {
      const extension = getFileExtension(video.format);
      await chrome.downloads.download({
        url: video.url,
        filename: `${filename}.${extension}`,
        saveAs: true,
      });
    }
    broadcastComplete(video.id);
  } catch (err) {
    console.error('[VideoDownloader] Download failed:', err, video.url);
    broadcastError(video.id, String(err));
  }
}

/**
 * Quick download — saves the m3u8 playlist file directly.
 * Small file (few KB), plays in VLC while online (streams from server).
 * Not a permanent offline download.
 */
async function quickDownloadVideo(video: DetectedVideo): Promise<void> {
  const rawTitle = (video.title || 'video').replace(/\.(mp4|webm|ogg|m3u8|mpd|ts|m4s|html?)$/i, '');
  const filename = sanitizeFilename(rawTitle);

  try {
    if (video.sourceType === VideoSourceType.HLS) {
      // For HLS master playlists, resolve to the best variant playlist first
      const referer = getRefererForUrl(video.url);
      const response = await fetchWithHeaders(video.url, referer);
      const content = await response.text();

      if (content.includes('#EXT-X-STREAM-INF:')) {
        // Master playlist — get the best variant URL
        const variants = parseHlsVariants(content, video.url);
        if (variants.length > 0) {
          await chrome.downloads.download({
            url: variants[0].url,
            filename: `${filename}.m3u8`,
            saveAs: true,
          });
          broadcastComplete(video.id);
          return;
        }
      }
    }

    // For everything else, just save the URL directly
    const ext = video.sourceType === VideoSourceType.HLS ? 'm3u8' : getFileExtension(video.format);
    await chrome.downloads.download({
      url: video.url,
      filename: `${filename}.${ext}`,
      saveAs: true,
    });
    broadcastComplete(video.id);
  } catch (err) {
    console.error('[VideoDownloader] Quick download failed:', err);
    broadcastError(video.id, String(err));
  }
}

/**
 * Extract the Referer origin from an m3u8 URL for CDN auth headers.
 */
function getRefererForUrl(url: string): string {
  try {
    const u = new URL(url);
    return u.origin;
  } catch {
    return '';
  }
}

async function fetchWithHeaders(url: string, referer?: string): Promise<Response> {
  const headers: Record<string, string> = {
    'Accept': '*/*',
  };
  if (referer) {
    headers['Referer'] = referer;
    headers['Origin'] = new URL(referer).origin;
  }
  return fetch(url, { headers, credentials: 'omit' });
}

async function downloadHlsVideo(video: DetectedVideo, filename: string): Promise<void> {
  console.log('[VideoDownloader] HLS download starting:', video.url);
  const referer = getRefererForUrl(video.url);

  broadcastProgress({
    videoId: video.id, status: DownloadStatus.FETCHING_PLAYLIST,
    percent: 0, downloaded: 0, total: 0, failed: 0,
  });

  try {
    const response = await fetchWithHeaders(video.url, referer);
    if (!response.ok) {
      console.error('[VideoDownloader] Failed to fetch m3u8:', response.status, response.statusText);
      throw new Error(`Fetch failed: ${response.status}`);
    }
    const content = await response.text();
    console.log('[VideoDownloader] m3u8 content length:', content.length, 'chars');

    if (content.includes('#EXT-X-STREAM-INF:')) {
      // Master playlist — pick best quality variant
      const variants = parseHlsVariants(content, video.url);
      if (variants.length === 0) {
        console.error('[VideoDownloader] No variants in master playlist');
        throw new Error('No variants');
      }

      const bestVariant = variants[0];
      console.log('[VideoDownloader] Best variant:', bestVariant.bandwidth, bestVariant.resolution, bestVariant.url.substring(0, 80));

      await downloadHlsSegments(bestVariant.url, filename, referer, video.id);
    } else if (content.includes('#EXTINF:')) {
      // Media playlist — download segments
      await downloadHlsSegments(video.url, filename, referer, video.id);
    } else {
      console.error('[VideoDownloader] Unknown m3u8 format');
      throw new Error('Unknown m3u8 format');
    }
  } catch (err) {
    console.error('[VideoDownloader] HLS download error:', err);
    // Fallback: save the m3u8 URL to clipboard-friendly download
    await chrome.downloads.download({
      url: video.url,
      filename: `${filename}.m3u8`,
      saveAs: true,
    });
  }
}

function parseHlsVariants(content: string, baseUrl: string): Array<{ url: string; bandwidth: number; resolution?: string }> {
  const variants: Array<{ url: string; bandwidth: number; resolution?: string }> = [];
  const lines = content.split('\n').map(l => l.trim()).filter(l => l.length > 0);

  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('#EXT-X-STREAM-INF:')) {
      const attrs = lines[i].substring('#EXT-X-STREAM-INF:'.length);
      const bandwidthMatch = attrs.match(/BANDWIDTH=(\d+)/);
      const resolutionMatch = attrs.match(/RESOLUTION=(\S+)/);
      const nextLine = lines[i + 1];

      if (nextLine && !nextLine.startsWith('#')) {
        const url = nextLine.startsWith('http') ? nextLine : new URL(nextLine, baseUrl).href;
        variants.push({
          url,
          bandwidth: bandwidthMatch ? parseInt(bandwidthMatch[1], 10) : 0,
          resolution: resolutionMatch ? resolutionMatch[1] : undefined,
        });
        i++;
      }
    }
  }

  return variants.sort((a, b) => b.bandwidth - a.bandwidth);
}

async function downloadHlsSegments(playlistUrl: string, filename: string, referer: string, videoId: string): Promise<void> {
  console.log('[VideoDownloader] Downloading segments from:', playlistUrl.substring(0, 80));

  const response = await fetchWithHeaders(playlistUrl, referer);
  if (!response.ok) {
    throw new Error(`Playlist fetch failed: ${response.status}`);
  }
  const content = await response.text();

  // Extract segment URLs
  const lines = content.split('\n').map(l => l.trim());
  const segmentUrls: string[] = [];

  for (const line of lines) {
    if (line.length === 0 || line.startsWith('#')) continue;
    const segUrl = line.startsWith('http') ? line : new URL(line, playlistUrl).href;
    segmentUrls.push(segUrl);
  }

  if (segmentUrls.length === 0) {
    throw new Error('No segments in playlist');
  }

  console.log('[VideoDownloader] Found', segmentUrls.length, 'segments. First:', segmentUrls[0].substring(0, 80));

  broadcastProgress({
    videoId, status: DownloadStatus.DOWNLOADING_SEGMENTS,
    percent: 0, downloaded: 0, total: segmentUrls.length, failed: 0,
  });

  // Download segments with retry + backoff to avoid 429 rate limiting.
  // Each segment is stored in IndexedDB immediately after download to:
  //   1. Reduce memory pressure (no giant in-memory array)
  //   2. Transfer data to offscreen doc without 64MiB sendMessage limit
  const BATCH_SIZE = 2;
  const MAX_RETRIES = 4;
  let completed = 0;
  let failed = 0;
  let totalSize = 0;
  const validIndices: number[] = [];

  const db = await openChunkDB();
  await clearChunkDB(db);

  async function downloadSegment(index: number): Promise<void> {
    const url = segmentUrls[index];

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      try {
        const resp = await fetchWithHeaders(url, referer);

        if (resp.status === 429) {
          const delay = Math.pow(2, attempt + 1) * 1000;
          console.warn(`[VideoDownloader] Segment ${index} rate limited (429). Waiting ${delay / 1000}s...`);
          await sleep(delay);
          continue;
        }

        if (!resp.ok) {
          console.warn(`[VideoDownloader] Segment ${index} failed: ${resp.status}`);
          if (attempt < MAX_RETRIES) {
            await sleep(1000 * (attempt + 1));
            continue;
          }
          failed++;
          return;
        }

        const data = await resp.arrayBuffer();
        await storeChunk(db, index, data);
        validIndices.push(index);
        totalSize += data.byteLength;
        completed++;

        if (completed % 10 === 0 || completed === segmentUrls.length) {
          const pct = Math.round((completed / segmentUrls.length) * 100);
          broadcastProgress({
            videoId, status: DownloadStatus.DOWNLOADING_SEGMENTS,
            percent: pct, downloaded: completed, total: segmentUrls.length, failed,
            sizeMb: Math.round(totalSize / 1024 / 1024 * 10) / 10,
          });
        }
        return;
      } catch (err) {
        if (attempt < MAX_RETRIES) {
          await sleep(1000 * (attempt + 1));
          continue;
        }
        console.warn(`[VideoDownloader] Segment ${index} error after ${MAX_RETRIES} retries:`, err);
        failed++;
      }
    }
  }

  for (let i = 0; i < segmentUrls.length; i += BATCH_SIZE) {
    const batch = [];
    for (let j = i; j < Math.min(i + BATCH_SIZE, segmentUrls.length); j++) {
      batch.push(downloadSegment(j));
    }
    await Promise.all(batch);
    if (i + BATCH_SIZE < segmentUrls.length) {
      await sleep(100);
    }
  }

  if (validIndices.length === 0) {
    db.close();
    throw new Error(`All ${segmentUrls.length} segments failed to download`);
  }

  validIndices.sort((a, b) => a - b);
  const successRate = Math.round((validIndices.length / segmentUrls.length) * 100);
  console.log(`[VideoDownloader] Downloaded ${validIndices.length}/${segmentUrls.length} (${successRate}%). Total: ${(totalSize / 1024 / 1024).toFixed(1)} MB`);

  if (successRate < 80) {
    console.warn('[VideoDownloader] Warning: Only got', successRate + '% of segments.');
  }

  broadcastProgress({
    videoId, status: DownloadStatus.SAVING,
    percent: 98, downloaded: validIndices.length, total: segmentUrls.length, failed,
    sizeMb: Math.round(totalSize / 1024 / 1024 * 10) / 10,
  });

  // Offscreen document reads segments directly from IndexedDB — no message size limits
  await saveViaOffscreen(validIndices, `${filename}.ts`, 'video/mp2t');
  db.close();
  console.log('[VideoDownloader] Download initiated!');
}

async function ensureOffscreenDocument(): Promise<void> {
  try {
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['BLOBS' as any],
      justification: 'Creating blob URL for large video download',
    });
  } catch {
    // Already exists
  }
}

async function saveViaOffscreen(
  validIndices: number[],
  filename: string,
  mimeType: string,
): Promise<void> {
  await ensureOffscreenDocument();

  // Offscreen document reads segments from IndexedDB, creates Blob + URL,
  // and returns the blob URL. We call chrome.downloads here (service worker
  // has the downloads API; offscreen documents do not).
  console.log(`[VideoDownloader] Requesting offscreen blob: ${validIndices.length} segments → ${filename}`);
  const response = await chrome.runtime.sendMessage({
    type: 'OFFSCREEN_SAVE_FROM_IDB',
    payload: { indices: validIndices, filename, mimeType },
  });

  if (!response?.success || !response?.blobUrl) {
    throw new Error(response?.error ?? 'Offscreen document failed to create blob');
  }

  console.log(`[VideoDownloader] Got blob URL (${response.blobSizeMb} MB). Triggering download...`);
  await chrome.downloads.download({
    url: response.blobUrl,
    filename,
    saveAs: true,
  });
  console.log(`[VideoDownloader] Download triggered for: ${filename}`);
}

async function downloadBlobVideo(video: DetectedVideo, filename: string): Promise<void> {
  console.log('[VideoDownloader] Blob download for tab:', video.tabId);

  // Strategy: blob URLs are origin-scoped. The blob was created inside the iframe.
  // Our content script in the main page can't access it.
  // Best approach: fall back to downloading the HLS stream for this tab.
  const videos = await getVideosForTab(video.tabId);

  // Find the best HLS stream to download instead
  const hlsVideos = videos.filter(v => v.sourceType === VideoSourceType.HLS);
  if (hlsVideos.length > 0) {
    // Prefer the master.m3u8 (it has all quality variants)
    const master = hlsVideos.find(v => v.title.includes('master')) ?? hlsVideos[0];
    console.log('[VideoDownloader] Blob fallback → HLS download:', master.url.substring(0, 80));
    await downloadHlsVideo(master, filename);
    return;
  }

  // Try to capture from content script (works only if blob is in main frame)
  try {
    const response = await chrome.tabs.sendMessage(video.tabId, {
      type: MessageType.CAPTURE_BLOB,
      payload: { blobUrl: video.url },
    });

    if (response?.dataUrl) {
      await chrome.downloads.download({
        url: response.dataUrl,
        filename: `${filename}.mp4`,
        saveAs: true,
      });
      return;
    }
  } catch (err) {
    console.error('[VideoDownloader] Blob capture error:', err);
  }

  console.error('[VideoDownloader] Could not download blob — no fallback available');
  throw new Error('This video cannot be downloaded (no HLS stream found)');
}

function sanitizeFilename(name: string): string {
  return name
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^_|_$/g, '')
    .substring(0, 200);
}

function getFileExtension(format: VideoFormat): string {
  switch (format) {
    case VideoFormat.MP4: return 'mp4';
    case VideoFormat.WEBM: return 'webm';
    case VideoFormat.OGG: return 'ogg';
    case VideoFormat.M3U8: return 'm3u8';
    case VideoFormat.MPD: return 'mpd';
    case VideoFormat.TS: return 'ts';
    default: return 'mp4';
  }
}

// ─── Tab Lifecycle ───────────────────────────────────────────────────────────

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const key = `tab_${tabId}`;
  await chrome.storage.session.remove(key);
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (changeInfo.status === 'loading') {
    await saveVideosForTab(tabId, []);
    await updateBadge(tabId, 0);
  }
});

// ─── Startup ─────────────────────────────────────────────────────────────────

console.log('[VideoDownloader] Service worker started.');
