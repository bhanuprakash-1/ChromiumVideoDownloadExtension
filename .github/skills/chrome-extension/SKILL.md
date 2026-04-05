---
name: chrome-extension
description: Knowledge base for Chrome Extension Manifest V3 development patterns, APIs, and debugging.
---
# Chrome Extension Development Skill

## Manifest V3 Key Concepts

### Service Worker (Background)
- Replaces persistent background pages
- Event-driven, can be terminated at any time
- No access to DOM APIs
- Use `chrome.storage.session` for ephemeral state
- Use `chrome.storage.local` for persistent state

### Content Scripts
- Run in isolated world (separate JS context from page)
- CAN access DOM, CANNOT access page JS globals
- To access page JS: inject a `<script>` tag into the page
- `chrome.runtime.sendMessage()` for background communication

### Permissions
- `webRequest`: Observe network requests (headers, URLs)
- `activeTab`: Access active tab on user action (click)
- `downloads`: Trigger file downloads
- `storage`: Extension storage API
- `tabs`: Query/modify tabs
- `host_permissions`: `<all_urls>` for universal network observation

### Debugging
- Background: `chrome://extensions` → "Inspect views: service worker"
- Content scripts: Regular DevTools → Sources → Content Scripts
- Popup: Right-click extension icon → "Inspect popup"

## Common API Patterns

### Badge
```typescript
chrome.action.setBadgeText({ text: String(count), tabId });
chrome.action.setBadgeBackgroundColor({ color: '#FF0000' });
```

### Message Passing
```typescript
// Send from content/popup
chrome.runtime.sendMessage({ type: 'VIDEO_FOUND', data: {...} });

// Listen in background
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Handle message
  sendResponse({ success: true });
  return true; // Keep channel open for async response
});
```

### Web Request Interception
```typescript
chrome.webRequest.onHeadersReceived.addListener(
  (details) => { /* inspect headers */ },
  { urls: ['<all_urls>'] },
  ['responseHeaders']
);
```

### Downloads
```typescript
chrome.downloads.download({
  url: videoUrl,
  filename: 'video.mp4',
  saveAs: true
});
```

## Troubleshooting

| Problem | Solution |
|---------|----------|
| Service worker not loading | Check manifest.json `background.service_worker` path |
| Content script not injecting | Check `content_scripts.matches` patterns |
| Permission denied | Add required permission to manifest.json |
| Message not received | Ensure `return true` in async message handlers |
| State lost | Service worker restarted — use storage API |
| `URL.createObjectURL` undefined | NOT available in service workers — use offscreen document |
| `chrome.downloads` undefined | NOT available in offscreen documents — call from service worker |
| Message >64MiB | Use IndexedDB to transfer large data between SW and offscreen doc |
| `btoa()` RangeError | String too large (>500MB) — use Blob API in offscreen document |
| `Array.from(Uint8Array)` bloat | 8x size increase — use IndexedDB to pass raw ArrayBuffers instead |

## Offscreen Document Pattern (for large files)

Offscreen documents have DOM APIs but NOT `chrome.downloads`. Service workers have `chrome.downloads` but NOT `URL.createObjectURL`. The working pattern:

```typescript
// Service worker: store data in IndexedDB, send metadata to offscreen
await chrome.runtime.sendMessage({
  type: 'OFFSCREEN_SAVE_FROM_IDB',
  payload: { indices: [0, 1, 2, ...], filename, mimeType }
});
// Offscreen response contains blob URL
// Service worker then calls chrome.downloads.download({ url: blobUrl })

// Offscreen document: read from IndexedDB, create blob URL, return it
const blob = new Blob(parts, { type: mimeType });
const blobUrl = URL.createObjectURL(blob);
sendResponse({ success: true, blobUrl });
```
