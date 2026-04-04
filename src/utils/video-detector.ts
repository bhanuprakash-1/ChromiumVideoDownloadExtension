import { VIDEO_URL_PATTERNS, VIDEO_CONTENT_TYPES, STREAM_CONTENT_TYPES } from '../types/index';

/**
 * Utility functions for detecting and classifying video URLs.
 */

export function isVideoUrl(url: string): boolean {
  if (!url) return false;
  return VIDEO_URL_PATTERNS.some(pattern => pattern.test(url));
}

export function isVideoContentType(contentType: string): boolean {
  const ct = contentType.toLowerCase();
  return (
    VIDEO_CONTENT_TYPES.some(t => ct.includes(t)) ||
    STREAM_CONTENT_TYPES.some(t => ct.includes(t))
  );
}

export function isStreamUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return lower.includes('.m3u8') || lower.includes('.mpd');
}

/**
 * Extract a human-readable filename from a video URL.
 */
export function extractVideoTitle(url: string, pageTitle?: string): string {
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname;
    const segments = pathname.split('/').filter(Boolean);
    const lastSegment = segments[segments.length - 1];

    if (lastSegment && /\.(mp4|webm|ogg|m3u8|mpd|flv|mkv)/i.test(lastSegment)) {
      // Remove extension and decode
      const name = decodeURIComponent(lastSegment.replace(/\.[^.]+$/, ''));
      // Clean up common patterns
      return name
        .replace(/[-_]/g, ' ')
        .replace(/\b\w/g, c => c.toUpperCase())
        .trim() || pageTitle || 'Video';
    }
  } catch {
    // ignore
  }

  return pageTitle || 'Video';
}

/**
 * Estimate video file size from duration and bitrate.
 */
export function estimateFileSize(durationSeconds: number, bitrateBps: number): number {
  return Math.round((durationSeconds * bitrateBps) / 8);
}

/**
 * Format resolution for display.
 */
export function formatResolution(width: number, height: number): string {
  if (height >= 2160) return '4K';
  if (height >= 1440) return '1440p';
  if (height >= 1080) return '1080p';
  if (height >= 720) return '720p';
  if (height >= 480) return '480p';
  if (height >= 360) return '360p';
  if (height >= 240) return '240p';
  return `${width}×${height}`;
}
