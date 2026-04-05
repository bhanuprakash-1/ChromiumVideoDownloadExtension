import '../popup/popup.css';
import {
  MessageType,
  DownloadStatus,
  VideoSourceType,
  type DetectedVideo,
  type DownloadProgress,
} from '../types/index';

// ─── DOM Elements ────────────────────────────────────────────────────────────

const loadingEl = document.getElementById('loading') as HTMLDivElement;
const emptyEl = document.getElementById('empty') as HTMLDivElement;
const videoListEl = document.getElementById('video-list') as HTMLDivElement;
const actionsEl = document.getElementById('actions') as HTMLDivElement;
const btnDownloadAll = document.getElementById('btn-download-all') as HTMLButtonElement;
const btnRefresh = document.getElementById('btn-refresh') as HTMLButtonElement;
const videoCountEl = document.getElementById('video-count') as HTMLSpanElement;

// ─── State ───────────────────────────────────────────────────────────────────

let currentTabId: number = -1;
// Track which video cards are downloading so we can update them
const downloadingCards = new Map<string, HTMLDivElement>();

// ─── Init ────────────────────────────────────────────────────────────────────

async function init(): Promise<void> {
  // Listen for progress messages from background
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === MessageType.DOWNLOAD_PROGRESS) {
      updateCardProgress(message.payload as DownloadProgress);
    } else if (message.type === MessageType.DOWNLOAD_COMPLETE) {
      updateCardComplete(message.payload.videoId);
    } else if (message.type === MessageType.DOWNLOAD_ERROR) {
      updateCardError(message.payload.videoId, message.payload.error);
    }
  });

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id === undefined) {
      showEmpty();
      return;
    }
    currentTabId = tab.id;
    await loadVideos();
  } catch (err) {
    console.error('[VideoDownloader Popup] Init error:', err);
    showEmpty();
  }
}

async function loadVideos(): Promise<void> {
  showLoading();

  try {
    const response = await chrome.runtime.sendMessage({
      type: MessageType.GET_VIDEOS,
      payload: { tabId: currentTabId },
    });

    const videos = response as DetectedVideo[];

    if (!videos || videos.length === 0) {
      showEmpty();
    } else {
      const filtered = filterVideos(videos);
      if (filtered.length === 0) {
        showEmpty();
      } else {
        showVideos(filtered);
      }
    }
  } catch (err) {
    console.error('[VideoDownloader Popup] Load error:', err);
    showEmpty();
  }
}

// ─── Smart Video Filtering ───────────────────────────────────────────────────
// Deduplicates and simplifies the video list for end users:
// - If HLS master exists, hide variant playlists and blob entries (they're the same video)
// - If only blob exists on YouTube/Vimeo, filter it out (can't download DRM content)
// - Uses the page title (from blob) as a friendly name for HLS entries

function filterVideos(videos: DetectedVideo[]): DetectedVideo[] {
  const hlsVideos = videos.filter(v => v.sourceType === VideoSourceType.HLS);
  const blobVideos = videos.filter(v => v.sourceType === VideoSourceType.BLOB);
  const otherVideos = videos.filter(v =>
    v.sourceType !== VideoSourceType.HLS && v.sourceType !== VideoSourceType.BLOB
  );

  const result: DetectedVideo[] = [];

  if (hlsVideos.length > 0) {
    // Pick the best HLS entry — prefer master playlist
    const master = hlsVideos.find(v =>
      v.url.toLowerCase().includes('master')
    ) ?? hlsVideos[0];

    // Use the page title from blob entry if more user-friendly than "master.m3u8"
    const friendlyBlob = blobVideos.find(b =>
      b.title && !b.title.includes('.m3u8') && b.title !== 'Blob Video'
    );
    if (friendlyBlob) {
      result.push({ ...master, title: friendlyBlob.title });
    } else {
      result.push(master);
    }
    // Blob entries are redundant (blob download falls back to HLS anyway)
    // Sub-playlists (index.m3u8) are redundant when master exists
  } else if (blobVideos.length > 0) {
    // No HLS — show blob entries, but filter out unsupported sources
    for (const blob of blobVideos) {
      const page = (blob.pageUrl ?? '').toLowerCase();
      if (page.includes('youtube.com') || page.includes('youtu.be') || page.includes('vimeo.com')) {
        // YouTube/Vimeo use DRM — can't download blobs
        continue;
      }
      result.push(blob);
    }
  }

  // Keep direct and embedded videos as-is
  result.push(...otherVideos);
  return result;
}

// ─── UI States ───────────────────────────────────────────────────────────────

function showLoading(): void {
  loadingEl.style.display = 'flex';
  emptyEl.style.display = 'none';
  videoListEl.style.display = 'none';
  actionsEl.style.display = 'none';
}

function showEmpty(): void {
  loadingEl.style.display = 'none';
  emptyEl.style.display = 'flex';
  videoListEl.style.display = 'none';
  actionsEl.style.display = 'none';
}

function showVideos(videos: DetectedVideo[]): void {
  loadingEl.style.display = 'none';
  emptyEl.style.display = 'none';
  videoListEl.style.display = 'block';
  actionsEl.style.display = 'flex';

  videoListEl.innerHTML = '';
  videos.forEach(video => {
    videoListEl.appendChild(createVideoCard(video));
  });

  videoCountEl.textContent = `${videos.length} video${videos.length !== 1 ? 's' : ''} found`;
}

// ─── Video Card ──────────────────────────────────────────────────────────────

function createVideoCard(video: DetectedVideo): HTMLDivElement {
  const card = document.createElement('div');
  card.className = 'video-card';
  card.id = `card-${video.id}`;

  const info = document.createElement('div');
  info.className = 'video-info';

  const title = document.createElement('div');
  title.className = 'video-title';
  title.textContent = video.title || 'Untitled Video';
  title.title = video.url;

  const meta = document.createElement('div');
  meta.className = 'video-meta';

  // Source type badge
  const badge = document.createElement('span');
  badge.className = `video-badge badge-${video.sourceType}`;
  badge.textContent = formatSourceType(video.sourceType);
  meta.appendChild(badge);

  // Format
  if (video.format && video.format !== 'unknown') {
    const format = document.createElement('span');
    format.textContent = video.format.toUpperCase();
    meta.appendChild(format);
  }

  // Resolution
  if (video.resolution) {
    const res = document.createElement('span');
    res.textContent = video.resolution;
    meta.appendChild(res);
  }

  // File size
  if (video.fileSize) {
    const size = document.createElement('span');
    size.textContent = formatFileSize(video.fileSize);
    meta.appendChild(size);
  }

  info.appendChild(title);
  info.appendChild(meta);

  // Progress bar (hidden initially)
  const progressContainer = document.createElement('div');
  progressContainer.className = 'progress-container';
  progressContainer.style.display = 'none';

  const progressBar = document.createElement('div');
  progressBar.className = 'progress-bar';
  const progressFill = document.createElement('div');
  progressFill.className = 'progress-fill';
  progressBar.appendChild(progressFill);

  const progressText = document.createElement('div');
  progressText.className = 'progress-text';
  progressText.textContent = 'Starting...';

  progressContainer.appendChild(progressBar);
  progressContainer.appendChild(progressText);
  info.appendChild(progressContainer);

  // Button container
  const btnContainer = document.createElement('div');
  btnContainer.className = 'btn-container';

  if (video.sourceType === VideoSourceType.HLS || video.sourceType === VideoSourceType.BLOB) {
    // HLS/Blob: show two options — Quick Save and Full Download
    const btnQuick = document.createElement('button');
    btnQuick.className = 'btn-download btn-quick';
    btnQuick.title = 'Quick Save — small playlist file, streams in VLC (needs internet)';
    btnQuick.innerHTML = `
      <svg class="download-icon" viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.5">
        <polygon points="5 3 19 12 5 21 5 3"></polygon>
      </svg>
      <span class="btn-label">Quick</span>
    `;
    btnQuick.addEventListener('click', () => {
      quickDownloadVideo(video.id);
      btnQuick.disabled = true;
      btnQuick.querySelector('.btn-label')!.textContent = '...';
    });

    const btnFull = document.createElement('button');
    btnFull.className = 'btn-download btn-full';
    btnFull.title = 'Full Download — downloads all segments, works offline (takes time)';
    btnFull.innerHTML = `
      <svg class="download-icon" viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.5">
        <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"></path>
        <polyline points="7 10 12 15 17 10"></polyline>
        <line x1="12" y1="15" x2="12" y2="3"></line>
      </svg>
      <span class="btn-label">Full</span>
    `;
    btnFull.addEventListener('click', () => {
      fullDownloadVideo(video.id);
      btnFull.disabled = true;
      btnFull.classList.add('downloading');
      btnFull.querySelector('.btn-label')!.textContent = '...';
      btnQuick.disabled = true;
      progressContainer.style.display = 'block';
      downloadingCards.set(video.id, card);
    });

    btnContainer.appendChild(btnQuick);
    btnContainer.appendChild(btnFull);
  } else if (video.sourceType === VideoSourceType.EMBEDDED) {
    // Embedded videos (YouTube, Vimeo) — can't download, just open
    const btn = document.createElement('button');
    btn.className = 'btn-download btn-quick';
    btn.title = 'Opens in new tab — embedded videos cannot be downloaded directly';
    btn.innerHTML = `
      <svg class="download-icon" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5">
        <path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"></path>
        <polyline points="15 3 21 3 21 9"></polyline>
        <line x1="10" y1="14" x2="21" y2="3"></line>
      </svg>
      <span class="btn-label">Open</span>
    `;
    btn.addEventListener('click', () => {
      fullDownloadVideo(video.id);
      btn.disabled = true;
      btn.querySelector('.btn-label')!.textContent = 'Opened';
    });
    btnContainer.appendChild(btn);
  } else {
    // Non-HLS: single Save button
    const btn = document.createElement('button');
    btn.className = 'btn-download';
    btn.dataset.videoId = video.id;
    btn.innerHTML = `
      <svg class="download-icon" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5">
        <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"></path>
        <polyline points="7 10 12 15 17 10"></polyline>
        <line x1="12" y1="15" x2="12" y2="3"></line>
      </svg>
      <span class="btn-label">Save</span>
    `;
    btn.addEventListener('click', () => {
      fullDownloadVideo(video.id);
      btn.disabled = true;
      btn.classList.add('downloading');
      btn.querySelector('.btn-label')!.textContent = '...';
      progressContainer.style.display = 'block';
      downloadingCards.set(video.id, card);
    });
    btnContainer.appendChild(btn);
  }

  card.appendChild(info);
  card.appendChild(btnContainer);

  return card;
}

// ─── Progress Updates ────────────────────────────────────────────────────────

function updateCardProgress(progress: DownloadProgress): void {
  const card = downloadingCards.get(progress.videoId) ?? document.getElementById(`card-${progress.videoId}`);
  if (!card) return;

  const progressContainer = card.querySelector('.progress-container') as HTMLDivElement;
  const progressFill = card.querySelector('.progress-fill') as HTMLDivElement;
  const progressText = card.querySelector('.progress-text') as HTMLDivElement;
  const btn = card.querySelector('.btn-download') as HTMLButtonElement;

  if (!progressContainer || !progressFill || !progressText) return;

  progressContainer.style.display = 'block';
  progressFill.style.width = `${progress.percent}%`;

  if (btn) {
    btn.disabled = true;
    btn.classList.add('downloading');
    const label = btn.querySelector('.btn-label');
    if (label) label.textContent = `${progress.percent}%`;
  }

  switch (progress.status) {
    case DownloadStatus.STARTING:
      progressText.textContent = 'Starting download...';
      break;
    case DownloadStatus.FETCHING_PLAYLIST:
      progressText.textContent = 'Fetching video info...';
      break;
    case DownloadStatus.DOWNLOADING_SEGMENTS:
      progressText.textContent = `Downloading: ${progress.downloaded}/${progress.total} segments` +
        (progress.sizeMb ? ` (${progress.sizeMb} MB)` : '');
      break;
    case DownloadStatus.MERGING:
      progressText.textContent = `Merging ${progress.sizeMb} MB...`;
      break;
    case DownloadStatus.SAVING:
      progressText.textContent = 'Preparing file for save...';
      break;
  }
}

function updateCardComplete(videoId: string): void {
  const card = downloadingCards.get(videoId) ?? document.getElementById(`card-${videoId}`);
  if (!card) return;

  const progressFill = card.querySelector('.progress-fill') as HTMLDivElement;
  const progressText = card.querySelector('.progress-text') as HTMLDivElement;
  const btn = card.querySelector('.btn-download') as HTMLButtonElement;

  if (progressFill) {
    progressFill.style.width = '100%';
    progressFill.classList.add('progress-complete');
  }
  if (progressText) progressText.textContent = '✓ Download complete!';
  if (btn) {
    btn.classList.remove('downloading');
    btn.classList.add('download-done');
    const label = btn.querySelector('.btn-label');
    if (label) label.textContent = 'Done';
  }

  downloadingCards.delete(videoId);
}

function updateCardError(videoId: string, error: string): void {
  const card = downloadingCards.get(videoId) ?? document.getElementById(`card-${videoId}`);
  if (!card) return;

  const progressFill = card.querySelector('.progress-fill') as HTMLDivElement;
  const progressText = card.querySelector('.progress-text') as HTMLDivElement;
  const btn = card.querySelector('.btn-download') as HTMLButtonElement;

  if (progressFill) progressFill.classList.add('progress-error');
  if (progressText) progressText.textContent = `✗ Error: ${error}`;
  if (btn) {
    btn.disabled = false;
    btn.classList.remove('downloading');
    const label = btn.querySelector('.btn-label');
    if (label) label.textContent = 'Retry';
  }

  downloadingCards.delete(videoId);
}

// ─── Actions ─────────────────────────────────────────────────────────────────

async function fullDownloadVideo(videoId: string): Promise<void> {
  try {
    await chrome.runtime.sendMessage({
      type: MessageType.DOWNLOAD_VIDEO,
      payload: { videoId, tabId: currentTabId },
    });
  } catch (err) {
    console.error('[VideoDownloader Popup] Full download error:', err);
  }
}

async function quickDownloadVideo(videoId: string): Promise<void> {
  try {
    await chrome.runtime.sendMessage({
      type: MessageType.DOWNLOAD_VIDEO_QUICK,
      payload: { videoId, tabId: currentTabId },
    });
  } catch (err) {
    console.error('[VideoDownloader Popup] Quick download error:', err);
  }
}

async function downloadAll(): Promise<void> {
  try {
    await chrome.runtime.sendMessage({
      type: MessageType.DOWNLOAD_ALL,
      payload: { tabId: currentTabId },
    });
  } catch (err) {
    console.error('[VideoDownloader Popup] Download all error:', err);
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatSourceType(type: VideoSourceType): string {
  switch (type) {
    case VideoSourceType.DIRECT: return 'Direct';
    case VideoSourceType.HLS: return 'HLS';
    case VideoSourceType.DASH: return 'DASH';
    case VideoSourceType.BLOB: return 'Blob';
    case VideoSourceType.EMBEDDED: return 'Embed';
    default: return 'Unknown';
  }
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

// ─── Event Listeners ─────────────────────────────────────────────────────────

btnRefresh.addEventListener('click', loadVideos);
btnDownloadAll.addEventListener('click', downloadAll);

// ─── Start ───────────────────────────────────────────────────────────────────

init();
