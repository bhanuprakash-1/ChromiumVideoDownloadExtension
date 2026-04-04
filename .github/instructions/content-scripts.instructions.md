---
applyTo: "src/content/**/*.ts"
---
# Content Script Instructions

Content scripts run in an isolated world within the web page.

## Key Rules
- Content scripts can access the DOM but NOT page JavaScript globals
- To intercept page-level fetch/XHR, inject `injected.ts` into the page context
- Communication with background: use `chrome.runtime.sendMessage()`
- Communication with injected script: use `window.postMessage()` with a unique `source` field to filter messages
- Always use `MutationObserver` to detect dynamically added video elements
- Run at `document_start` to catch videos loaded early

## Message Passing Pattern
```typescript
// Content → Background
chrome.runtime.sendMessage({ type: MessageType.VIDEO_DETECTED, payload: videoInfo });

// Injected → Content (via window.postMessage)
window.addEventListener('message', (event) => {
  if (event.data?.source === 'video-downloader-injected') {
    // Forward to background
    chrome.runtime.sendMessage(event.data.payload);
  }
});
```
