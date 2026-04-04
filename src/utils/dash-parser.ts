import { type DashRepresentation } from '../types/index';

/**
 * Parse a DASH MPD manifest to extract video representations.
 * This is a simplified parser that handles common MPD structures.
 */
export function parseDashManifest(xmlContent: string, baseUrl: string): DashRepresentation[] {
  const representations: DashRepresentation[] = [];

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlContent, 'application/xml');

    const adaptationSets = doc.querySelectorAll('AdaptationSet');

    for (const adaptationSet of Array.from(adaptationSets)) {
      const setMimeType = adaptationSet.getAttribute('mimeType') ?? '';

      // Only process video adaptation sets
      if (!setMimeType.includes('video') && !setMimeType.includes('audio')) {
        // Check if representations have video mime type
        const firstRep = adaptationSet.querySelector('Representation');
        const repMime = firstRep?.getAttribute('mimeType') ?? '';
        if (!repMime.includes('video') && !setMimeType) continue;
      }

      const reps = adaptationSet.querySelectorAll('Representation');

      for (const rep of Array.from(reps)) {
        const bandwidth = parseInt(rep.getAttribute('bandwidth') ?? '0', 10);
        const width = parseInt(rep.getAttribute('width') ?? '0', 10) || undefined;
        const height = parseInt(rep.getAttribute('height') ?? '0', 10) || undefined;
        const mimeType = rep.getAttribute('mimeType') ?? setMimeType;
        const codecs = rep.getAttribute('codecs') ??
          adaptationSet.getAttribute('codecs') ?? undefined;

        // Try to find a base URL or segment template
        const baseUrlEl = rep.querySelector('BaseURL') ??
          adaptationSet.querySelector('BaseURL') ??
          doc.querySelector('BaseURL');
        const segTemplate = rep.querySelector('SegmentTemplate') ??
          adaptationSet.querySelector('SegmentTemplate');

        let url = baseUrl;

        if (baseUrlEl?.textContent) {
          url = resolveUrl(baseUrlEl.textContent.trim(), baseUrl);
        } else if (segTemplate) {
          const init = segTemplate.getAttribute('initialization');
          if (init) {
            url = resolveUrl(
              init.replace('$RepresentationID$', rep.getAttribute('id') ?? ''),
              baseUrl
            );
          }
        }

        representations.push({
          url,
          bandwidth,
          width,
          height,
          mimeType,
          codecs,
        });
      }
    }
  } catch (err) {
    console.error('[VideoDownloader] DASH parse error:', err);
  }

  return representations.sort((a, b) => b.bandwidth - a.bandwidth);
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
