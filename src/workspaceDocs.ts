import { clearWorkspaceAccessToken, getWorkspaceAccessToken } from './firebase';

export interface DriveDocSummary {
  id: string;
  name: string;
  modifiedTime: string;
  webViewLink: string;
  mimeType: string;
}

export interface GoogleDocContentResult {
  documentId: string;
  title: string;
  text: string;
  source: 'docs-api' | 'drive-export' | 'public-export';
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

interface DocsParagraphElement {
  textRun?: { content?: string };
}

interface DocsStructuralElement {
  paragraph?: { elements?: DocsParagraphElement[] };
  table?: {
    tableRows?: Array<{
      tableCells?: Array<{
        content?: DocsStructuralElement[];
      }>;
    }>;
  };
}

function extractTextFromStructuralElements(
  elements: DocsStructuralElement[] = []
): string {
  const parts: string[] = [];
  for (const el of elements) {
    if (el.paragraph?.elements) {
      for (const pe of el.paragraph.elements) {
        if (pe.textRun?.content) {
          parts.push(pe.textRun.content);
        }
      }
    }
    if (el.table?.tableRows) {
      for (const row of el.table.tableRows) {
        const cellTexts: string[] = [];
        for (const cell of row.tableCells || []) {
          cellTexts.push(extractTextFromStructuralElements(cell.content).trim());
        }
        parts.push(cellTexts.join(' | ') + '\n');
      }
    }
  }
  return parts.join('');
}

function assertAccessToken(): string {
  const token = getWorkspaceAccessToken();
  if (!token) {
    throw new Error('WORKSPACE_AUTH_REQUIRED');
  }
  return token;
}

async function handleApiResponse(res: Response): Promise<void> {
  if (res.status === 401) {
    clearWorkspaceAccessToken();
    throw new Error('WORKSPACE_AUTH_REQUIRED');
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Google API error (${res.status}): ${errText.slice(0, 200)}`);
  }
}

/**
 * Lists Google Docs from the signed-in user's Google Drive.
 */
export async function listMyGoogleDocs(
  searchQuery = ''
): Promise<DriveDocSummary[]> {
  const accessToken = assertAccessToken();
  const safeQuery = searchQuery.trim().replace(/'/g, "\\'");
  const qParts = [
    "mimeType='application/vnd.google-apps.document'",
    'trashed=false',
  ];
  if (safeQuery) {
    qParts.push(`name contains '${safeQuery}'`);
  }

  const params = new URLSearchParams({
    q: qParts.join(' and '),
    pageSize: '30',
    orderBy: 'modifiedTime desc',
    fields: 'files(id,name,modifiedTime,webViewLink,mimeType)',
  });

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );
  await handleApiResponse(res);
  const data = (await res.json()) as { files?: DriveDocSummary[] };
  return data.files || [];
}

/**
 * Reads a Google Doc's full plain text using the official Google Docs API v1
 * (falling back to Drive export or public export when no OAuth token is present).
 */
export async function fetchGoogleDocTextWithAuth(
  urlOrId: string
): Promise<GoogleDocContentResult> {
  const documentId = extractGoogleDocId(urlOrId);
  if (!documentId) {
    throw new Error('अमान्य Google Docs लिंक। कृपया पूरा URL दर्ज करें।');
  }

  const accessToken = getWorkspaceAccessToken();

  if (accessToken) {
    // Primary: Official Google Docs API v1
    try {
      const docsRes = await fetch(
        `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
      if (docsRes.status === 401) {
        clearWorkspaceAccessToken();
        throw new Error('WORKSPACE_AUTH_REQUIRED');
      }
      if (docsRes.ok) {
        const docJson = (await docsRes.json()) as {
          title?: string;
          body?: { content?: DocsStructuralElement[] };
        };
        const text = extractTextFromStructuralElements(docJson.body?.content || []);
        if (text.trim().length > 0) {
          return {
            documentId,
            title: docJson.title || 'Google Doc',
            text,
            source: 'docs-api',
          };
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message === 'WORKSPACE_AUTH_REQUIRED') {
        throw err;
      }
      console.warn('[WorkspaceDocs] Docs API fallback to Drive export:', err);
    }

    // Secondary: Official Google Drive v3 Export API
    try {
      const driveRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(documentId)}/export?mimeType=text/plain`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
      if (driveRes.ok) {
        const text = await driveRes.text();
        return {
          documentId,
          title: 'Google Doc',
          text,
          source: 'drive-export',
        };
      }
    } catch (err) {
      console.warn('[WorkspaceDocs] Drive export failed:', err);
    }
  }

  // Fallback for public shared links when not signed in with Drive/Docs token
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
    accessToken
      ? 'इस Google Doc को पढ़ने की अनुमति नहीं मिली। कृपया Drive में फ़ाइल अनुमति जांचें।'
      : 'यह निजी Google Doc है। इसे पढ़ने के लिए कृपया पहले Google से लॉगिन करें।'
  );
}

/**
 * Creates a new Google Doc and writes study notes / revision sheets into it.
 * MUST ONLY be called after explicit user confirmation dialog.
 */
export async function createGoogleDocWithContent(
  title: string,
  bodyText: string
): Promise<{ documentId: string; title: string; url: string }> {
  const accessToken = assertAccessToken();

  const createRes = await fetch('https://docs.googleapis.com/v1/documents', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ title: title.slice(0, 160) }),
  });
  await handleApiResponse(createRes);

  const created = (await createRes.json()) as {
    documentId: string;
    title: string;
  };

  if (bodyText.trim().length > 0) {
    const updateRes = await fetch(
      `https://docs.googleapis.com/v1/documents/${encodeURIComponent(created.documentId)}:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requests: [
            {
              insertText: {
                location: { index: 1 },
                text: bodyText,
              },
            },
          ],
        }),
      }
    );
    await handleApiResponse(updateRes);
  }

  return {
    documentId: created.documentId,
    title: created.title,
    url: `https://docs.google.com/document/d/${created.documentId}/edit`,
  };
}

/**
 * Appends revision notes to an existing Google Doc.
 * MUST ONLY be called after explicit user confirmation dialog.
 */
export async function appendToExistingGoogleDoc(
  documentId: string,
  textToAppend: string
): Promise<void> {
  const accessToken = assertAccessToken();
  const safeId = extractGoogleDocId(documentId) || documentId;

  const getRes = await fetch(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(safeId)}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  await handleApiResponse(getRes);
  const docJson = (await getRes.json()) as {
    body?: { content?: Array<{ endIndex?: number }> };
  };
  const content = docJson.body?.content || [];
  const lastEnd = content.length > 0 ? content[content.length - 1].endIndex || 2 : 2;
  const insertIndex = Math.max(1, lastEnd - 1);

  const updateRes = await fetch(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(safeId)}:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: [
          {
            insertText: {
              location: { index: insertIndex },
              text: `\n\n${textToAppend}`,
            },
          },
        ],
      }),
    }
  );
  await handleApiResponse(updateRes);
}

/**
 * Moves a Google Drive file to Trash.
 * MUST ONLY be called after explicit user confirmation dialog.
 */
export async function trashGoogleDriveFile(fileId: string): Promise<void> {
  const accessToken = assertAccessToken();
  const safeId = extractGoogleDocId(fileId) || fileId;
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(safeId)}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ trashed: true }),
    }
  );
  await handleApiResponse(res);
}
