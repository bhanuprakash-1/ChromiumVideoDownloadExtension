---
name: video-detection
description: Patterns and techniques for detecting video streams in web pages — HTML5, HLS, DASH, and embedded players.
---
# Video Detection Skill

## Detection Layers

### Layer 1: Network Interception (Background Service Worker)
Detect videos by inspecting HTTP response headers and URL patterns.

**Content-Type Detection:**
- `video/mp4`, `video/webm`, `video/ogg` → Direct video files
- `application/vnd.apple.mpegurl`, `audio/mpegurl` → HLS streams
- `application/dash+xml` → DASH streams
- `video/MP2T` → MPEG-TS segments (HLS)

**URL Pattern Detection:**
- `*.m3u8*` → HLS manifest
- `*.mpd*` → DASH manifest
- `*.mp4*`, `*.webm*` → Direct video (but filter out tiny tracking pixels)
- `*.ts` in context of m3u8 → HLS segments

### Layer 2: DOM Scanning (Content Script)
Find video elements in the page DOM.

```typescript
// Direct video elements
document.querySelectorAll('video');
document.querySelectorAll('video source');

// Common player containers
document.querySelectorAll('iframe[src*="youtube"], iframe[src*="vimeo"]');
document.querySelectorAll('[data-video-id], [data-video-url]');
```

**MutationObserver for dynamic content:**
```typescript
const observer = new MutationObserver((mutations) => {
  for (const mutation of mutations) {
    for (const node of mutation.addedNodes) {
      if (node instanceof HTMLVideoElement) { /* detected */ }
      if (node instanceof HTMLElement) {
        node.querySelectorAll('video').forEach(v => { /* detected */ });
      }
    }
  }
});
observer.observe(document.body, { childList: true, subtree: true });
```

### Layer 3: Page Context Interception (Injected Script)
Intercept JavaScript-level video loading.

```typescript
// Override fetch to catch video requests
const originalFetch = window.fetch;
window.fetch = async function(...args) {
  const response = await originalFetch.apply(this, args);
  const url = typeof args[0] === 'string' ? args[0] : args[0]?.url;
  if (isVideoUrl(url)) {
    window.postMessage({ source: 'video-downloader-injected', type: 'VIDEO_URL', url });
  }
  return response;
};
```

## HLS (HTTP Live Streaming)

### M3U8 Format
```
#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=1280000,RESOLUTION=640x360
360p.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2560000,RESOLUTION=1280x720
720p.m3u8
```

Master playlists reference variant playlists (quality levels).
Variant playlists reference `.ts` segment files.

### Downloading HLS
1. Fetch the master playlist
2. Parse quality variants
3. Pick highest bandwidth variant (auto — user quality selection not yet implemented)
4. Fetch the variant playlist
5. Download all segments sequentially (2 concurrent max to avoid 429 rate limiting)
6. Retry with exponential backoff on 429 responses (2s, 4s, 8s, 16s)
7. Concatenate into single file and save as `.mp4`

### CDN Rate Limiting
- Most streaming CDNs enforce rate limits on segment requests
- Symptom: HTTP 429 responses after ~200-300 rapid requests
- Solution: Low concurrency (2 max) + 100ms inter-batch delay + exponential backoff retries
- The service worker uses base64 data URLs for download (not `createObjectURL` which is unreliable in service workers)

## DASH (Dynamic Adaptive Streaming over HTTP)

### MPD Format (XML)
```xml
<MPD>
  <Period>
    <AdaptationSet mimeType="video/mp4">
      <Representation bandwidth="1000000" width="1280" height="720">
        <SegmentTemplate media="segment_$Number$.m4s" />
      </Representation>
    </AdaptationSet>
  </Period>
</MPD>
```

### Downloading DASH
1. Fetch and parse the MPD manifest
2. Extract Representations (quality levels)
3. Resolve segment URLs from SegmentTemplate/SegmentList
4. Download segments and concatenate

## Size Estimation
- Check `Content-Length` header from HEAD request
- For HLS: sum segment durations × average bitrate
- For DASH: duration × Representation bandwidth / 8

## Deduplication
Videos may be detected by multiple layers. Deduplicate by:
1. Normalized URL (strip query params like tokens, timestamps)
2. Content hash if available
3. Resolution + duration match
