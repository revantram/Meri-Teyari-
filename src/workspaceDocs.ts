export interface GoogleDocContentResult {
  documentId: string;
  title: string;
  text: string;
  source: 'server-proxy' | 'public-export';
}

export function extractGoogleDocId(urlOrId: string): string | null {
  const trimmed = (urlOrId || '').trim();
  if (!trimmed) return null;

  const docMatch = trimmed.match(/\/document\/d\/([a-zA-Z0-9_-]{10,})/);
  if (docMatch) return docMatch[1];

  const fileMatch = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/);
  if (fileMatch) return fileMatch[1];

  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (idParamMatch) return idParamMatch[1];

  if (/^[a-zA-Z0-9_-]{15,128}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

/**
 * Fetches plain text from a publicly shared Google Doc URL (no Google Drive/Docs OAuth scopes required).
 */
export async function fetchPublicGoogleDocText(
  urlOrId: string
): Promise<GoogleDocContentResult> {
  const documentId = extractGoogleDocId(urlOrId);
  if (!documentId) {
    throw new Error('अमान्य Google Docs लिंक। कृपया पूरा सार्वजनिक URL दर्ज करें।');
  }

  // Primary: same-origin server proxy for public shared docs (avoids browser CORS issues)
  if (typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol)) {
    try {
      const proxyRes = await fetch(
        `/api/fetch-google-doc?docId=${encodeURIComponent(documentId)}&_t=${Date.now()}`,
        { method: 'GET', cache: 'no-store' }
      );
      if (proxyRes.ok) {
        const text = await proxyRes.text();
        if (text.trim().length > 0) {
          return {
            documentId,
            title: 'Google Doc',
            text,
            source: 'server-proxy',
          };
        }
      }
    } catch (err) {
      console.warn('[PublicDocs] Server proxy fallback:', err);
    }
  }

  // Fallback: direct public export URL
  const publicUrl = `https://docs.google.com/document/d/${encodeURIComponent(documentId)}/export?format=txt&_mt_ts=${Date.now()}`;
  const publicRes = await fetch(publicUrl, { method: 'GET', mode: 'cors', cache: 'no-store' });
  if (publicRes.ok) {
    const text = await publicRes.text();
    return {
      documentId,
      title: 'Google Doc',
      text,
      source: 'public-export',
    };
  }

  throw new Error(
    'इस Google Doc को पढ़ा नहीं जा सका। कृपया सुनिश्चित करें कि डॉक "Anyone with the link can view" पर सेट है।'
  );
}
