/**
 * Shared types and enums for the Video Downloader extension.
 * This is the single source of truth for all message types and data structures.
 */

// ─── Message Types ───────────────────────────────────────────────────────────

export enum MessageType {
  // Content → Background
  VIDEO_DETECTED = 'VIDEO_DETECTED',
  VIDEO_REMOVED = 'VIDEO_REMOVED',
  PAGE_UNLOAD = 'PAGE_UNLOAD',

  // Background → Popup
  GET_VIDEOS = 'GET_VIDEOS',
  GET_VIDEOS_RESPONSE = 'GET_VIDEOS_RESPONSE',

  // Popup → Background
  DOWNLOAD_VIDEO = 'DOWNLOAD_VIDEO',
  DOWNLOAD_VIDEO_QUICK = 'DOWNLOAD_VIDEO_QUICK',
  DOWNLOAD_ALL = 'DOWNLOAD_ALL',

  // Injected → Content (via postMessage)
  INJECTED_VIDEO_URL = 'INJECTED_VIDEO_URL',
  INJECTED_BLOB_URL = 'INJECTED_BLOB_URL',

  // Background → Content (for blob capture)
  CAPTURE_BLOB = 'CAPTURE_BLOB',
  BLOB_DATA = 'BLOB_DATA',

  // Background → Popup (download progress)
  DOWNLOAD_PROGRESS = 'DOWNLOAD_PROGRESS',
  DOWNLOAD_COMPLETE = 'DOWNLOAD_COMPLETE',
  DOWNLOAD_ERROR = 'DOWNLOAD_ERROR',
}

// ─── Download Progress ───────────────────────────────────────────────────────

export enum DownloadStatus {
  STARTING = 'starting',
  FETCHING_PLAYLIST = 'fetching_playlist',
  DOWNLOADING_SEGMENTS = 'downloading_segments',
  MERGING = 'merging',
  SAVING = 'saving',
  COMPLETE = 'complete',
  ERROR = 'error',
}

export interface DownloadProgress {
  videoId: string;
  status: DownloadStatus;
  percent: number;          // 0-100
  downloaded: number;       // segments downloaded
  total: number;            // total segments
  failed: number;           // failed segments
  sizeMb?: number;          // current downloaded size in MB
  error?: string;
}

// ─── Video Source Types ──────────────────────────────────────────────────────

export enum VideoSourceType {
  DIRECT = 'direct',         // Direct .mp4, .webm, .ogg URL
  HLS = 'hls',               // HLS .m3u8 stream
  DASH = 'dash',             // DASH .mpd stream
  BLOB = 'blob',             // Blob URL
  EMBEDDED = 'embedded',     // Embedded player (YouTube, Vimeo)
}

export enum VideoFormat {
  MP4 = 'mp4',
  WEBM = 'webm',
  OGG = 'ogg',
  M3U8 = 'm3u8',
  MPD = 'mpd',
  TS = 'ts',
  UNKNOWN = 'unknown',
}

// ─── Data Structures ─────────────────────────────────────────────────────────

export interface DetectedVideo {
  readonly id: string;
  readonly url: string;
  readonly title: string;
  readonly sourceType: VideoSourceType;
  readonly format: VideoFormat;
  readonly resolution?: string;
  readonly fileSize?: number;
  readonly duration?: number;
  readonly thumbnail?: string;
  readonly tabId: number;
  readonly timestamp: number;
  readonly pageUrl: string;
  readonly quality?: string;
}

export interface HlsVariant {
  readonly url: string;
  readonly bandwidth: number;
  readonly resolution?: string;
  readonly codecs?: string;
}

export interface DashRepresentation {
  readonly url: string;
  readonly bandwidth: number;
  readonly width?: number;
  readonly height?: number;
  readonly mimeType: string;
  readonly codecs?: string;
}

// ─── Messages ────────────────────────────────────────────────────────────────

export interface ExtensionMessage {
  type: MessageType;
  payload?: unknown;
}

export interface VideoDetectedMessage extends ExtensionMessage {
  type: MessageType.VIDEO_DETECTED;
  payload: DetectedVideo;
}

export interface GetVideosMessage extends ExtensionMessage {
  type: MessageType.GET_VIDEOS;
  payload: { tabId: number };
}

export interface GetVideosResponseMessage extends ExtensionMessage {
  type: MessageType.GET_VIDEOS_RESPONSE;
  payload: DetectedVideo[];
}

export interface DownloadVideoMessage extends ExtensionMessage {
  type: MessageType.DOWNLOAD_VIDEO;
  payload: { videoId: string; tabId: number };
}

export interface DownloadAllMessage extends ExtensionMessage {
  type: MessageType.DOWNLOAD_ALL;
  payload: { tabId: number };
}

// ─── Injected Script Messages (via postMessage) ─────────────────────────────

export const INJECTED_MESSAGE_SOURCE = 'video-downloader-injected' as const;

export interface InjectedMessage {
  source: typeof INJECTED_MESSAGE_SOURCE;
  type: MessageType;
  payload: {
    url: string;
    pageUrl: string;
    title?: string;
  };
}

// ─── Constants ───────────────────────────────────────────────────────────────

export const VIDEO_CONTENT_TYPES = [
  'video/mp4',
  'video/webm',
  'video/ogg',
  'video/x-flv',
  'video/x-matroska',
  'video/3gpp',
  'video/MP2T',
] as const;

export const STREAM_CONTENT_TYPES = [
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl',
  'audio/mpegurl',
  'audio/x-mpegurl',
  'application/dash+xml',
] as const;

export const VIDEO_URL_PATTERNS = [
  /\.mp4(\?|#|$)/i,
  /\.webm(\?|#|$)/i,
  /\.ogg(\?|#|$)/i,
  /\.m3u8(\?|#|$)/i,
  /\.mpd(\?|#|$)/i,
  /\.flv(\?|#|$)/i,
  /\.mkv(\?|#|$)/i,
] as const;

export const MIN_VIDEO_SIZE = 100 * 1024; // 100KB — filter out tiny files/tracking pixels
