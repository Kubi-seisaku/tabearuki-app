/**
 * Cross-device sync helpers & Google Drive AppData sync client.
 * Works purely in the browser with no backend server required.
 */

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const SYNC_FILENAME = 'mogulog-sync.json';
const TOKEN_SESSION_KEY = 'mogulog_gdrive_token_v1';

/**
 * Pure conflict-free merge (Last-Write-Wins per visit id + deletion tombstones).
 * @param {object} params
 * @param {Array} params.localVisits
 * @param {Record<string, number>} params.localTombstones
 * @param {Array} params.remoteVisits
 * @param {Record<string, number>} params.remoteTombstones
 */
export function mergeSyncPayloads({
  localVisits = [],
  localTombstones = {},
  remoteVisits = [],
  remoteTombstones = {}
}) {
  const localMap = new Map();
  for (const v of localVisits) {
    if (v?.id) localMap.set(v.id, v);
  }

  const remoteMap = new Map();
  for (const v of remoteVisits) {
    if (v?.id) remoteMap.set(v.id, v);
  }

  const allIds = new Set([
    ...localMap.keys(),
    ...remoteMap.keys(),
    ...Object.keys(localTombstones || {}),
    ...Object.keys(remoteTombstones || {})
  ]);

  const mergedVisits = [];
  const mergedTombstones = {};
  let addedFromRemote = 0;
  let updatedFromRemote = 0;
  let deletedLocally = 0;
  let changedRemote = false;

  for (const id of allIds) {
    const local = localMap.get(id) || null;
    const remote = remoteMap.get(id) || null;
    const localDel = Number(localTombstones?.[id]) || 0;
    const remoteDel = Number(remoteTombstones?.[id]) || 0;
    const maxDel = Math.max(localDel, remoteDel);

    const localTs = local ? Number(local.updatedAt) || Number(local.createdAt) || 0 : -1;
    const remoteTs = remote ? Number(remote.updatedAt) || Number(remote.createdAt) || 0 : -1;
    const latestVisit = remoteTs > localTs ? remote : local;
    const latestTs = Math.max(localTs, remoteTs);

    if (maxDel > 0 && (!latestVisit || maxDel >= latestTs)) {
      mergedTombstones[id] = maxDel;
      if (local) deletedLocally += 1;
      if (remote || maxDel > remoteDel) changedRemote = true;
      continue;
    }

    if (latestVisit) {
      mergedVisits.push(latestVisit);
      if (!local && remote) {
        addedFromRemote += 1;
      } else if (local && remote && remoteTs > localTs) {
        updatedFromRemote += 1;
      } else if (local && (!remote || localTs > remoteTs)) {
        changedRemote = true;
      }
      if (remoteDel > 0 && latestTs > remoteDel) {
        changedRemote = true;
      }
    }
  }

  mergedVisits.sort((a, b) => {
    const dateCmp = String(b.visitDate || '').localeCompare(String(a.visitDate || ''));
    if (dateCmp !== 0) return dateCmp;
    return (b.createdAt || 0) - (a.createdAt || 0);
  });

  const changedLocal = addedFromRemote > 0 || updatedFromRemote > 0 || deletedLocally > 0;

  return {
    visits: mergedVisits,
    tombstones: mergedTombstones,
    changedLocal,
    changedRemote,
    stats: {
      addedFromRemote,
      updatedFromRemote,
      deletedLocally
    }
  };
}

/**
 * Build a URL carrying the Google OAuth Client ID in the hash so users can
 * easily transfer their sync setup from Mac/PC to Smartphone (never logged to servers).
 */
export function buildDeviceSetupUrl(currentHref, clientId) {
  const url = new URL(currentHref);
  url.hash = clientId ? `gclient=${encodeURIComponent(clientId.trim())}` : '';
  return url.toString();
}

/**
 * Extract `#gclient=...` or `?gclient=...` if present in a URL/Location object.
 */
export function extractClientIdFromLocation(locationLike) {
  try {
    const hash = String(locationLike?.hash || '');
    const hashMatch = hash.match(/gclient=([^&]+)/);
    if (hashMatch?.[1]) {
      return decodeURIComponent(hashMatch[1]).trim();
    }
    const search = String(locationLike?.search || '');
    const params = new URLSearchParams(search);
    const q = params.get('gclient');
    return q ? q.trim() : null;
  } catch {
    return null;
  }
}

let gsiScriptPromise = null;

function loadGoogleIdentityScript() {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('ブラウザ環境が必要です。'));
  }
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gsiScriptPromise) return gsiScriptPromise;

  gsiScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gsiScriptPromise = null;
      reject(new Error('Google認証スクリプトを読み込めませんでした（オフラインの可能性があります）。'));
    };
    document.head.appendChild(script);
  });
  return gsiScriptPromise;
}

export class GoogleDriveSyncClient {
  constructor() {
    this.accessToken = null;
    this.expiresAt = 0;
    this.tokenClient = null;
    this.activeClientId = '';
    this.restoreSessionToken();
  }

  restoreSessionToken() {
    try {
      if (typeof sessionStorage === 'undefined') return;
      const raw = sessionStorage.getItem(TOKEN_SESSION_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed?.token && parsed?.expiresAt > Date.now() + 60_000) {
        this.accessToken = parsed.token;
        this.expiresAt = parsed.expiresAt;
        this.activeClientId = parsed.clientId || '';
      }
    } catch {
      // Ignore invalid session token
    }
  }

  persistSessionToken() {
    try {
      if (typeof sessionStorage === 'undefined') return;
      if (!this.accessToken) {
        sessionStorage.removeItem(TOKEN_SESSION_KEY);
        return;
      }
      sessionStorage.setItem(
        TOKEN_SESSION_KEY,
        JSON.stringify({
          token: this.accessToken,
          expiresAt: this.expiresAt,
          clientId: this.activeClientId
        })
      );
    } catch {
      // Ignore storage error
    }
  }

  hasValidToken(clientId) {
    return (
      Boolean(this.accessToken) &&
      this.activeClientId === clientId &&
      Date.now() < this.expiresAt - 60_000
    );
  }

  disconnect() {
    const token = this.accessToken;
    this.accessToken = null;
    this.expiresAt = 0;
    this.persistSessionToken();
    if (token && window.google?.accounts?.oauth2?.revoke) {
      try {
        window.google.accounts.oauth2.revoke(token, () => {});
      } catch {
        // Ignore
      }
    }
  }

  async ensureToken(clientId, { interactive = true } = {}) {
    const trimmed = String(clientId || '').trim();
    if (!trimmed) {
      throw new Error('Google OAuth クライアントIDを設定してください。');
    }
    if (this.hasValidToken(trimmed)) {
      return this.accessToken;
    }

    await loadGoogleIdentityScript();

    return new Promise((resolve, reject) => {
      const tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: trimmed,
        scope: DRIVE_SCOPE,
        callback: (resp) => {
          if (resp?.error) {
            reject(new Error(`Google認証エラー: ${resp.error_description || resp.error}`));
            return;
          }
          if (!resp?.access_token) {
            reject(new Error('アクセストークンを取得できませんでした。'));
            return;
          }
          this.accessToken = resp.access_token;
          this.expiresAt = Date.now() + (Number(resp.expires_in) || 3600) * 1000;
          this.activeClientId = trimmed;
          this.persistSessionToken();
          resolve(this.accessToken);
        },
        error_callback: (err) => {
          reject(new Error(err?.message || 'Google認証がキャンセルされました。'));
        }
      });

      this.tokenClient = tokenClient;
      tokenClient.requestAccessToken({ prompt: interactive ? 'consent' : '' });
    });
  }

  handleUnauthorized() {
    this.accessToken = null;
    this.expiresAt = 0;
    this.persistSessionToken();
    throw new Error('Google認証の有効期限が切れました。再接続してください。');
  }

  async findSyncFileId(token) {
    const q = encodeURIComponent(`name='${SYNC_FILENAME}' and trashed=false`);
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&orderBy=modifiedTime%20desc&fields=files(id,name,modifiedTime)&pageSize=5`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (res.status === 401) {
      this.handleUnauthorized();
    }
    if (!res.ok) {
      throw new Error(`Googleドライブ検索エラー (${res.status})`);
    }
    const data = await res.json();
    return data.files?.[0]?.id || null;
  }

  async downloadSyncPayload(token, fileId) {
    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (res.status === 401) {
      this.handleUnauthorized();
    }
    if (!res.ok) {
      throw new Error(`同期データ取得エラー (${res.status})`);
    }
    const data = await res.json();
    return {
      visits: Array.isArray(data?.visits) ? data.visits : [],
      tombstones: data?.tombstones && typeof data.tombstones === 'object' ? data.tombstones : {}
    };
  }

  async uploadSyncPayload(token, fileId, payload) {
    const bodyJson = JSON.stringify({
      app: 'mogulog',
      version: 2,
      updatedAt: new Date().toISOString(),
      visits: payload.visits,
      tombstones: payload.tombstones
    });

    if (fileId) {
      const res = await fetch(
        `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=media`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          body: bodyJson
        }
      );
      if (res.status === 401) {
        this.handleUnauthorized();
      }
      if (!res.ok) {
        throw new Error(`Googleドライブ更新エラー (${res.status})`);
      }
      return fileId;
    }

    const boundary = `mogulog_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const metadata = JSON.stringify({
      name: SYNC_FILENAME,
      parents: ['appDataFolder'],
      mimeType: 'application/json'
    });
    const multipartBody =
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${metadata}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${bodyJson}\r\n` +
      `--${boundary}--`;

    const res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`
      },
      body: multipartBody
    });
    if (res.status === 401) {
      this.handleUnauthorized();
    }
    if (!res.ok) {
      throw new Error(`Googleドライブ新規作成エラー (${res.status})`);
    }
    const created = await res.json();
    return created.id;
  }

  /**
   * Perform full two-way sync with Google Drive AppData.
   */
  async sync(clientId, { visits, tombstones }, { interactive = true } = {}) {
    const token = await this.ensureToken(clientId, { interactive });
    const fileId = await this.findSyncFileId(token);

    if (!fileId) {
      await this.uploadSyncPayload(token, null, { visits, tombstones });
      return {
        visits,
        tombstones,
        changedLocal: false,
        changedRemote: true,
        stats: { addedFromRemote: 0, updatedFromRemote: 0, deletedLocally: 0 }
      };
    }

    const remote = await this.downloadSyncPayload(token, fileId);
    const merged = mergeSyncPayloads({
      localVisits: visits,
      localTombstones: tombstones,
      remoteVisits: remote.visits,
      remoteTombstones: remote.tombstones
    });

    if (merged.changedRemote) {
      await this.uploadSyncPayload(token, fileId, {
        visits: merged.visits,
        tombstones: merged.tombstones
      });
    }

    return merged;
  }
}
