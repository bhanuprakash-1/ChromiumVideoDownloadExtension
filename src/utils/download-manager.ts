/**
 * Download manager for handling video downloads.
 * Wraps chrome.downloads API with retry logic and progress tracking.
 */

export interface DownloadOptions {
  url: string;
  filename: string;
  saveAs?: boolean;
}

export interface DownloadResult {
  success: boolean;
  downloadId?: number;
  error?: string;
}

export async function startDownload(options: DownloadOptions): Promise<DownloadResult> {
  try {
    const downloadId = await chrome.downloads.download({
      url: options.url,
      filename: sanitizeFilename(options.filename),
      saveAs: options.saveAs ?? true,
    });

    return { success: true, downloadId };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function sanitizeFilename(name: string): string {
  return name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[._]+|[._]+$/g, '')
    .substring(0, 200) || 'video';
}

export function getExtensionFromMime(mimeType: string): string {
  const map: Record<string, string> = {
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/ogg': 'ogg',
    'video/x-flv': 'flv',
    'video/x-matroska': 'mkv',
    'video/3gpp': '3gp',
    'application/vnd.apple.mpegurl': 'm3u8',
    'application/dash+xml': 'mpd',
  };

  return map[mimeType.toLowerCase()] ?? 'mp4';
}
