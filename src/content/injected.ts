/**
 * Injected script — runs in the PAGE context (not extension context).
 * This allows intercepting fetch/XHR calls made by page JavaScript,
 * which content scripts cannot see due to isolated worlds.
 *
 * Communication: postMessage → content script → background service worker
 */

(function () {
  const SOURCE = 'video-downloader-injected';

  const VIDEO_PATTERNS = [
    /\.mp4(\?|#|$)/i,
    /\.webm(\?|#|$)/i,
    /\.ogg(\?|#|$)/i,
    /\.m3u8(\?|#|$)/i,
    /\.mpd(\?|#|$)/i,
    /\.flv(\?|#|$)/i,
    /\.ts(\?|#|$)/i,
  ];

  const VIDEO_CONTENT_TYPES = [
    'video/',
    'application/vnd.apple.mpegurl',
    'application/x-mpegurl',
    'application/dash+xml',
  ];

  // Avoid intercepting tiny requests (tracking, etc.)
  const MIN_SIZE = 50 * 1024;

  function isVideoUrl(url: string): boolean {
    if (!url || url.startsWith('data:') || url.startsWith('blob:')) return false;
    return VIDEO_PATTERNS.some(p => p.test(url));
  }

  function notifyContentScript(url: string): void {
    window.postMessage({
      source: SOURCE,
      type: 'INJECTED_VIDEO_URL',
      payload: {
        url,
        pageUrl: window.location.href,
        title: document.title,
      },
    }, '*');
  }

  // ─── Intercept fetch ─────────────────────────────────────────────────────

  const originalFetch = window.fetch;
  window.fetch = async function (...args: Parameters<typeof fetch>): Promise<Response> {
    const response = await originalFetch.apply(this, args);

    try {
      const input = args[0];
      let url = '';
      if (typeof input === 'string') {
        url = input;
      } else if (input instanceof URL) {
        url = input.href;
      } else if (input instanceof Request) {
        url = input.url;
      }

      // Check URL pattern
      if (isVideoUrl(url)) {
        notifyContentScript(url);
      } else {
        // Check response content-type
        const contentType = response.headers.get('content-type') ?? '';
        if (VIDEO_CONTENT_TYPES.some(t => contentType.includes(t))) {
          notifyContentScript(url);
        }
      }
    } catch {
      // Silent fail — don't break page functionality
    }

    return response;
  };

  // ─── Intercept XMLHttpRequest ─────────────────────────────────────────────

  const originalXHROpen = XMLHttpRequest.prototype.open;
  const originalXHRSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (
    method: string,
    url: string | URL,
    ...rest: any[]
  ): void {
    (this as any).__videoDownloaderUrl = typeof url === 'string' ? url : url.toString();
    return originalXHROpen.apply(this, [method, url, ...rest] as any);
  };

  XMLHttpRequest.prototype.send = function (...args: any[]): void {
    this.addEventListener('load', function () {
      try {
        const url = (this as any).__videoDownloaderUrl;
        if (!url) return;

        if (isVideoUrl(url)) {
          notifyContentScript(url);
        } else {
          const contentType = this.getResponseHeader('content-type') ?? '';
          if (VIDEO_CONTENT_TYPES.some(t => contentType.includes(t))) {
            notifyContentScript(url);
          }
        }
      } catch {
        // Silent fail
      }
    });

    return originalXHRSend.apply(this, args as any);
  };

  // ─── Intercept Media Source Extensions ─────────────────────────────────────

  // Watch for URL.createObjectURL with MediaSource (blob URLs for video)
  const originalCreateObjectURL = URL.createObjectURL;
  URL.createObjectURL = function (obj: Blob | MediaSource): string {
    const url = originalCreateObjectURL.call(this, obj);

    if (obj instanceof MediaSource) {
      // MSE-based player detected — video is likely being streamed
      // We can't download MSE streams directly, but we track this
      // The actual downloadable URL should come from network interception
    }

    return url;
  };

  console.log('[VideoDownloader] Injected script loaded.');
})();
