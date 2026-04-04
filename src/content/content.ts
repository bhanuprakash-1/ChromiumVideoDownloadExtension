import {
  MessageType,
  VideoSourceType,
  VideoFormat,
  INJECTED_MESSAGE_SOURCE,
  type DetectedVideo,
  type InjectedMessage,
} from '../types/index';

// ─── Inject Page-Context Script ──────────────────────────────────────────────

function injectPageScript(): void {
  try {
    const script = document.createElement('script');
    script.src = chrome.runtime.getURL('injected.js');
    script.onload = () => script.remove();
    (document.head || document.documentElement).appendChild(script);
  } catch (err) {
    console.error('[VideoDownloader] Failed to inject page script:', err);
  }
}

// Inject as early as possible
injectPageScript();

// ─── DOM Video Detection ─────────────────────────────────────────────────────

function scanForVideos(): void {
  // Direct <video> elements
  const videoElements = document.querySelectorAll('video');
  videoElements.forEach(processVideoElement);

  // <video> with <source> children
  const sourceElements = document.querySelectorAll('video source');
  sourceElements.forEach(el => {
    const source = el as HTMLSourceElement;
    if (source.src) {
      reportVideoUrl(source.src, source.type);
    }
  });

  // Embedded iframes (informational — can't extract from cross-origin)
  const iframes = document.querySelectorAll('iframe');
  iframes.forEach(processIframe);
}

function processVideoElement(video: HTMLVideoElement): void {
  // Check direct src
  if (video.src && !video.src.startsWith('blob:')) {
    reportVideoUrl(video.src);
  }

  // Check currentSrc (what's actually playing)
  if (video.currentSrc && video.currentSrc !== video.src && !video.currentSrc.startsWith('blob:')) {
    reportVideoUrl(video.currentSrc);
  }

  // Check source children
  const sources = video.querySelectorAll('source');
  sources.forEach(source => {
    if (source.src && !source.src.startsWith('blob:')) {
      reportVideoUrl(source.src, source.type);
    }
  });

  // For blob URLs, we rely on the injected script
  if (video.src?.startsWith('blob:') || video.currentSrc?.startsWith('blob:')) {
    // The injected script should have captured the original URL
    // We can still report the blob URL for awareness
    reportBlobVideo(video);
  }
}

function processIframe(iframe: HTMLIFrameElement): void {
  const src = iframe.src || iframe.getAttribute('data-src') || '';
  if (!src) return;

  const embeddedPatterns = [
    { pattern: /youtube\.com\/embed\/([^?&/]+)/, name: 'YouTube' },
    { pattern: /player\.vimeo\.com\/video\/([^?&/]+)/, name: 'Vimeo' },
    { pattern: /dailymotion\.com\/embed\/video\/([^?&/]+)/, name: 'Dailymotion' },
  ];

  for (const { pattern, name } of embeddedPatterns) {
    const match = src.match(pattern);
    if (match) {
      const videoId = match[1];
      const video: DetectedVideo = {
        id: `embedded_${name}_${videoId}_${Date.now()}`,
        url: src,
        title: `${name} Video (${videoId})`,
        sourceType: VideoSourceType.EMBEDDED,
        format: VideoFormat.UNKNOWN,
        tabId: -1, // Will be set by background
        timestamp: Date.now(),
        pageUrl: window.location.href,
      };
      chrome.runtime.sendMessage({
        type: MessageType.VIDEO_DETECTED,
        payload: video,
      }).catch(() => {}); // Extension context may be invalid
      break;
    }
  }
}

function reportVideoUrl(url: string, mimeType?: string): void {
  if (!url || url === 'about:blank') return;

  const format = detectFormat(url, mimeType);
  const sourceType = detectSourceType(url, mimeType);

  const video: DetectedVideo = {
    id: `dom_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
    url,
    title: extractTitle(url),
    sourceType,
    format,
    tabId: -1,
    timestamp: Date.now(),
    pageUrl: window.location.href,
  };

  chrome.runtime.sendMessage({
    type: MessageType.VIDEO_DETECTED,
    payload: video,
  }).catch(() => {});
}

function reportBlobVideo(video: HTMLVideoElement): void {
  const blobUrl = video.src || video.currentSrc;
  if (!blobUrl) return;

  const detectedVideo: DetectedVideo = {
    id: `blob_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
    url: blobUrl,
    title: document.title || 'Blob Video',
    sourceType: VideoSourceType.BLOB,
    format: VideoFormat.UNKNOWN,
    tabId: -1,
    timestamp: Date.now(),
    pageUrl: window.location.href,
    resolution: video.videoWidth && video.videoHeight
      ? `${video.videoWidth}x${video.videoHeight}`
      : undefined,
    duration: video.duration && isFinite(video.duration) ? video.duration : undefined,
  };

  chrome.runtime.sendMessage({
    type: MessageType.VIDEO_DETECTED,
    payload: detectedVideo,
  }).catch(() => {});
}

function detectFormat(url: string, mimeType?: string): VideoFormat {
  if (mimeType) {
    if (mimeType.includes('mp4')) return VideoFormat.MP4;
    if (mimeType.includes('webm')) return VideoFormat.WEBM;
    if (mimeType.includes('ogg')) return VideoFormat.OGG;
    if (mimeType.includes('mpegurl')) return VideoFormat.M3U8;
    if (mimeType.includes('dash')) return VideoFormat.MPD;
  }

  const lower = url.toLowerCase();
  if (lower.includes('.mp4')) return VideoFormat.MP4;
  if (lower.includes('.webm')) return VideoFormat.WEBM;
  if (lower.includes('.ogg')) return VideoFormat.OGG;
  if (lower.includes('.m3u8')) return VideoFormat.M3U8;
  if (lower.includes('.mpd')) return VideoFormat.MPD;
  return VideoFormat.UNKNOWN;
}

function detectSourceType(url: string, mimeType?: string): VideoSourceType {
  if (url.startsWith('blob:')) return VideoSourceType.BLOB;
  const lower = url.toLowerCase();
  const mime = mimeType?.toLowerCase() ?? '';
  if (lower.includes('.m3u8') || mime.includes('mpegurl')) return VideoSourceType.HLS;
  if (lower.includes('.mpd') || mime.includes('dash')) return VideoSourceType.DASH;
  return VideoSourceType.DIRECT;
}

function extractTitle(url: string): string {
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
  return document.title || 'Video';
}

// ─── MutationObserver for Dynamic Content ────────────────────────────────────

const observer = new MutationObserver((mutations) => {
  for (const mutation of mutations) {
    for (const node of Array.from(mutation.addedNodes)) {
      if (!(node instanceof HTMLElement)) continue;

      if (node instanceof HTMLVideoElement) {
        processVideoElement(node);
      }

      // Check for video elements added inside containers
      const nestedVideos = node.querySelectorAll?.('video');
      nestedVideos?.forEach(v => processVideoElement(v as HTMLVideoElement));

      // Check for iframes
      if (node instanceof HTMLIFrameElement) {
        processIframe(node);
      }
      const nestedIframes = node.querySelectorAll?.('iframe');
      nestedIframes?.forEach(f => processIframe(f as HTMLIFrameElement));
    }

    // Handle attribute changes on existing video elements
    if (mutation.type === 'attributes' && mutation.target instanceof HTMLVideoElement) {
      processVideoElement(mutation.target);
    }
  }
});

// ─── Listen for Injected Script Messages ─────────────────────────────────────

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  const data = event.data as InjectedMessage;
  if (data?.source !== INJECTED_MESSAGE_SOURCE) return;

  if (data.type === MessageType.INJECTED_VIDEO_URL) {
    reportVideoUrl(data.payload.url);
  }
});

// ─── Debug: Expose detected video query for testing ──────────────────────────

// Allows Playwright/testing to query detected videos via DOM
// Usage from page: window.postMessage({ source: 'video-downloader-query' }, '*')
// Response: window.__videoDownloaderResults will be set
window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  if (event.data?.source === 'video-downloader-query') {
    chrome.runtime.sendMessage({
      type: MessageType.GET_VIDEOS,
      payload: { tabId: -1 }, // Background will use sender.tab.id
    }).then(response => {
      // Write results to a DOM element for Playwright to read
      let el = document.getElementById('__video-downloader-debug');
      if (!el) {
        el = document.createElement('div');
        el.id = '__video-downloader-debug';
        el.style.display = 'none';
        document.body.appendChild(el);
      }
      el.setAttribute('data-videos', JSON.stringify(response ?? []));
      el.setAttribute('data-timestamp', String(Date.now()));
    }).catch(() => {});
  }
});

// ─── Blob Capture Handler ────────────────────────────────────────────────────

// Background service worker sends CAPTURE_BLOB when user tries to download a blob video.
// We read the blob data and return it as a data URL.
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === MessageType.CAPTURE_BLOB && message.payload?.blobUrl) {
    const blobUrl = message.payload.blobUrl;
    console.log('[VideoDownloader] Capturing blob:', blobUrl);

    fetch(blobUrl)
      .then(res => res.blob())
      .then(blob => {
        const reader = new FileReader();
        reader.onloadend = () => {
          sendResponse({ dataUrl: reader.result });
        };
        reader.onerror = () => {
          console.error('[VideoDownloader] Blob read error');
          sendResponse({ error: 'Failed to read blob' });
        };
        reader.readAsDataURL(blob);
      })
      .catch(err => {
        console.error('[VideoDownloader] Blob fetch error:', err);
        sendResponse({ error: String(err) });
      });

    return true; // Keep channel open for async response
  }
});

// ─── Initialization ──────────────────────────────────────────────────────────

function init(): void {
  // Initial scan when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      scanForVideos();
      startObserver();
    });
  } else {
    scanForVideos();
    startObserver();
  }

  // Also scan after full load (for lazy-loaded content)
  window.addEventListener('load', () => {
    setTimeout(scanForVideos, 1000);
    setTimeout(scanForVideos, 3000);
  });
}

function startObserver(): void {
  if (document.body) {
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'data-src'],
    });
  }
}

// Notify background on page unload
window.addEventListener('beforeunload', () => {
  chrome.runtime.sendMessage({ type: MessageType.PAGE_UNLOAD }).catch(() => {});
});

init();

console.log('[VideoDownloader] Content script loaded.');
