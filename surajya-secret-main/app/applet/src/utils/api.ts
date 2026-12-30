export async function safeFetchJson<T>(input: RequestInfo | URL, init?: RequestInit): Promise<T> {
  const res = await fetch(input, init);
  const text = await res.text();
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    const trimmed = text.trim().toLowerCase();
    if (trimmed.startsWith('<!doctype') || trimmed.includes('<html')) {
      throw new Error(`Server returned an HTML page (HTTP ${res.status}). Please check server status or try again.`);
    }
    throw new Error(`Invalid server response (HTTP ${res.status}): ${text.slice(0, 120)}`);
  }
  if (!res.ok) {
    throw new Error(data?.error || `Request failed with HTTP ${res.status}`);
  }
  return data as T;
}
