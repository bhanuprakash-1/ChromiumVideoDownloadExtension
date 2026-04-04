import { type HlsVariant } from '../types/index';

/**
 * Parse an HLS master playlist (m3u8) to extract variant streams.
 */
export function parseHlsMasterPlaylist(content: string, baseUrl: string): HlsVariant[] {
  const variants: HlsVariant[] = [];
  const lines = content.split('\n').map(l => l.trim()).filter(l => l.length > 0);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const attrs = parseAttributes(line.substring('#EXT-X-STREAM-INF:'.length));
      const nextLine = lines[i + 1];

      if (nextLine && !nextLine.startsWith('#')) {
        const url = resolveUrl(nextLine, baseUrl);
        variants.push({
          url,
          bandwidth: parseInt(attrs['BANDWIDTH'] ?? '0', 10),
          resolution: attrs['RESOLUTION'],
          codecs: attrs['CODECS'],
        });
        i++; // Skip the URL line
      }
    }
  }

  return variants.sort((a, b) => b.bandwidth - a.bandwidth);
}

/**
 * Check if content is a master playlist (vs media playlist).
 */
export function isMasterPlaylist(content: string): boolean {
  return content.includes('#EXT-X-STREAM-INF:');
}

/**
 * Parse an HLS media playlist to extract segment URLs.
 */
export function parseHlsMediaPlaylist(content: string, baseUrl: string): string[] {
  const segments: string[] = [];
  const lines = content.split('\n').map(l => l.trim());

  for (const line of lines) {
    if (line.length === 0 || line.startsWith('#')) continue;
    segments.push(resolveUrl(line, baseUrl));
  }

  return segments;
}

function parseAttributes(str: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const regex = /([A-Z-]+)=(?:"([^"]*)"|([\w.]+))/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(str)) !== null) {
    attrs[match[1]] = match[2] ?? match[3];
  }

  return attrs;
}

function resolveUrl(path: string, baseUrl: string): string {
  if (path.startsWith('http://') || path.startsWith('https://')) {
    return path;
  }
  try {
    return new URL(path, baseUrl).href;
  } catch {
    return path;
  }
}
