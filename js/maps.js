/**
 * Google Maps URL parsing, deep-link builders, geolocation,
 * and interactive map rendering (Leaflet + offline Canvas/SVG fallback).
 */

/**
 * Parse coordinates and optional place name from various Google Maps URL formats
 * or raw "lat, lng" text.
 * @param {string} rawInput
 * @returns {{ lat: number | null, lng: number | null, placeName: string | null, query: string | null }}
 */
export function parseGoogleMapsInput(rawInput) {
  const input = String(rawInput || '').trim();
  if (!input) {
    return { lat: null, lng: null, placeName: null, query: null };
  }

  let lat = null;
  let lng = null;
  let placeName = null;
  let query = null;

  // 1. Raw coordinate pair e.g. "35.658034, 139.701636"
  const rawCoordMatch = input.match(/^(-?\d{1,2}\.\d+)\s*[,\s]\s*(-?\d{1,3}\.\d+)$/);
  if (rawCoordMatch) {
    const parsedLat = Number(rawCoordMatch[1]);
    const parsedLng = Number(rawCoordMatch[2]);
    if (isValidLatLng(parsedLat, parsedLng)) {
      return { lat: parsedLat, lng: parsedLng, placeName: null, query: null };
    }
  }

  // 2. !3dLAT!4dLNG (most accurate pin location in Google Maps place URLs)
  const bangMatch = input.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if (bangMatch) {
    const pLat = Number(bangMatch[1]);
    const pLng = Number(bangMatch[2]);
    if (isValidLatLng(pLat, pLng)) {
      lat = pLat;
      lng = pLng;
    }
  }

  // 3. @LAT,LNG,ZOOM in Google Maps URLs
  if (lat === null || lng === null) {
    const atMatch = input.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
    if (atMatch) {
      const pLat = Number(atMatch[1]);
      const pLng = Number(atMatch[2]);
      if (isValidLatLng(pLat, pLng)) {
        lat = pLat;
        lng = pLng;
      }
    }
  }

  // 4. Query parameters (?q=lat,lng or ?ll=lat,lng or ?query=...)
  try {
    if (/^https?:\/\//i.test(input)) {
      const urlObj = new URL(input);
      const qParam = urlObj.searchParams.get('q') || urlObj.searchParams.get('query') || urlObj.searchParams.get('ll');
      if (qParam) {
        const qCoord = qParam.match(/^(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)$/);
        if (qCoord && (lat === null || lng === null)) {
          const pLat = Number(qCoord[1]);
          const pLng = Number(qCoord[2]);
          if (isValidLatLng(pLat, pLng)) {
            lat = pLat;
            lng = pLng;
          }
        } else {
          query = qParam;
        }
      }

      // Extract place name from /maps/place/NAME/
      const placePathMatch = urlObj.pathname.match(/\/maps\/place\/([^/]+)/);
      if (placePathMatch && placePathMatch[1]) {
        placeName = decodeURIComponent(placePathMatch[1].replace(/\+/g, ' '));
      }
    }
  } catch {
    // Ignore malformed URL parsing errors and treat as plain search text
  }

  if (lat === null && !placeName && !query && !/^https?:\/\//i.test(input)) {
    query = input;
  }

  return { lat, lng, placeName, query };
}

export function isValidLatLng(lat, lng) {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Build a Google Maps link for viewing a shop without needing any API key.
 * Preserves an explicit Google Maps URL if provided, otherwise creates an official search link.
 */
export function buildGoogleMapsUrl(visit) {
  if (visit?.googleMapsUrl && /^https?:\/\//i.test(visit.googleMapsUrl.trim())) {
    return visit.googleMapsUrl.trim();
  }
  if (isValidLatLng(visit?.lat, visit?.lng)) {
    const queryLabel = visit.name ? `${visit.name} ${visit.lat},${visit.lng}` : `${visit.lat},${visit.lng}`;
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(queryLabel)}`;
  }
  const textQuery = [visit?.name, visit?.address || visit?.area].filter(Boolean).join(' ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(textQuery || '東京 グルメ')}`;
}

/**
 * Build a Google Maps turn-by-turn directions link.
 */
export function buildGoogleMapsDirectionsUrl(visit) {
  let destination = '';
  if (isValidLatLng(visit?.lat, visit?.lng)) {
    destination = `${visit.lat},${visit.lng}`;
  } else {
    destination = [visit?.name, visit?.address || visit?.area].filter(Boolean).join(' ');
  }
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}&travelmode=walking`;
}

/**
 * Build a Google Maps search URL for finding a shop to copy its link.
 */
export function buildGoogleMapsSearchHelperUrl(keyword, location = null) {
  const q = String(keyword || '').trim();
  if (isValidLatLng(location?.lat, location?.lng)) {
    const query = q ? `${q}` : '近くの飲食店';
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}&center=${location.lat},${location.lng}`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q || '近くの飲食店')}`;
}

/**
 * Build an accurate Google Maps link for a searched place (using place_id when available).
 */
export function buildGoogleMapsPlaceUrl({ name = '', lat = null, lng = null, placeId = '' } = {}) {
  const validCoords = isValidLatLng(lat, lng);
  const query = validCoords
    ? (name ? `${name} ${lat},${lng}` : `${lat},${lng}`)
    : (name || '日本 飲食店');
  let url = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
  if (placeId) {
    url += `&query_place_id=${encodeURIComponent(placeId)}`;
  }
  return url;
}

/**
 * Build optional Google Maps Embed API URL when user supplies an API key in settings.
 */
export function buildGoogleMapsEmbedUrl(visit, apiKey) {
  if (!apiKey || !apiKey.trim()) return null;
  let q = '';
  if (visit?.placeId) {
    q = `place_id:${visit.placeId}`;
  } else if (visit?.name && (visit?.area || visit?.address)) {
    q = `${visit.name} ${visit.address || visit.area}`;
  } else if (isValidLatLng(visit?.lat, visit?.lng)) {
    q = `${visit.lat},${visit.lng}`;
  } else {
    q = visit?.name || '';
  }
  if (!q) return null;
  return `https://www.google.com/maps/embed/v1/place?key=${encodeURIComponent(apiKey.trim())}&q=${encodeURIComponent(q)}`;
}

/**
 * Guess a Mogulog category from shop name and place types/tags.
 */
export function guessCategoryFromPlace(name = '', types = []) {
  const text = `${name} ${(types || []).join(' ')}`.toLowerCase();
  if (/ramen|noodle|udon|soba|ラーメン|らぁ麺|らーめん|つけ麺|うどん|そば|中華そば|麺処|麺屋|製麺/.test(text)) {
    return 'ラーメン・麺';
  }
  if (/bakery|bread|croissant|パン|ベーカリー|ブーランジェリー/.test(text)) {
    return 'パン・ベーカリー';
  }
  if (/cafe|coffee|bakery_cafe|dessert|ice_cream|tea|スイーツ|カフェ|珈琲|コーヒー|喫茶|抹茶|パフェ|ケーキ|クレープ|ジェラート/.test(text)) {
    return 'カフェ・スイーツ';
  }
  if (/izakaya|bar|pub|yakitori|酒|焼鳥|焼き鳥|居酒屋|バル|もつ焼き|立ち飲み/.test(text)) {
    return '居酒屋・焼き鳥';
  }
  if (/curry|indian|thai|ethnic|asian|カレー|スパイス|エスニック|タイ料理|インド/.test(text)) {
    return 'カレー・エスニック';
  }
  if (/japanese|sushi|donburi|tempura|teishoku|和食|定食|寿司|鮨|天ぷら|丼|おにぎり/.test(text)) {
    return '和食・定食';
  }
  if (/fast_food|street_food|takoyaki|taiyaki|dango|たこ焼き|たい焼き|団子|コロッケ|食べ歩き|屋台|肉まん/.test(text)) {
    return '食べ歩き軽食';
  }
  return 'その他';
}

function extractShortAreaFromJapaneseAddress(address = '') {
  const cleaned = String(address)
    .replace(/^日本[、,\s]*/g, '')
    .replace(/〒?\d{3}-?\d{4}\s*/g, '')
    .trim();
  const match = cleaned.match(/([^\s,、]+?[都道府県])?([^\s,、]+?[市区町村郡])/);
  if (match) {
    return [match[1], match[2]].filter(Boolean).join('・').replace(/^[都道府県]/, '');
  }
  return cleaned.split(/[、,\s]+/).slice(0, 2).join(' ');
}

/**
 * Normalize a Google Maps Places API result (new Place or legacy PlacesService) into unified shape.
 */
export function normalizeGooglePlaceResult(place, index = 0) {
  const isNewPlace = typeof place?.displayName === 'string' || place?.location;
  const name = isNewPlace ? (place.displayName || '') : (place?.name || '');
  const address = isNewPlace
    ? (place.formattedAddress || '')
    : (place?.formatted_address || place?.vicinity || '');
  const rawLoc = isNewPlace ? place.location : place?.geometry?.location;
  const lat = typeof rawLoc?.lat === 'function' ? rawLoc.lat() : Number(rawLoc?.lat);
  const lng = typeof rawLoc?.lng === 'function' ? rawLoc.lng() : Number(rawLoc?.lng);
  const placeId = isNewPlace ? (place.id || '') : (place?.place_id || '');
  const types = Array.isArray(place?.types) ? place.types : [];
  const rating = typeof place?.rating === 'number' ? place.rating : null;
  const userRatingsTotal = isNewPlace
    ? (typeof place.userRatingCount === 'number' ? place.userRatingCount : null)
    : (typeof place?.user_ratings_total === 'number' ? place.user_ratings_total : null);
  const openNow = isNewPlace
    ? (place.regularOpeningHours?.isOpen?.() ?? null)
    : (place?.opening_hours?.isOpen?.() ?? place?.opening_hours?.open_now ?? null);

  return {
    id: `gplace-${placeId || index}-${lat || 0}`,
    source: 'google',
    placeId,
    name: String(name || '名称不明').trim(),
    address: String(address).replace(/^日本[、,\s]*/, '').trim(),
    area: extractShortAreaFromJapaneseAddress(address),
    lat: isValidLatLng(lat, lng) ? Number(lat.toFixed(6)) : null,
    lng: isValidLatLng(lat, lng) ? Number(lng.toFixed(6)) : null,
    rating,
    userRatingsTotal,
    openNow: typeof openNow === 'boolean' ? openNow : null,
    types,
    categoryGuess: guessCategoryFromPlace(name, types),
    googleMapsUrl: buildGoogleMapsPlaceUrl({
      name,
      lat: isValidLatLng(lat, lng) ? Number(lat.toFixed(6)) : null,
      lng: isValidLatLng(lat, lng) ? Number(lng.toFixed(6)) : null,
      placeId
    })
  };
}

/**
 * Normalize an OpenStreetMap Nominatim search item into unified shape.
 */
export function normalizeNominatimResult(item, index = 0) {
  const lat = Number(item?.lat);
  const lng = Number(item?.lon);
  const addr = item?.address || {};
  const rawName =
    item?.name ||
    addr.shop ||
    addr.amenity ||
    addr.restaurant ||
    addr.cafe ||
    String(item?.display_name || '').split(',')[0] ||
    '名称不明';
  const pref = addr.province || addr.state || '';
  const city = addr.city || addr.ward || addr.town || addr.village || addr.suburb || '';
  const road = [addr.suburb || addr.neighbourhood, addr.road, addr.house_number].filter(Boolean).join('');
  const fullAddress = [pref, city, road].filter(Boolean).join('') || String(item?.display_name || '').split(',').slice(0, 3).reverse().join('');
  const area = [pref, city].filter(Boolean).join('・') || extractShortAreaFromJapaneseAddress(fullAddress);
  const types = [item?.category, item?.type, addr.amenity, addr.shop].filter(Boolean);

  const valid = isValidLatLng(lat, lng);
  const latFixed = valid ? Number(lat.toFixed(6)) : null;
  const lngFixed = valid ? Number(lng.toFixed(6)) : null;

  return {
    id: `osm-${item?.osm_type || 'n'}-${item?.osm_id || index}`,
    source: 'osm',
    placeId: '',
    name: String(rawName).trim(),
    address: String(fullAddress).trim(),
    area: String(area).trim(),
    lat: latFixed,
    lng: lngFixed,
    rating: null,
    userRatingsTotal: null,
    openNow: null,
    types,
    categoryGuess: guessCategoryFromPlace(rawName, types),
    googleMapsUrl: buildGoogleMapsPlaceUrl({ name: rawName, lat: latFixed, lng: lngFixed })
  };
}

/**
 * Normalize an Overpass API element into unified shape.
 */
export function normalizeOverpassElement(el, index = 0) {
  const tags = el?.tags || {};
  const lat = Number(el?.lat ?? el?.center?.lat);
  const lng = Number(el?.lon ?? el?.center?.lon);
  const name = tags.name || tags['name:ja'] || '';
  if (!name || !isValidLatLng(lat, lng)) return null;

  const latFixed = Number(lat.toFixed(6));
  const lngFixed = Number(lng.toFixed(6));
  const area = [tags['addr:province'] || tags['addr:prefecture'], tags['addr:city'] || tags['addr:ward'] || tags['addr:suburb']]
    .filter(Boolean)
    .join('・');
  const address = [
    tags['addr:province'] || tags['addr:prefecture'],
    tags['addr:city'],
    tags['addr:ward'],
    tags['addr:suburb'] || tags['addr:quarter'],
    tags['addr:block_number'],
    tags['addr:housenumber']
  ]
    .filter(Boolean)
    .join('');
  const types = [tags.amenity, tags.cuisine, tags.shop].filter(Boolean);

  return {
    id: `overpass-${el.type || 'node'}-${el.id || index}`,
    source: 'osm',
    placeId: '',
    name: String(name).trim(),
    address: address || area || '',
    area,
    lat: latFixed,
    lng: lngFixed,
    rating: null,
    userRatingsTotal: null,
    openNow: null,
    types,
    categoryGuess: guessCategoryFromPlace(name, types),
    googleMapsUrl: buildGoogleMapsPlaceUrl({ name, lat: latFixed, lng: lngFixed })
  };
}

let googleMapsPromise = null;
let googleMapsLoadedKey = '';

function loadGoogleMapsPlacesSdk(apiKey) {
  const key = String(apiKey || '').trim();
  if (!key) return Promise.reject(new Error('Google Maps APIキーが未設定です。'));
  if (typeof window === 'undefined') return Promise.reject(new Error('ブラウザ環境が必要です。'));
  if (window.google?.maps?.places && googleMapsLoadedKey === key) {
    return Promise.resolve(window.google.maps);
  }
  if (googleMapsPromise && googleMapsLoadedKey === key) return googleMapsPromise;

  googleMapsLoadedKey = key;
  googleMapsPromise = new Promise((resolve, reject) => {
    const cbName = `__mogulogGmapsReady_${Date.now()}`;
    let settled = false;
    const prevAuthFailure = window.gm_authFailure;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      delete window[cbName];
      googleMapsPromise = null;
      reject(new Error('Google Maps APIの読み込みがタイムアウトしました。'));
    }, 10000);

    window.gm_authFailure = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        delete window[cbName];
        googleMapsPromise = null;
        reject(new Error('Google Maps APIキーが無効またはリファラー制限により拒否されました。'));
      }
      if (typeof prevAuthFailure === 'function') prevAuthFailure();
    };

    window[cbName] = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      delete window[cbName];
      if (window.google?.maps) {
        resolve(window.google.maps);
      } else {
        googleMapsPromise = null;
        reject(new Error('Google Maps SDKの初期化に失敗しました。'));
      }
    };
    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&libraries=places&language=ja&region=JP&callback=${cbName}`;
    script.async = true;
    script.defer = true;
    script.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      delete window[cbName];
      googleMapsPromise = null;
      reject(new Error('Google Maps APIの読み込みに失敗しました。'));
    };
    document.head.appendChild(script);
  });
  return googleMapsPromise;
}

async function searchViaGooglePlaces({ query, location, apiKey, mode }) {
  const gmaps = await loadGoogleMapsPlacesSdk(apiKey);
  const placesLib = gmaps.places;

  // Try modern Place.searchByText / searchNearby first if supported
  if (placesLib?.Place?.searchByText && (mode !== 'nearby' || query)) {
    const req = {
      textQuery: query || '人気 飲食店 カフェ ラーメン',
      fields: ['id', 'displayName', 'formattedAddress', 'location', 'rating', 'userRatingCount', 'types'],
      language: 'ja',
      region: 'jp',
      maxResultCount: 10
    };
    if (isValidLatLng(location?.lat, location?.lng)) {
      req.locationBias = { center: { lat: location.lat, lng: location.lng }, radius: 2000 };
    }
    const { places } = await placesLib.Place.searchByText(req);
    return (places || []).map((p, idx) => normalizeGooglePlaceResult(p, idx));
  }

  // Fallback to classic PlacesService
  if (placesLib?.PlacesService) {
    const service = new placesLib.PlacesService(document.createElement('div'));
    const results = await new Promise((resolve, reject) => {
      const cb = (res, status) => {
        if (status === placesLib.PlacesServiceStatus.OK || status === placesLib.PlacesServiceStatus.ZERO_RESULTS) {
          resolve(res || []);
        } else {
          reject(new Error(`Google Places APIエラー (${status})`));
        }
      };
      if (mode === 'nearby' && !query && isValidLatLng(location?.lat, location?.lng)) {
        service.nearbySearch(
          {
            location: { lat: location.lat, lng: location.lng },
            radius: 1200,
            type: 'restaurant',
            language: 'ja'
          },
          cb
        );
      } else {
        const req = { query: query || '飲食店', language: 'ja', region: 'jp' };
        if (isValidLatLng(location?.lat, location?.lng)) {
          req.location = { lat: location.lat, lng: location.lng };
          req.radius = 2500;
        }
        service.textSearch(req, cb);
      }
    });
    return results.slice(0, 10).map((p, idx) => normalizeGooglePlaceResult(p, idx));
  }

  throw new Error('Places APIが有効化されていません。');
}

async function searchViaOsm({ query, location, mode }) {
  if (mode === 'nearby' && !query && isValidLatLng(location?.lat, location?.lng)) {
    const overpassQuery = `
      [out:json][timeout:12];
      (
        node(around:900,${location.lat},${location.lng})[amenity~"^(restaurant|cafe|fast_food|bakery|bar|pub|ice_cream|izakaya)$"][name];
        way(around:900,${location.lat},${location.lng})[amenity~"^(restaurant|cafe|fast_food|bakery|bar|pub|ice_cream|izakaya)$"][name];
      );
      out center 18;
    `;
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: `data=${encodeURIComponent(overpassQuery)}`
    });
    if (!res.ok) throw new Error(`周辺スポット検索エラー (${res.status})`);
    const data = await res.json();
    const list = (data?.elements || [])
      .map((el, idx) => normalizeOverpassElement(el, idx))
      .filter(Boolean);

    // Sort nearest first
    list.sort((a, b) => {
      const da = haversineDistanceKm(location.lat, location.lng, a.lat, a.lng) ?? 9999;
      const db = haversineDistanceKm(location.lat, location.lng, b.lat, b.lng) ?? 9999;
      return da - db;
    });
    return list.slice(0, 12);
  }

  const q = String(query || '').trim();
  if (!q) return [];

  const params = new URLSearchParams({
    q,
    format: 'jsonv2',
    addressdetails: '1',
    countrycodes: 'jp',
    limit: '10',
    'accept-language': 'ja'
  });
  if (isValidLatLng(location?.lat, location?.lng)) {
    const d = 0.08;
    params.set('viewbox', `${location.lng - d},${location.lat + d},${location.lng + d},${location.lat - d}`);
  }

  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`);
  if (!res.ok) throw new Error(`スポット検索エラー (${res.status})`);
  const data = await res.json();
  return (Array.isArray(data) ? data : []).map((item, idx) => normalizeNominatimResult(item, idx));
}

/**
 * Search shops & places using Google Maps Places API when an API key is configured,
 * or free OpenStreetMap (Nominatim / Overpass) with automatic Google Maps link generation otherwise.
 */
export async function searchPlaces({ query = '', location = null, apiKey = '', mode = 'text' } = {}) {
  const trimmedKey = String(apiKey || '').trim();
  if (trimmedKey) {
    try {
      const results = await searchViaGooglePlaces({ query, location, apiKey: trimmedKey, mode });
      return { engine: 'google', results, fallbackReason: null };
    } catch (err) {
      const results = await searchViaOsm({ query, location, mode });
      return {
        engine: 'osm',
        results,
        fallbackReason: err?.message || 'Google Places APIにフォールバックしました'
      };
    }
  }
  const results = await searchViaOsm({ query, location, mode });
  return { engine: 'osm', results, fallbackReason: null };
}

/**
 * Haversine distance in km between two coordinates.
 */
export function haversineDistanceKm(lat1, lng1, lat2, lng2) {
  if (!isValidLatLng(lat1, lng1) || !isValidLatLng(lat2, lng2)) return null;
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function getCurrentPositionPromise() {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('お使いのブラウザでは位置情報機能を利用できません。'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracy: Math.round(pos.coords.accuracy || 0)
        });
      },
      (err) => {
        const msgMap = {
          1: '位置情報の利用が許可されませんでした。ブラウザ設定をご確認ください。',
          2: '現在地を取得できませんでした。電波状況をご確認ください。',
          3: '現在地の取得がタイムアウトしました。'
        };
        reject(new Error(msgMap[err.code] || '位置情報の取得に失敗しました。'));
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
    );
  });
}

/**
 * Interactive Map Controller:
 * Uses Leaflet with OpenStreetMap/CartoDB tiles when available,
 * and seamlessly falls back to an interactive SVG/HTML vector pin map when offline.
 */
export class MapController {
  constructor(containerEl, { onSelectVisit, onSelectSearchResult, onPickLocation } = {}) {
    this.container = containerEl;
    this.onSelectVisit = onSelectVisit;
    this.onSelectSearchResult = onSelectSearchResult;
    this.onPickLocation = onPickLocation;
    this.leafletMap = null;
    this.markersLayer = null;
    this.mode = 'auto'; // 'leaflet' | 'vector'
    this.visits = [];
    this.searchResults = [];
    this.selectedId = null;
    this.selectedSearchId = null;
    this.userLocation = null;
    this.vectorState = {
      centerLat: 35.6762,
      centerLng: 139.73,
      zoom: 12,
      dragging: false,
      dragStartX: 0,
      dragStartY: 0,
      dragOriginLat: 35.6762,
      dragOriginLng: 139.73
    };
  }

  init() {
    if (!this.container) return;
    if (typeof window !== 'undefined' && window.L && this.mode !== 'vector') {
      try {
        this.initLeaflet();
        this.mode = 'leaflet';
        return;
      } catch {
        // fallback below
      }
    }
    this.mode = 'vector';
    this.initVectorMap();
  }

  initLeaflet() {
    this.container.innerHTML = '';
    const L = window.L;
    this.leafletMap = L.map(this.container, {
      zoomControl: true,
      attributionControl: true
    }).setView([35.6762, 139.73], 12);

    const tileLayer = L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap &copy; CARTO'
    });

    let tileErrors = 0;
    tileLayer.on('tileerror', () => {
      tileErrors += 1;
      if (tileErrors >= 4 && this.mode === 'leaflet') {
        this.switchToVectorFallback();
      }
    });

    tileLayer.addTo(this.leafletMap);
    this.markersLayer = L.layerGroup().addTo(this.leafletMap);

    if (this.onPickLocation) {
      this.leafletMap.on('click', (e) => {
        this.onPickLocation({
          lat: Number(e.latlng.lat.toFixed(6)),
          lng: Number(e.latlng.lng.toFixed(6))
        });
      });
    }
  }

  switchToVectorFallback() {
    if (this.leafletMap) {
      this.leafletMap.remove();
      this.leafletMap = null;
    }
    this.mode = 'vector';
    this.initVectorMap();
    this.setVisits(this.visits, this.selectedId);
  }

  initVectorMap() {
    this.container.innerHTML = '';
    this.container.classList.add('vector-map-host');

    const root = document.createElement('div');
    root.className = 'vector-map';
    root.innerHTML = `
      <div class="vector-map-grid"></div>
      <div class="vector-map-badge">インタラクティブ・オフライン地図</div>
      <div class="vector-map-controls">
        <button type="button" class="vm-btn" data-zoom="in" aria-label="拡大">＋</button>
        <button type="button" class="vm-btn" data-zoom="out" aria-label="縮小">－</button>
        <button type="button" class="vm-btn" data-zoom="fit" aria-label="全体を表示">⌖</button>
      </div>
      <div class="vector-map-pins"></div>
      <div class="vector-map-scale">ドラッグで移動 / ピンをクリックで詳細</div>
    `;
    this.container.appendChild(root);
    this.vectorRoot = root;
    this.vectorPinsEl = root.querySelector('.vector-map-pins');

    root.querySelector('[data-zoom="in"]').addEventListener('click', (e) => {
      e.stopPropagation();
      this.vectorState.zoom = Math.min(18, this.vectorState.zoom + 1);
      this.renderVectorPins();
    });
    root.querySelector('[data-zoom="out"]').addEventListener('click', (e) => {
      e.stopPropagation();
      this.vectorState.zoom = Math.max(4, this.vectorState.zoom - 1);
      this.renderVectorPins();
    });
    root.querySelector('[data-zoom="fit"]').addEventListener('click', (e) => {
      e.stopPropagation();
      this.fitAllVisits();
    });

    root.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.vm-pin') || e.target.closest('.vector-map-controls')) return;
      this.vectorState.dragging = true;
      this.vectorState.dragStartX = e.clientX;
      this.vectorState.dragStartY = e.clientY;
      this.vectorState.dragOriginLat = this.vectorState.centerLat;
      this.vectorState.dragOriginLng = this.vectorState.centerLng;
      root.setPointerCapture(e.pointerId);
    });

    root.addEventListener('pointermove', (e) => {
      if (!this.vectorState.dragging) return;
      const dx = e.clientX - this.vectorState.dragStartX;
      const dy = e.clientY - this.vectorState.dragStartY;
      const scale = this.getVectorPixelsPerDegree();
      this.vectorState.centerLng = this.vectorState.dragOriginLng - dx / scale;
      this.vectorState.centerLat = this.vectorState.dragOriginLat + dy / scale;
      this.renderVectorPins();
    });

    root.addEventListener('pointerup', (e) => {
      if (!this.vectorState.dragging) return;
      const moved = Math.hypot(e.clientX - this.vectorState.dragStartX, e.clientY - this.vectorState.dragStartY);
      this.vectorState.dragging = false;
      if (moved < 5 && this.onPickLocation) {
        const rect = root.getBoundingClientRect();
        const scale = this.getVectorPixelsPerDegree();
        const px = e.clientX - rect.left - rect.width / 2;
        const py = e.clientY - rect.top - rect.height / 2;
        this.onPickLocation({
          lat: Number((this.vectorState.centerLat - py / scale).toFixed(6)),
          lng: Number((this.vectorState.centerLng + px / scale).toFixed(6))
        });
      }
    });

    root.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.5 : -0.5;
        const nextZoom = Math.max(4, Math.min(18, this.vectorState.zoom + delta));
        if (nextZoom !== this.vectorState.zoom) {
          this.vectorState.zoom = nextZoom;
          this.renderVectorPins();
        }
      },
      { passive: false }
    );
  }

  getVectorPixelsPerDegree() {
    return 18 * Math.pow(2, this.vectorState.zoom - 8);
  }

  getCenter() {
    if (this.mode === 'leaflet' && this.leafletMap) {
      const c = this.leafletMap.getCenter();
      return { lat: Number(c.lat.toFixed(6)), lng: Number(c.lng.toFixed(6)) };
    }
    return {
      lat: Number(this.vectorState.centerLat.toFixed(6)),
      lng: Number(this.vectorState.centerLng.toFixed(6))
    };
  }

  setVisits(visits, selectedId = null) {
    this.visits = (visits || []).filter((v) => isValidLatLng(v.lat, v.lng));
    this.selectedId = selectedId;
    this.rerenderMarkers();
  }

  setSearchResults(results, selectedSearchId = null, { fit = true } = {}) {
    this.searchResults = (results || []).filter((r) => isValidLatLng(r.lat, r.lng));
    this.selectedSearchId = selectedSearchId;
    if (selectedSearchId) this.selectedId = null;
    this.rerenderMarkers();

    if (fit && this.searchResults.length > 0) {
      if (this.mode === 'leaflet' && this.leafletMap && window.L) {
        const bounds = window.L.latLngBounds(this.searchResults.map((r) => [r.lat, r.lng]));
        this.leafletMap.fitBounds(bounds.pad(0.25), { maxZoom: 16 });
      } else if (this.vectorRoot) {
        const lats = this.searchResults.map((r) => r.lat);
        const lngs = this.searchResults.map((r) => r.lng);
        this.vectorState.centerLat = (Math.min(...lats) + Math.max(...lats)) / 2;
        this.vectorState.centerLng = (Math.min(...lngs) + Math.max(...lngs)) / 2;
        this.vectorState.zoom = 14;
        this.renderVectorPins();
      }
    }
  }

  rerenderMarkers() {
    if (this.mode === 'leaflet' && this.leafletMap) {
      this.renderLeafletPins();
    } else if (this.vectorRoot) {
      this.renderVectorPins();
    }
  }

  setUserLocation(coords) {
    this.userLocation = coords;
    if (this.mode === 'leaflet' && this.leafletMap && coords) {
      this.leafletMap.setView([coords.lat, coords.lng], 15, { animate: true });
      this.renderLeafletPins();
    } else if (this.vectorRoot && coords) {
      this.vectorState.centerLat = coords.lat;
      this.vectorState.centerLng = coords.lng;
      this.vectorState.zoom = 14;
      this.renderVectorPins();
    }
  }

  focusVisit(visit) {
    if (!visit || !isValidLatLng(visit.lat, visit.lng)) return;
    this.selectedId = visit.id;
    this.selectedSearchId = null;
    if (this.mode === 'leaflet' && this.leafletMap) {
      this.leafletMap.setView([visit.lat, visit.lng], 15, { animate: true });
      this.renderLeafletPins();
    } else if (this.vectorRoot) {
      this.vectorState.centerLat = visit.lat;
      this.vectorState.centerLng = visit.lng;
      this.vectorState.zoom = Math.max(this.vectorState.zoom, 13);
      this.renderVectorPins();
    }
  }

  focusSearchResult(item) {
    if (!item || !isValidLatLng(item.lat, item.lng)) return;
    this.selectedSearchId = item.id;
    this.selectedId = null;
    if (this.mode === 'leaflet' && this.leafletMap) {
      this.leafletMap.setView([item.lat, item.lng], 16, { animate: true });
      this.renderLeafletPins();
    } else if (this.vectorRoot) {
      this.vectorState.centerLat = item.lat;
      this.vectorState.centerLng = item.lng;
      this.vectorState.zoom = Math.max(this.vectorState.zoom, 14);
      this.renderVectorPins();
    }
  }

  fitAllVisits() {
    const pts = [...this.visits, ...this.searchResults].filter((p) => isValidLatLng(p.lat, p.lng));
    if (!pts.length) return;
    if (this.mode === 'leaflet' && this.leafletMap && window.L) {
      const bounds = window.L.latLngBounds(pts.map((v) => [v.lat, v.lng]));
      this.leafletMap.fitBounds(bounds.pad(0.2), { maxZoom: 15 });
      return;
    }
    const lats = pts.map((v) => v.lat);
    const lngs = pts.map((v) => v.lng);
    this.vectorState.centerLat = (Math.min(...lats) + Math.max(...lats)) / 2;
    this.vectorState.centerLng = (Math.min(...lngs) + Math.max(...lngs)) / 2;
    const span = Math.max(Math.max(...lats) - Math.min(...lats), Math.max(...lngs) - Math.min(...lngs), 0.02);
    if (span > 4) this.vectorState.zoom = 6;
    else if (span > 1) this.vectorState.zoom = 8;
    else if (span > 0.25) this.vectorState.zoom = 11;
    else this.vectorState.zoom = 13;
    this.renderVectorPins();
  }

  invalidateSize() {
    if (this.mode === 'leaflet' && this.leafletMap) {
      setTimeout(() => this.leafletMap.invalidateSize(), 120);
    } else if (this.vectorRoot) {
      this.renderVectorPins();
    }
  }

  renderLeafletPins() {
    const L = window.L;
    this.markersLayer.clearLayers();

    if (this.userLocation && isValidLatLng(this.userLocation.lat, this.userLocation.lng)) {
      L.circleMarker([this.userLocation.lat, this.userLocation.lng], {
        radius: 8,
        color: '#ffffff',
        weight: 3,
        fillColor: '#2563EB',
        fillOpacity: 1
      })
        .bindTooltip('現在地')
        .addTo(this.markersLayer);
    }

    this.searchResults.forEach((item, idx) => {
      const active = item.id === this.selectedSearchId;
      const iconHtml = `
        <div class="leaflet-search-pin ${active ? 'is-active' : ''}">
          <span>${idx + 1}</span>
        </div>
      `;
      const icon = L.divIcon({
        className: 'leaflet-mogu-pin-wrap',
        html: iconHtml,
        iconSize: [34, 34],
        iconAnchor: [17, 34]
      });
      const marker = L.marker([item.lat, item.lng], { icon });
      marker.on('click', () => {
        this.selectedSearchId = item.id;
        this.selectedId = null;
        this.renderLeafletPins();
        if (this.onSelectSearchResult) this.onSelectSearchResult(item);
      });
      marker.bindTooltip(`${item.name}${item.rating ? ` (★${item.rating})` : ''}`, { direction: 'top', offset: [0, -30] });
      marker.addTo(this.markersLayer);
    });

    this.visits.forEach((visit) => {
      const active = visit.id === this.selectedId;
      const thumb = visit.photos?.[0];
      const iconHtml = `
        <div class="leaflet-mogu-pin ${active ? 'is-active' : ''}">
          ${thumb ? `<img src="${thumb}" alt="" />` : `<span>🍽</span>`}
          <div class="pin-rating">★${visit.rating}</div>
        </div>
      `;
      const icon = L.divIcon({
        className: 'leaflet-mogu-pin-wrap',
        html: iconHtml,
        iconSize: [44, 52],
        iconAnchor: [22, 50]
      });

      const marker = L.marker([visit.lat, visit.lng], { icon });
      marker.on('click', () => {
        this.selectedId = visit.id;
        this.selectedSearchId = null;
        this.renderLeafletPins();
        if (this.onSelectVisit) this.onSelectVisit(visit);
      });
      marker.bindTooltip(`${visit.name} (★${visit.rating})`, { direction: 'top', offset: [0, -44] });
      marker.addTo(this.markersLayer);
    });
  }

  renderVectorPins() {
    if (!this.vectorPinsEl || !this.vectorRoot) return;
    const width = this.vectorRoot.clientWidth || 600;
    const height = this.vectorRoot.clientHeight || 400;
    const scale = this.getVectorPixelsPerDegree();
    this.vectorPinsEl.innerHTML = '';

    // Landmark reference labels for orientation
    const landmarks = [
      { name: '渋谷', lat: 35.658, lng: 139.7016 },
      { name: '新宿', lat: 35.6896, lng: 139.7006 },
      { name: '東京駅', lat: 35.6812, lng: 139.7671 },
      { name: '浅草', lat: 35.7148, lng: 139.7967 },
      { name: '京都', lat: 35.0116, lng: 135.7681 },
      { name: '大阪', lat: 34.6937, lng: 135.5023 }
    ];

    landmarks.forEach((lm) => {
      const x = width / 2 + (lm.lng - this.vectorState.centerLng) * scale;
      const y = height / 2 - (lm.lat - this.vectorState.centerLat) * scale;
      if (x > -40 && x < width + 40 && y > -20 && y < height + 20) {
        const tag = document.createElement('div');
        tag.className = 'vm-landmark';
        tag.style.left = `${x}px`;
        tag.style.top = `${y}px`;
        tag.textContent = lm.name;
        this.vectorPinsEl.appendChild(tag);
      }
    });

    if (this.userLocation && isValidLatLng(this.userLocation.lat, this.userLocation.lng)) {
      const ux = width / 2 + (this.userLocation.lng - this.vectorState.centerLng) * scale;
      const uy = height / 2 - (this.userLocation.lat - this.vectorState.centerLat) * scale;
      const dot = document.createElement('div');
      dot.className = 'vm-user-dot';
      dot.style.left = `${ux}px`;
      dot.style.top = `${uy}px`;
      dot.title = '現在地';
      this.vectorPinsEl.appendChild(dot);
    }

    this.searchResults.forEach((item, idx) => {
      const x = width / 2 + (item.lng - this.vectorState.centerLng) * scale;
      const y = height / 2 - (item.lat - this.vectorState.centerLat) * scale;
      const pin = document.createElement('button');
      pin.type = 'button';
      pin.className = `vm-pin vm-search-pin ${item.id === this.selectedSearchId ? 'is-active' : ''}`;
      pin.style.left = `${x}px`;
      pin.style.top = `${y}px`;
      pin.title = item.name;
      pin.innerHTML = `
        <div class="vm-pin-bubble vm-search-bubble">${idx + 1}</div>
        <div class="vm-pin-label">${escapeHtml(item.name)}</div>
      `;
      pin.addEventListener('click', (e) => {
        e.stopPropagation();
        this.selectedSearchId = item.id;
        this.selectedId = null;
        this.renderVectorPins();
        if (this.onSelectSearchResult) this.onSelectSearchResult(item);
      });
      this.vectorPinsEl.appendChild(pin);
    });

    this.visits.forEach((visit) => {
      const x = width / 2 + (visit.lng - this.vectorState.centerLng) * scale;
      const y = height / 2 - (visit.lat - this.vectorState.centerLat) * scale;
      const pin = document.createElement('button');
      pin.type = 'button';
      pin.className = `vm-pin ${visit.id === this.selectedId ? 'is-active' : ''}`;
      pin.style.left = `${x}px`;
      pin.style.top = `${y}px`;
      pin.title = `${visit.name} (★${visit.rating})`;

      const thumb = visit.photos?.[0];
      pin.innerHTML = `
        <div class="vm-pin-bubble">
          ${thumb ? `<img src="${thumb}" alt="" />` : `<span>🍽</span>`}
        </div>
        <div class="vm-pin-label">${escapeHtml(visit.name)}</div>
      `;
      pin.addEventListener('click', (e) => {
        e.stopPropagation();
        this.selectedId = visit.id;
        this.selectedSearchId = null;
        this.renderVectorPins();
        if (this.onSelectVisit) this.onSelectVisit(visit);
      });
      this.vectorPinsEl.appendChild(pin);
    });
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
