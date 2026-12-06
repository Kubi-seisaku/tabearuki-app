/**
 * IndexedDB storage layer + photo compression + JSON export/import + initial sample seed.
 */

const DB_NAME = 'mogulog_db';
const DB_VERSION = 1;
const STORE_NAME = 'visits';
const SEEDED_KEY = 'mogulog_seeded_v1';
const SETTINGS_KEY = 'mogulog_settings_v1';
const TOMBSTONES_KEY = 'mogulog_tombstones_v1';

export const DEFAULT_SETTINGS = {
  googleMapsApiKey: '',
  defaultHashtags: '#食べ歩き #もぐログ #グルメ記録',
  theme: 'light',
  googleClientId: '',
  autoSync: true,
  lastSyncedAt: null
};

export const CATEGORIES = [
  'ラーメン・麺',
  'カフェ・スイーツ',
  'パン・ベーカリー',
  '居酒屋・焼き鳥',
  '和食・定食',
  'カレー・エスニック',
  '食べ歩き軽食',
  'その他'
];

export function isSampleVisit(visit) {
  return Boolean(visit?.isSample || String(visit?.id || '').startsWith('sample-'));
}

export const SAMPLE_VISITS = [
  {
    id: 'sample-ramen-shibuya',
    isSample: true,
    name: '麺処 琥珀（こはく）',
    category: 'ラーメン・麺',
    area: '東京・渋谷 / 神泉',
    address: '東京都渋谷区円山町14-2',
    lat: 35.6569,
    lng: 139.6949,
    googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=35.6569,139.6949',
    visitDate: '2026-11-28',
    rating: 5,
    price: 1250,
    menu: '特製醤油らぁ麺（味玉・炙りチャーシュー）',
    memo: '丸鶏と生醤油の香りが立ち上がる透き通ったスープ。とろとろの半熟味玉と炭火香るチャーシューが絶品で、スープまで完飲してしまった。',
    tags: ['行列あり', 'リピ確', '一人飯'],
    photos: ['./assets/ramen.jpg'],
    createdAt: 1732752000000,
    updatedAt: 1732752000000
  },
  {
    id: 'sample-matcha-omotesando',
    isSample: true,
    name: '茶寮 翠（みどり）',
    category: 'カフェ・スイーツ',
    area: '東京・表参道',
    address: '東京都渋谷区神宮前4-18-5',
    lat: 35.6675,
    lng: 139.7086,
    googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=35.6675,139.7086',
    visitDate: '2026-11-24',
    rating: 5,
    price: 1680,
    menu: '宇治抹茶の極みパフェ＆玉露セット',
    memo: '濃厚な抹茶ソフトにモチモチの白玉、甘さ控えめの粒あんが絶妙なバランス。古民家風の縁側から庭を眺めながら過ごす午後のひとときが最高。',
    tags: ['和スイーツ', '古民家カフェ', '写真映え'],
    photos: ['./assets/matcha.jpg'],
    createdAt: 1732406400000,
    updatedAt: 1732406400000
  },
  {
    id: 'sample-bakery-yanaka',
    isSample: true,
    name: 'Boulangerie 陽だまり',
    category: 'パン・ベーカリー',
    area: '東京・谷中銀座',
    address: '東京都台東区谷中3-11-8',
    lat: 35.7276,
    lng: 139.7654,
    googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=35.7276,139.7654',
    visitDate: '2026-11-19',
    rating: 4,
    price: 980,
    menu: '発酵バターのクロワッサン＆カフェラテ',
    memo: '下町散歩の途中に立ち寄り。焼き立てクロワッサンの層がパリッパリでバターの芳醇な香りが口いっぱいに広がる。テイクアウト食べ歩きにも◎',
    tags: ['朝活', 'テイクアウト', '下町散歩'],
    photos: ['./assets/bakery.jpg'],
    createdAt: 1731974400000,
    updatedAt: 1731974400000
  },
  {
    id: 'sample-yakitori-oimo',
    isSample: true,
    name: '炭火串焼 とり粋',
    category: '居酒屋・焼き鳥',
    area: '東京・新宿 / 思い出横丁',
    address: '東京都新宿区西新宿1-2-7',
    lat: 35.6929,
    lng: 139.6995,
    googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=35.6929,139.6995',
    visitDate: '2026-11-15',
    rating: 5,
    price: 3400,
    menu: 'おまかせ串5本（ねぎま・つくね・ハツ）',
    memo: '備長炭でじっくり焼き上げる香ばしい焼き鳥と継ぎ足しの秘伝タレ。カウンター越しに職人の手捌きを見ながら飲む一杯は格別。',
    tags: ['横丁はしご', '炭火焼', '予約推奨'],
    photos: ['./assets/yakitori.jpg'],
    createdAt: 1731628800000,
    updatedAt: 1731628800000
  }
];

export function formatLocalDate(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isSafeImageSrc(src) {
  if (typeof src !== 'string') return false;
  const s = src.trim();
  if (!s) return false;
  if (/^data:image\/(?!svg\+xml)[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+$/i.test(s)) return true;
  if (/^(?:\.?\/assets\/|https?:\/\/|blob:)[^\s"'<>]+$/i.test(s)) return true;
  return false;
}

let dbPromise = null;

function openDatabase() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      dbPromise = null;
      reject(new Error('IndexedDB is not available'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('visitDate', 'visitDate', { unique: false });
        store.createIndex('category', 'category', { unique: false });
        store.createIndex('rating', 'rating', { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

export async function ensureSeeded() {
  const existing = await getAllVisits();
  if (existing.length > 0) return existing;
  try {
    if (typeof localStorage !== 'undefined' && localStorage.getItem(SEEDED_KEY) === 'cleared') return [];
  } catch {
    // Ignore storage access error
  }

  for (const item of SAMPLE_VISITS) {
    await saveVisit({ ...item, preserveUpdatedAt: true });
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SEEDED_KEY, '1');
    }
  } catch {
    // Ignore storage access error
  }
  return getAllVisits();
}

export async function getAllVisits() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => {
      const items = (req.result || []).sort((a, b) => {
        const dateCmp = String(b.visitDate || '').localeCompare(String(a.visitDate || ''));
        if (dateCmp !== 0) return dateCmp;
        return (b.createdAt || 0) - (a.createdAt || 0);
      });
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveVisit(visit) {
  const db = await openDatabase();
  const now = Date.now();
  const record = {
    ...visit,
    id: visit.id || `visit-${now}-${Math.random().toString(36).slice(2, 7)}`,
    rating: Math.max(1, Math.min(5, Math.round(Number(visit.rating) || 5))),
    tags: Array.isArray(visit.tags) ? visit.tags : [],
    photos: Array.isArray(visit.photos) ? visit.photos : [],
    createdAt: visit.createdAt || now,
    updatedAt: visit.preserveUpdatedAt ? (visit.updatedAt || now) : now
  };
  delete record.preserveUpdatedAt;

  clearTombstone(record.id);

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put(record);
    tx.oncomplete = () => resolve(record);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

export async function deleteVisit(id) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.delete(id);
    tx.oncomplete = () => {
      recordTombstone(id);
      resolve();
    };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

export async function clearAllVisits({ markCleared = true, recordTombstonesForIds = [] } = {}) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.clear();
    tx.oncomplete = () => {
      for (const id of recordTombstonesForIds) {
        recordTombstone(id);
      }
      if (markCleared && typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(SEEDED_KEY, 'cleared');
        } catch {
          // Ignore storage error
        }
      }
      resolve();
    };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

export async function replaceAllVisits(visits) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.clear();
    for (const v of visits) {
      store.put(v);
    }
    tx.oncomplete = () => {
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(SEEDED_KEY, visits.length > 0 ? '1' : 'cleared');
        } catch {
          // Ignore storage error
        }
      }
      resolve();
    };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

export async function restoreSampleVisits() {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(SEEDED_KEY);
    } catch {
      // Ignore storage error
    }
  }
  for (const item of SAMPLE_VISITS) {
    await saveVisit(item);
  }
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(SEEDED_KEY, '1');
    } catch {
      // Ignore storage error
    }
  }
  return getAllVisits();
}

export async function removeSampleVisits() {
  const all = await getAllVisits();
  const sampleIds = all.filter((v) => isSampleVisit(v)).map((v) => v.id);
  for (const id of sampleIds) {
    await deleteVisit(id);
  }
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(SEEDED_KEY, 'cleared');
    } catch {
      // Ignore storage error
    }
  }
  return {
    removedCount: sampleIds.length,
    visits: await getAllVisits()
  };
}

export function loadTombstones() {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(TOMBSTONES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function saveTombstones(map) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(TOMBSTONES_KEY, JSON.stringify(map || {}));
  } catch {
    // Ignore storage quota errors
  }
}

export function recordTombstone(id, ts = Date.now()) {
  if (!id) return;
  const map = loadTombstones();
  map[id] = ts;
  saveTombstones(map);
}

export function clearTombstone(id) {
  if (!id) return;
  const map = loadTombstones();
  if (id in map) {
    delete map[id];
    saveTombstones(map);
  }
}

/**
 * Validate and normalize imported JSON payload.
 */
export function validateImportPayload(rawJsonText) {
  const parsed = JSON.parse(rawJsonText);
  const list = Array.isArray(parsed) ? parsed : parsed?.visits;
  if (!Array.isArray(list)) {
    throw new Error('JSON形式が正しくありません（visits配列が見つかりません）。');
  }

  return list
    .filter((item) => item && typeof item === 'object' && typeof item.name === 'string' && item.name.trim())
    .map((item, index) => {
      const rawLat = item.lat !== null && item.lat !== undefined && item.lat !== '' ? Number(item.lat) : NaN;
      const rawLng = item.lng !== null && item.lng !== undefined && item.lng !== '' ? Number(item.lng) : NaN;
      const validCoords =
        Number.isFinite(rawLat) &&
        Number.isFinite(rawLng) &&
        rawLat >= -90 &&
        rawLat <= 90 &&
        rawLng >= -180 &&
        rawLng <= 180;

      const hasPrice = item.price !== null && item.price !== undefined && item.price !== '';
      const numPrice = hasPrice ? Number(item.price) : NaN;
      const parsedPrice = Number.isFinite(numPrice) && numPrice >= 0 ? numPrice : null;

      const rawUrl = String(item.googleMapsUrl || '').trim();
      const safeGoogleMapsUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : '';

      return {
        id: typeof item.id === 'string' && item.id ? item.id : `import-${Date.now()}-${index}`,
        isSample: Boolean(item.isSample || String(item.id || '').startsWith('sample-')),
        name: item.name.trim(),
        category: CATEGORIES.includes(item.category) ? item.category : 'その他',
        area: String(item.area || '').trim(),
        address: String(item.address || '').trim(),
        lat: validCoords ? rawLat : null,
        lng: validCoords ? rawLng : null,
        placeId: String(item.placeId || '').trim(),
        googleMapsUrl: safeGoogleMapsUrl,
        visitDate: String(item.visitDate || formatLocalDate()),
        rating: Math.max(1, Math.min(5, Math.round(Number(item.rating) || 4))),
        price: parsedPrice,
        menu: String(item.menu || '').trim(),
        memo: String(item.memo || '').trim(),
        tags: Array.isArray(item.tags) ? item.tags.map((t) => String(t).trim()).filter(Boolean) : [],
        photos: Array.isArray(item.photos) ? item.photos.filter((p) => isSafeImageSrc(p)) : [],
        createdAt: Number(item.createdAt) || Date.now(),
        updatedAt: Number(item.updatedAt) || Number(item.createdAt) || Date.now()
      };
    });
}

/**
 * Merge imported visits with existing visits without overwriting newer local edits.
 */
export function mergeImportVisits(existingVisits, importedVisits) {
  const byId = new Map();
  for (const v of existingVisits || []) {
    if (v?.id) byId.set(v.id, v);
  }
  let added = 0;
  let updated = 0;
  for (const imp of importedVisits || []) {
    const prev = byId.get(imp.id);
    if (!prev) {
      byId.set(imp.id, imp);
      added += 1;
    } else if ((imp.updatedAt || 0) > (prev.updatedAt || 0)) {
      byId.set(imp.id, imp);
      updated += 1;
    }
  }
  return {
    merged: Array.from(byId.values()),
    added,
    updated
  };
}

export function buildExportJson(visits) {
  return JSON.stringify(
    {
      app: 'mogulog',
      version: 2,
      exportedAt: new Date().toISOString(),
      count: visits.length,
      visits
    },
    null,
    2
  );
}

/**
 * Resize and compress a user-uploaded image File into a lightweight JPEG Data URL.
 * Uses ObjectURL when available to minimize memory usage on mobile Safari / Android.
 */
export function compressImageFile(file, maxDimension = 1200, quality = 0.8) {
  return new Promise((resolve, reject) => {
    const drawResized = (img, cleanup) => {
      try {
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;
        if (width > maxDimension || height > maxDimension) {
          if (width >= height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const out = canvas.toDataURL('image/jpeg', quality);
        cleanup?.();
        resolve(out);
      } catch (err) {
        cleanup?.();
        reject(err);
      }
    };

    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const objectUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => drawResized(img, () => URL.revokeObjectURL(objectUrl));
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('画像の読み込みに失敗しました。'));
      };
      img.src = objectUrl;
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => drawResized(img);
      img.onerror = () => reject(new Error('画像の読み込みに失敗しました。'));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error('ファイルの読み込みに失敗しました。'));
    reader.readAsDataURL(file);
  });
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  const merged = { ...DEFAULT_SETTINGS, ...settings };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
    }
  } catch {
    // Ignore storage quota errors
  }
  return merged;
}
