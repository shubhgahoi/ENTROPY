export const PRIMARY_BACKEND_URL = 'https://surajya-ai.onrender.com';
export const BACKUP_BACKEND_URL = 'https://surajyaai.onrender.com';

export class NonJsonApiError extends Error {
  status: number;
  constructor(status: number, message?: string) {
    super(
      message ||
        `Unexpected non-JSON response (HTTP ${status}) from backend endpoint.`
    );
    this.name = 'NonJsonApiError';
    this.status = status;
  }
}

export function isNonJsonApiError(err: unknown): boolean {
  if (err instanceof NonJsonApiError) return true;
  if (err instanceof TypeError) return true; // Network / CORS / offline fetch failure
  if (err instanceof Error) {
    return /Unexpected non-JSON response|Expected JSON response|Failed to fetch|NetworkError|Load failed/i.test(
      err.message
    );
  }
  return false;
}

function hasSameOriginBackend(): boolean {
  if (typeof window === 'undefined') return true;
  const host = window.location.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local')) {
    return true;
  }
  // AI Studio dev previews (ais-dev-*) run the Express backend; shared static previews (ais-pre-*) do not.
  if (host.startsWith('ais-dev-') && host.endsWith('.run.app')) {
    return true;
  }
  return false;
}

function getCandidateUrls(pathOrUrl: string): string[] {
  if (/^https?:\/\//i.test(pathOrUrl)) {
    return [pathOrUrl];
  }
  const normalizedPath = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
  if (hasSameOriginBackend()) {
    return [
      normalizedPath,
      `${PRIMARY_BACKEND_URL}${normalizedPath}`,
      `${BACKUP_BACKEND_URL}${normalizedPath}`,
    ];
  }
  return [
    `${PRIMARY_BACKEND_URL}${normalizedPath}`,
    `${BACKUP_BACKEND_URL}${normalizedPath}`,
  ];
}

function isJsonContentType(res: Response, text: string): boolean {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  const trimmed = text.trimStart();
  if (trimmed.startsWith('<')) return false;
  if (ct.includes('text/html')) return false;
  return ct.includes('application/json') || ct.includes('+json') || trimmed.startsWith('{') || trimmed.startsWith('[');
}

export async function fetchApiWithFailover(
  pathOrUrl: string,
  init?: RequestInit
): Promise<{ res: Response; text: string; data: any }> {
  const candidates = getCandidateUrls(pathOrUrl);
  let lastError: unknown = null;

  for (let i = 0; i < candidates.length; i += 1) {
    const targetUrl = candidates[i];
    const hasBackup = i < candidates.length - 1;
    try {
      const res = await fetch(targetUrl, init);
      const text = await res.text();
      if (!isJsonContentType(res, text)) {
        lastError = new NonJsonApiError(res.status);
        if (hasBackup) continue;
        throw lastError;
      }

      let data: any = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        lastError = new NonJsonApiError(res.status);
        if (hasBackup) continue;
        throw lastError;
      }

      if (!res.ok && hasBackup && res.status >= 500) {
        lastError = new Error(data?.error || `HTTP ${res.status}`);
        continue;
      }

      return { res, text, data };
    } catch (err) {
      lastError = err;
      if (hasBackup) continue;
      throw err;
    }
  }

  throw lastError instanceof Error ? lastError : new NonJsonApiError(502);
}

export async function safeFetchJson<T>(
  url: string,
  init?: RequestInit
): Promise<{ res: Response; data: T }> {
  const { res, data } = await fetchApiWithFailover(url, init);
  if (!res.ok) {
    throw new Error(data?.error || `Request failed with HTTP ${res.status}`);
  }
  return { res, data: data as T };
}
