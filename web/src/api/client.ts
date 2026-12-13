import type { ApiResponse } from '@shared/types';
import { idbGet, idbSet } from '../offline/db.ts';
import { handleLocalApiRequest } from '../offline/localBackend.ts';
import { optimizeImageForUpload } from '../utils/imageCompress.ts';

declare global {
  interface Window {
    kinweaveDesktop?: { platform?: string; version?: string; serverUrl?: string };
    Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
  }
}

let unauthorizedHandler: (() => void) | null = null;
let memoryAuthToken: string | null = null;

export function detectPlatform(): 'windows' | 'android' | 'web' {
  if (typeof window !== 'undefined') {
    if (window.kinweaveDesktop?.platform === 'windows') return 'windows';
    if (window.Capacitor?.isNativePlatform?.() || window.Capacitor?.getPlatform?.() === 'android') return 'android';
  }
  return 'web';
}

export const DEFAULT_CLOUD_SERVER_URL = 'https://familytree.lamtoninvestments.com';

export function getServerUrl(): string {
  if (typeof window === 'undefined') return '';
  const saved = localStorage.getItem('kw_server_url');
  if (saved && saved.trim()) return saved.trim().replace(/\/+$/, '');
  if (window.kinweaveDesktop?.serverUrl) return window.kinweaveDesktop.serverUrl.replace(/\/+$/, '');
  // Native Windows (file://) and Android (Capacitor) connect directly to the live cloud server by default
  const plat = detectPlatform();
  if (plat === 'android' || plat === 'windows' || window.location.protocol === 'file:' || window.location.protocol === 'capacitor:') {
    return DEFAULT_CLOUD_SERVER_URL;
  }
  return '';
}

export function isStandaloneNativeClient(): boolean {
  // Always attempt live sync with the linked cloud server first; automatic offline fallback handles unreachable networks
  return false;
}

export function setServerUrl(url: string): void {
  const cleaned = url.trim().replace(/\/+$/, '');
  if (!cleaned) localStorage.removeItem('kw_server_url');
  else localStorage.setItem('kw_server_url', cleaned);
  const win = window as unknown as { KinWeaveAndroidOTA?: { setServerUrl?: (u: string) => void } };
  if (cleaned && win.KinWeaveAndroidOTA?.setServerUrl) {
    win.KinWeaveAndroidOTA.setServerUrl(cleaned);
  }
}

export function resolveApiUrl(path: string): string {
  const base = getServerUrl();
  if (!base) return path;
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

export async function setAuthToken(token: string | null): Promise<void> {
  memoryAuthToken = token;
  await idbSet('sessionToken', token);
}

export async function loadStoredAuthToken(): Promise<string | null> {
  if (memoryAuthToken) return memoryAuthToken;
  const stored = await idbGet<string>('sessionToken');
  memoryAuthToken = stored;
  return stored;
}

export function getMemoryAuthToken(): string | null {
  return memoryAuthToken;
}

export function setUnauthorizedHandler(fn: () => void) {
  unauthorizedHandler = fn;
}

export async function apiRequest<T>(
  path: string,
  options: { method?: string; body?: unknown; headers?: Record<string, string> } = {}
): Promise<ApiResponse<T>> {
  const method = options.method || 'GET';

  // Standalone Android APK without a configured remote Sync Server -> run full local on-device backend immediately
  if (isStandaloneNativeClient()) {
    return handleLocalApiRequest<T>(path, method, options.body as Record<string, unknown> | undefined);
  }

  const token = memoryAuthToken || (await loadStoredAuthToken());
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let res: Response;
  try {
    res = await fetch(resolveApiUrl(path), {
      method,
      credentials: 'include',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    // If no remote server is reachable on Android/Electron, seamlessly fall back to on-device local mode
    if (detectPlatform() !== 'web') {
      return handleLocalApiRequest<T>(path, method, options.body as Record<string, unknown> | undefined);
    }
    throw new Error('Unable to reach the KinWeave server. Check your connection or Sync Server URL.');
  }

  if (
    res.status === 401 &&
    unauthorizedHandler &&
    !path.startsWith('/api/auth/login') &&
    !path.startsWith('/api/auth/register')
  ) {
    unauthorizedHandler();
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    // Capacitor WebView / static hosts return index.html (text/html) for /api/* when no backend server exists.
    // Never treat HTML as a valid API response — fall back cleanly to the on-device local backend!
    if (contentType.includes('text/html') && path.startsWith('/api/')) {
      return handleLocalApiRequest<T>(path, method, options.body as Record<string, unknown> | undefined);
    }
    const text = await res.text();
    return {
      success: res.ok,
      message: res.ok ? 'Done' : text || 'Request failed',
      data: text as unknown as T,
    };
  }

  const json = (await res.json()) as ApiResponse<T>;
  return json;
}

/**
 * Builds an authenticated URL for <img> tags so media loads cleanly across Web, Windows Electron, and Android APK.
 */
export function resolveMediaUrl(path: string): string {
  const full = resolveApiUrl(path);
  const token = memoryAuthToken || (typeof localStorage !== 'undefined' ? localStorage.getItem('kw_auth_token') : null);
  if (!token) return full;
  const sep = full.includes('?') ? '&' : '?';
  return `${full}${sep}token=${encodeURIComponent(token)}`;
}

/**
 * Resumable chunked media upload helper with automatic high-quality image optimization,
 * pause/resume & progress callback.
 */
export async function uploadMediaResumable(params: {
  treeId: string;
  file: File;
  metadata: Record<string, unknown>;
  onProgress: (pct: number) => void;
  isPaused: () => boolean;
  isCancelled: () => boolean;
}): Promise<ApiResponse<unknown>> {
  const CHUNK_SIZE = 256 * 1024;

  // Automatically optimize large images while preserving crisp print quality
  const opt = await optimizeImageForUpload(params.file, {
    isProfilePhoto: Boolean(params.metadata?.isProfilePhoto),
  });
  const uploadFile = opt.file;

  const init = await apiRequest<{ uploadId: string }>(`/api/trees/${params.treeId}/media/init`, {
    method: 'POST',
    body: {
      fileName: uploadFile.name,
      mimeType: uploadFile.type || 'application/octet-stream',
      totalBytes: uploadFile.size,
      ...params.metadata,
    },
  });

  if (!init.success || !init.data?.uploadId) {
    return init;
  }

  const uploadId = init.data.uploadId;
  const buffer = new Uint8Array(await uploadFile.arrayBuffer());
  let offset = 0;

  while (offset < buffer.length) {
    if (params.isCancelled()) {
      return { success: false, message: 'Upload cancelled.' };
    }
    while (params.isPaused()) {
      await new Promise((r) => setTimeout(r, 250));
      if (params.isCancelled()) return { success: false, message: 'Upload cancelled.' };
    }

    const slice = buffer.subarray(offset, Math.min(offset + CHUNK_SIZE, buffer.length));
    let binary = '';
    for (let i = 0; i < slice.length; i++) binary += String.fromCharCode(slice[i]);
    const chunkBase64 = btoa(binary);

    const chunkResp = await apiRequest(`/api/trees/${params.treeId}/media/chunk/${uploadId}`, {
      method: 'PATCH',
      body: { chunkBase64 },
    });
    if (!chunkResp.success) {
      return chunkResp;
    }

    offset += slice.length;
    params.onProgress(Math.min(99, Math.round((offset / buffer.length) * 100)));
  }

  const done = await apiRequest(`/api/trees/${params.treeId}/media/complete/${uploadId}`, {
    method: 'POST',
  });
  if (done.success) {
    params.onProgress(100);
    if (opt.wasOptimized && opt.savedPercent > 0) {
      const kbAfter = Math.max(1, Math.round(opt.optimizedBytes / 1024));
      return {
        ...done,
        message: `${done.message} Optimized to ${kbAfter} KB (${opt.savedPercent}% smaller, high quality preserved).`,
      };
    }
  }
  return done;
}
