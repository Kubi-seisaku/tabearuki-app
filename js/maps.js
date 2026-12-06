/**
 * Google Maps URL parsing, deep-link builders, geolocation,
 * and interactive map rendering (Leaflet + offline Canvas/SVG fallback).
 */

const SHORT_MAPS_HOST_RE = /^(?:maps\.app\.goo\.gl|goo\.gl|g\.co)$/i;

const JP_PREF_BY_ISO = {
  'JP-01': '北海道', 'JP-02': '青森県', 'JP-03': '岩手県', 'JP-04': '宮城県', 'JP-05': '秋田県',
  'JP-06': '山形県', 'JP-07': '福島県', 'JP-08': '茨城県', 'JP-09': '栃木県', 'JP-10': '群馬県',
  'JP-11': '埼玉県', 'JP-12': '千葉県', 'JP-13': '東京都', 'JP-14': '神奈川県', 'JP-15': '新潟県',
  'JP-16': '富山県', 'JP-17': '石川県', 'JP-18': '福井県', 'JP-19': '山梨県', 'JP-20': '長野県',
  'JP-21': '岐阜県', 'JP-22': '静岡県', 'JP-23': '愛知県', 'JP-24': '三重県', 'JP-25': '滋賀県',
  'JP-26': '京都府', 'JP-27': '大阪府', 'JP-28': '兵庫県', 'JP-29': '奈良県', 'JP-30': '和歌山県',
  'JP-31': '鳥取県', 'JP-32': '島根県', 'JP-33': '岡山県', 'JP-34': '広島県', 'JP-35': '山口県',
  'JP-36': '徳島県', 'JP-37': '香川県', 'JP-38': '愛媛県', 'JP-39': '高知県', 'JP-40': '福岡県',
  'JP-41': '佐賀県', 'JP-42': '長崎県', 'JP-43': '熊本県', 'JP-44': '大分県', 'JP-45': '宮崎県',
  'JP-46': '鹿児島県', 'JP-47': '沖縄県'
};

function parseDmsCoords(input) {
  const dmsRe = /(\d{1,3})°\s*(\d{1,2})['′]\s*(\d{1,2}(?:\.\d+)?)["″]?\s*([NSns])\s*[,/\s]+\s*(\d{1,3})°\s*(\d{1,2})['′]\s*(\d{1,2}(?:\.\d+)?)["″]?\s*([EWew])/;
  const m = input.match(dmsRe);
  if (!m) return null;
  let lat = Number(m[1]) + Number(m[2]) / 60 + Number(m[3]) / 3600;
  let lng = Number(m[5]) + Number(m[6]) / 60 + Number(m[7]) / 3600;
  if (m[4].toUpperCase() === 'S') lat = -lat;
  if (m[8].toUpperCase() === 'W') lng = -lng;
  lat = Number(lat.toFixed(7));
  lng = Number(lng.toFixed(7));
  return isValidLatLng(lat, lng) ? { lat, lng } : null;
}

function cleanSharedText(text) {
  return String(text || '')
    .replace(/Google\s*マップで共有|Shared from Google Maps|Google\s*Maps/gi, '')
    .replace(/^[\s·・\-:：]+|[\s·・\-:：]+$/g, '')
    .trim();
}

function extractCoordSuffix(text) {
  const raw = String(text || '').trim();
  const m = raw.match(/^(.*?)\s*(?:loc:)?(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)$/i);
  if (!m) return null;
  const pLat = Number(m[2]);
  const pLng = Number(m[3]);
  if (!isValidLatLng(pLat, pLng)) return null;
  return {
    lat: pLat,
    lng: pLng,
    label: m[1].trim() || null
  };
}

function stripTrailingUrlPunctuation(rawUrl) {
  let u = String(rawUrl || '').replace(/[.,;!?\]>]+$/, '');
  while (u.endsWith(')')) {
    const opens = (u.match(/\(/g) || []).length;
    const closes = (u.match(/\)/g) || []).length;
    if (closes > opens) {
      u = u.slice(0, -1).replace(/[.,;!?\]>]+$/, '');
    } else {
      break;
    }
  }
  return u;
}

/**
 * Parse coordinates and optional place name / query from various Google Maps URL formats,
 * share sheet text, or raw "lat, lng" / DMS text.
 * @param {string} rawInput
 * @returns {{ lat: number | null, lng: number | null, placeName: string | null, query: string | null, url: string | null, isShortUrl: boolean, placeId: string | null, sharedText: string | null }}
 */
export function parseGoogleMapsInput(rawInput) {
  const input = String(rawInput || '').trim();
  if (!input) {
    return {
      lat: null,
      lng: null,
      placeName: null,
      query: null,
      url: null,
      isShortUrl: false,
      placeId: null,
      cid: null,
      sharedText: null
    };
  }

  let lat = null;
  let lng = null;
  let placeName = null;
  let query = null;
  let extractedUrl = null;
  let isShortUrl = false;
  let placeId = null;
  let cid = null;
  let sharedText = null;

  // 1. Raw coordinate pair e.g. "35.658034, 139.701636" or "35.658034、139.701636"
  const normalizedCoordInput = input.replace(/[０-９．－＋]/g, (ch) =>
    ch === '．' ? '.' : ch === '－' ? '-' : ch === '＋' ? '+' : String.fromCharCode(ch.charCodeAt(0) - 0xfee0)
  );
  const rawCoordMatch = normalizedCoordInput.match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,、，\s]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (rawCoordMatch) {
    const parsedLat = Number(rawCoordMatch[1]);
    const parsedLng = Number(rawCoordMatch[2]);
    if (isValidLatLng(parsedLat, parsedLng)) {
      return {
        lat: parsedLat,
        lng: parsedLng,
        placeName: null,
        query: null,
        url: null,
        isShortUrl: false,
        placeId: null,
        cid: null,
        sharedText: null
      };
    }
  }

  // 1b. DMS coordinate pair e.g. 35°39'28.9"N 139°42'05.9"E
  const dms = parseDmsCoords(input);
  if (dms && !/https?:\/\//i.test(input)) {
    return {
      lat: dms.lat,
      lng: dms.lng,
      placeName: null,
      query: null,
      url: null,
      isShortUrl: false,
      placeId: null,
      cid: null,
      sharedText: null
    };
  }

  // Handle single-line URLs copied from browser address bars with decoded spaces (e.g. /maps/place/味処 玉峰/@lat,lng)
  if (!/[\r\n]/.test(input) && /^https?:\/\/[^\r\n]*\s+[^\r\n]*(?:\/@|\/data=|!3d|!1d|\?|&)/i.test(input)) {
    extractedUrl = stripTrailingUrlPunctuation(input).replace(/ /g, '%20');
  } else {
    // Extract URL even when wrapped inside share text (e.g. "麺処 琥珀\nhttps://maps.app.goo.gl/...")
    const urlMatch = input.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/i);
    if (urlMatch) {
      extractedUrl = stripTrailingUrlPunctuation(urlMatch[0]);
      const remainder = cleanSharedText(input.replace(urlMatch[0], ' '));
      if (remainder) {
        sharedText = remainder;
        const firstLine = remainder
          .split(/[\r\n·]+/)
          .map((s) => s.trim())
          .filter(Boolean)[0];
        if (firstLine) {
          placeName = firstLine;
        }
      }
    }
  }

  const parseTarget = extractedUrl || input;

  // 2. !3dLAT!4dLNG (most accurate pin location in Google Maps place URLs)
  const bangMatch = parseTarget.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/) ||
    input.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (bangMatch) {
    const pLat = Number(bangMatch[1]);
    const pLng = Number(bangMatch[2]);
    if (isValidLatLng(pLat, pLng)) {
      lat = pLat;
      lng = pLng;
    }
  }

  // 2b. !1dLNG!2dLAT fallback when !3d/!4d is absent
  if (lat === null || lng === null) {
    const bangAltMatch = parseTarget.match(/!1d(-?\d+(?:\.\d+)?)!2d(-?\d+(?:\.\d+)?)/) ||
      input.match(/!1d(-?\d+(?:\.\d+)?)!2d(-?\d+(?:\.\d+)?)/);
    if (bangAltMatch) {
      const pLng = Number(bangAltMatch[1]);
      const pLat = Number(bangAltMatch[2]);
      if (isValidLatLng(pLat, pLng)) {
        lat = pLat;
        lng = pLng;
      }
    }
  }

  // 3. @LAT,LNG,ZOOM in Google Maps URLs
  if (lat === null || lng === null) {
    const atMatch = parseTarget.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/) ||
      input.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
    if (atMatch) {
      const pLat = Number(atMatch[1]);
      const pLng = Number(atMatch[2]);
      if (isValidLatLng(pLat, pLng)) {
        lat = pLat;
        lng = pLng;
      }
    }
  }

  // 4. Query parameters (?q=..., ?query=..., ?ll=..., ?center=..., ?destination=..., ?query_place_id=...)
  if (extractedUrl) {
    try {
      const urlObj = new URL(extractedUrl);
      isShortUrl = SHORT_MAPS_HOST_RE.test(urlObj.hostname);

      const pidParam = urlObj.searchParams.get('query_place_id') || urlObj.searchParams.get('place_id');
      if (pidParam) {
        placeId = pidParam.trim();
      }
      const cidParam = urlObj.searchParams.get('cid');
      if (cidParam && /^\d+$/.test(cidParam.trim())) {
        cid = cidParam.trim();
      }

      const qParam =
        urlObj.searchParams.get('q') ||
        urlObj.searchParams.get('query') ||
        urlObj.searchParams.get('destination') ||
        urlObj.searchParams.get('daddr');

      if (qParam) {
        const cleanedQ = qParam.replace(/\+/g, ' ').trim();
        if (/^place_id:/i.test(cleanedQ)) {
          placeId = placeId || cleanedQ.replace(/^place_id:/i, '').trim();
        } else {
          const coordInfo = extractCoordSuffix(cleanedQ);
          if (coordInfo) {
            if (lat === null || lng === null) {
              lat = coordInfo.lat;
              lng = coordInfo.lng;
            }
            if (coordInfo.label && !placeName) {
              placeName = coordInfo.label;
            }
          } else {
            query = cleanedQ;
          }
        }
      }

      if (lat === null || lng === null) {
        const llParam =
          urlObj.searchParams.get('ll') ||
          urlObj.searchParams.get('sll') ||
          urlObj.searchParams.get('center');
        if (llParam) {
          const llInfo = extractCoordSuffix(llParam.replace(/\+/g, ' ').trim());
          if (llInfo) {
            lat = llInfo.lat;
            lng = llInfo.lng;
          }
        }
      }

      // Extract place name from /maps/place/NAME/
      const placePathMatch = urlObj.pathname.match(/\/maps\/place\/([^/]+)/);
      if (placePathMatch && placePathMatch[1] && !placePathMatch[1].startsWith('@')) {
        let decodedPlace = '';
        try {
          decodedPlace = decodeURIComponent(placePathMatch[1].replace(/\+/g, ' ')).trim();
        } catch {
          decodedPlace = placePathMatch[1].replace(/\+/g, ' ').trim();
        }
        if (decodedPlace) {
          const dmsPlace = parseDmsCoords(decodedPlace);
          const coordPlace = extractCoordSuffix(decodedPlace);
          if (dmsPlace) {
            if (lat === null || lng === null) {
              lat = dmsPlace.lat;
              lng = dmsPlace.lng;
            }
          } else if (coordPlace && !coordPlace.label) {
            if (lat === null || lng === null) {
              lat = coordPlace.lat;
              lng = coordPlace.lng;
            }
          } else {
            placeName = decodedPlace;
          }
        }
      }

      // Extract search query from /maps/search/QUERY/
      if (!placeName && !query) {
        const searchPathMatch = urlObj.pathname.match(/\/maps\/search\/([^/]+)/);
        if (searchPathMatch && searchPathMatch[1] && !searchPathMatch[1].startsWith('@')) {
          try {
            const decoded = decodeURIComponent(searchPathMatch[1].replace(/\+/g, ' ')).trim();
            const coordInfo = extractCoordSuffix(decoded);
            if (coordInfo) {
              if (lat === null || lng === null) {
                lat = coordInfo.lat;
                lng = coordInfo.lng;
              }
              if (coordInfo.label) placeName = coordInfo.label;
            } else if (decoded) {
              query = decoded;
            }
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // Ignore malformed URL parsing errors
    }
  }

  if (!cid && extractedUrl) {
    const ftidMatch = parseTarget.match(/!1s0x[0-9a-f]+:0x([0-9a-f]+)/i) ||
      input.match(/!1s0x[0-9a-f]+:0x([0-9a-f]+)/i);
    if (ftidMatch) {
      const hex2 = ftidMatch[1];
      const hasKgId = /!16s(?:%2F|\/)g(?:%2F|\/)/i.test(parseTarget) || /!16s(?:%2F|\/)g(?:%2F|\/)/i.test(input);
      const isAddressOnly = Boolean(
        placeName &&
        /^\s*(?:〒\d{3}-?\d{4})?\s*[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+[都道府県].*\d+(?:-\d+)*\s*$/u.test(placeName)
      );
      if (hex2 && !/^0+$/i.test(hex2) && hex2.length <= 16 && (hasKgId || (placeName && !isAddressOnly))) {
        try {
          cid = BigInt(`0x${hex2}`).toString(10);
        } catch {
          // Ignore malformed hex
        }
      }
    }
  }

  if (lat === null && !placeName && !query && !extractedUrl) {
    query = input;
  }

  return {
    lat,
    lng,
    placeName,
    query,
    url: extractedUrl,
    isShortUrl,
    placeId,
    cid,
    sharedText
  };
}

/**
 * Resolve a Google Maps input (including short links like maps.app.goo.gl when local/proxy resolver exists).
 */
export async function resolveGoogleMapsLink(rawInput) {
  const initial = parseGoogleMapsInput(rawInput);
  if (!initial.isShortUrl || !initial.url || isValidLatLng(initial.lat, initial.lng)) {
    return {
      ...initial,
      resolvedUrl: initial.url,
      resolveFailedShortUrl: false
    };
  }

  if (typeof fetch === 'function' && typeof window !== 'undefined' && window.location?.protocol?.startsWith('http')) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 3500) : null;
    try {
      const res = await fetch(`/api/resolve-maps-url?url=${encodeURIComponent(initial.url)}`, {
        signal: controller?.signal
      });
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const data = await res.json();
        if (data?.resolvedUrl) {
          const reparsed = parseGoogleMapsInput(data.resolvedUrl);
          return {
            ...reparsed,
            placeName: reparsed.placeName || data.title || initial.placeName,
            query: reparsed.query || initial.query,
            sharedText: initial.sharedText,
            url: data.resolvedUrl,
            resolvedUrl: data.resolvedUrl,
            isShortUrl: false,
            resolveFailedShortUrl: false
          };
        }
      }
    } catch {
      // Static hosting without /api/resolve-maps-url falls through cleanly
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  return {
    ...initial,
    resolvedUrl: initial.url,
    resolveFailedShortUrl: true
  };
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
  if (visit?.googleMapsUrl && typeof visit.googleMapsUrl === 'string' && visit.googleMapsUrl.trim()) {
    const parsed = parseGoogleMapsInput(visit.googleMapsUrl);
    const rawUrl = parsed.url || (/^https?:\/\//i.test(visit.googleMapsUrl.trim()) ? visit.googleMapsUrl.trim() : '');
    if (rawUrl) {
      try {
        const u = new URL(rawUrl);
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          return u.href;
        }
      } catch {
        // Fall through to structured URL builder
      }
    }
  }
  const placeId = String(visit?.placeId || '').trim();
  const pidParam = placeId ? `&query_place_id=${encodeURIComponent(placeId)}` : '';
  if (isValidLatLng(visit?.lat, visit?.lng)) {
    const queryLabel = visit.name ? `${visit.name} ${visit.lat},${visit.lng}` : `${visit.lat},${visit.lng}`;
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(queryLabel)}${pidParam}`;
  }
  const textQuery = [visit?.name, visit?.address || visit?.area].filter(Boolean).join(' ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(textQuery || '東京 グルメ')}${pidParam}`;
}

function formatExactCoord(n) {
  return String(Number(Number(n).toFixed(8)));
}

/**
 * Build a short, pure-ASCII, linkifier-safe Google Maps URL for SNS sharing (LINE, X, etc.)
 * that preserves shop identity (short URL / CID / Place ID / name + ll) and exact coordinates.
 */
export function buildShareGoogleMapsUrl(visit) {
  const rawSavedUrl = typeof visit?.googleMapsUrl === 'string' ? visit.googleMapsUrl.trim() : '';
  const parsed = rawSavedUrl
    ? parseGoogleMapsInput(rawSavedUrl)
    : { lat: null, lng: null, placeName: null, query: null, url: null, isShortUrl: false, placeId: null, cid: null };
  const parsedUrl = parsed.url || '';

  // 1. Preserve compact short links (e.g. maps.app.goo.gl)
  if (parsed.isShortUrl && parsedUrl && parsedUrl.length <= 100 && /^https?:\/\/[\x21-\x7E]+$/.test(parsedUrl)) {
    return parsedUrl;
  }

  // 2. Preserve or convert Google Maps CID URLs (~47 chars, pure ASCII, opens exact shop listing)
  if (parsed.cid && /^\d+$/.test(parsed.cid)) {
    return `https://maps.google.com/?cid=${parsed.cid}`;
  }

  const hasVisitCoords = isValidLatLng(visit?.lat, visit?.lng);
  const hasParsedCoords = isValidLatLng(parsed.lat, parsed.lng);
  const hasCoords = hasVisitCoords || hasParsedCoords;
  const latStr = hasCoords ? formatExactCoord(hasVisitCoords ? visit.lat : parsed.lat) : '';
  const lngStr = hasCoords ? formatExactCoord(hasVisitCoords ? visit.lng : parsed.lng) : '';
  const placeId = String(visit?.placeId || parsed.placeId || '').trim();
  const name = String(visit?.name || parsed.placeName || parsed.query || '').trim();
  const area = String(visit?.area || '').trim();
  const addr = String(visit?.address || '').trim();

  // 3. Official Place ID link with shop name as query (shows place details & exact Google pin)
  if (placeId) {
    const baseLabel = name || (hasCoords ? `${latStr},${lngStr}` : 'place');
    const fullPidUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(baseLabel)}&query_place_id=${encodeURIComponent(placeId)}`;
    if (fullPidUrl.length <= 140) {
      return fullPidUrl;
    }
    const prefix = 'https://www.google.com/maps/search/?api=1&query=';
    const suffix = `&query_place_id=${encodeURIComponent(placeId)}`;
    const chars = Array.from(baseLabel);
    while (chars.length > 1 && `${prefix}${encodeURIComponent(chars.join(''))}${suffix}`.length > 140) {
      chars.pop();
    }
    const compactPidUrl = `${prefix}${encodeURIComponent(chars.join('') || 'map')}${suffix}`;
    if (compactPidUrl.length <= 140) {
      return compactPidUrl;
    }
  }

  // 4. Non-Google custom URL fallback (when no coordinates or shop name override is needed)
  if (parsedUrl && !hasCoords && !name) {
    try {
      const u = new URL(parsedUrl);
      const isGoogleHost = /(?:^|\.)google\./i.test(u.hostname) || SHORT_MAPS_HOST_RE.test(u.hostname);
      if (!isGoogleHost && (u.protocol === 'http:' || u.protocol === 'https:')) {
        return u.href;
      }
    } catch {
      // Fall through
    }
  }

  // 5. Shop name + compact area + exact ll bias (shows shop listing instead of bare coord pin)
  const shortPrefix = 'https://maps.google.com/?q=';
  const shortArea = area.split(/[・\s]+/).filter(Boolean).pop() || '';
  const nameCandidates = [];
  if (name && shortArea && !name.includes(shortArea)) {
    nameCandidates.push(`${name} ${shortArea}`);
  }
  if (name) {
    nameCandidates.push(name);
  }

  if (hasCoords && nameCandidates.length > 0) {
    const llSuffix = `&ll=${latStr},${lngStr}`;
    for (const q of nameCandidates) {
      const urlWithLl = `${shortPrefix}${encodeURIComponent(q)}${llSuffix}`;
      if (urlWithLl.length <= 140) {
        return urlWithLl;
      }
    }
    const trimmedChars = Array.from(name);
    while (trimmedChars.length > 2 && `${shortPrefix}${encodeURIComponent(trimmedChars.join(''))}${llSuffix}`.length > 140) {
      trimmedChars.pop();
    }
    if (trimmedChars.length >= 2) {
      const trimmedUrl = `${shortPrefix}${encodeURIComponent(trimmedChars.join(''))}${llSuffix}`;
      if (trimmedUrl.length <= 140) {
        return trimmedUrl;
      }
    }
  }

  // 6. Coordinates-only fallback (exact, unrounded precision)
  if (hasCoords) {
    return `${shortPrefix}${latStr},${lngStr}`;
  }

  // 7. Non-Google custom URL when shop name exists without coordinates
  if (parsedUrl) {
    try {
      const u = new URL(parsedUrl);
      const isGoogleHost = /(?:^|\.)google\./i.test(u.hostname) || SHORT_MAPS_HOST_RE.test(u.hostname);
      if (!isGoogleHost && (u.protocol === 'http:' || u.protocol === 'https:')) {
        return u.href;
      }
    } catch {
      // Fall through
    }
  }

  // 8. Text-only fallback kept compact so SNS auto-linkers do not truncate it
  const textCandidates = [];
  if (name && area) textCandidates.push(`${name} ${area}`);
  if (name) textCandidates.push(name);
  textCandidates.push(addr || area || '東京 グルメ');

  for (const q of textCandidates) {
    const candidateUrl = `${shortPrefix}${encodeURIComponent(q)}`;
    if (candidateUrl.length <= 120) {
      return candidateUrl;
    }
  }

  const fallbackText = name || addr || area || '東京 グルメ';
  const chars = Array.from(fallbackText);
  while (chars.length > 1 && `${shortPrefix}${encodeURIComponent(chars.join(''))}`.length > 120) {
    chars.pop();
  }
  return `${shortPrefix}${encodeURIComponent(chars.join('') || '東京')}`;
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
  const placeId = String(visit?.placeId || '').trim();
  const pidParam = placeId ? `&destination_place_id=${encodeURIComponent(placeId)}` : '';
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}&travelmode=walking${pidParam}`;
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
  const match = cleaned.match(/([^\s,、]+?[都道府県])?(?:[^\s,、]+?郡)?([^\s,、]+?[市区町村])/);
  if (match) {
    return [match[1], match[2]].filter(Boolean).join('・').replace(/^[都道府県]/, '');
  }
  const gunMatch = cleaned.match(/([^\s,、]+?[都道府県])?([^\s,、]+?郡)/);
  if (gunMatch) {
    return [gunMatch[1], gunMatch[2]].filter(Boolean).join('・');
  }
  return cleaned.split(/[、,\s]+/).slice(0, 2).join(' ');
}

/**
 * Normalize a Google Maps Places API result (new Place or legacy PlacesService) into unified shape.
 */
export function normalizeGooglePlaceResult(place, index = 0) {
  const isNewPlace =
    typeof place?.displayName === 'string' ||
    typeof place?.displayName?.text === 'string' ||
    Boolean(place?.location);
  const name = isNewPlace
    ? (typeof place.displayName === 'string' ? place.displayName : (place.displayName?.text || ''))
    : (place?.name || '');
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
    lat: isValidLatLng(lat, lng) ? Number(lat.toFixed(7)) : null,
    lng: isValidLatLng(lat, lng) ? Number(lng.toFixed(7)) : null,
    rating,
    userRatingsTotal,
    openNow: typeof openNow === 'boolean' ? openNow : null,
    types,
    categoryGuess: guessCategoryFromPlace(name, types),
    googleMapsUrl: buildGoogleMapsPlaceUrl({
      name,
      lat: isValidLatLng(lat, lng) ? Number(lat.toFixed(7)) : null,
      lng: isValidLatLng(lat, lng) ? Number(lng.toFixed(7)) : null,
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
    item?.namedetails?.['name:ja'] ||
    item?.namedetails?.name ||
    item?.name ||
    addr.shop ||
    addr.amenity ||
    addr.restaurant ||
    addr.cafe ||
    String(item?.display_name || '').split(',')[0] ||
    '名称不明';
  const pref = addr.province || addr.state || JP_PREF_BY_ISO[addr['ISO3166-2-lvl4']] || '';
  const city = addr.city || addr.ward || addr.town || addr.village || '';
  const sub = addr.suburb || addr.quarter || addr.neighbourhood || '';
  const roadParts = [sub, addr.road, addr.house_number].filter((p) => p && p !== city);
  const fullAddress =
    [pref, city, ...roadParts].filter(Boolean).join('') ||
    String(item?.display_name || '')
      .split(',')
      .slice(0, 3)
      .reverse()
      .join('')
      .trim();
  const area = [pref, city || sub].filter(Boolean).join('・') || extractShortAreaFromJapaneseAddress(fullAddress);
  const types = [item?.category, item?.type, addr.amenity, addr.shop].filter(Boolean);

  const valid = isValidLatLng(lat, lng);
  const latFixed = valid ? Number(lat.toFixed(7)) : null;
  const lngFixed = valid ? Number(lng.toFixed(7)) : null;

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

  const latFixed = Number(lat.toFixed(7));
  const lngFixed = Number(lng.toFixed(7));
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
    const cleanupGlobals = () => {
      clearTimeout(timer);
      delete window[cbName];
      window.gm_authFailure = prevAuthFailure;
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanupGlobals();
      googleMapsPromise = null;
      reject(new Error('Google Maps APIの読み込みがタイムアウトしました。'));
    }, 10000);

    window.gm_authFailure = () => {
      if (!settled) {
        settled = true;
        cleanupGlobals();
        googleMapsPromise = null;
        reject(new Error('Google Maps APIキーが無効またはリファラー制限により拒否されました。'));
      }
      if (typeof prevAuthFailure === 'function') prevAuthFailure();
    };

    window[cbName] = () => {
      if (settled) return;
      settled = true;
      cleanupGlobals();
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
      cleanupGlobals();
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

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter'
];

const FOOD_POI_TYPE_RE = /(restaurant|cafe|fast_food|bakery|bar|pub|izakaya|ice_cream|confectionery|pastry|tea|coffee|food_court|deli|seafood|beverages|ramen|sushi|shop)/i;

export function normalizeSearchQuery(raw = '') {
  return String(raw || '')
    .replace(/\u3000/g, ' ')
    .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\s+/g, ' ')
    .trim();
}

function stripBranchSuffix(token = '') {
  return String(token || '')
    .replace(/(?:本店|総本店|支店|駅前店|東口店|西口店|南口店|北口店|店)$/u, '')
    .trim();
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 6000) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetch(url, {
      ...options,
      signal: controller?.signal
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function fetchNominatimSearch(q, { location = null, bounded = false, limit = 10 } = {}) {
  const params = new URLSearchParams({
    q,
    format: 'jsonv2',
    addressdetails: '1',
    namedetails: '1',
    countrycodes: 'jp',
    limit: String(limit),
    'accept-language': 'ja'
  });
  if (isValidLatLng(location?.lat, location?.lng)) {
    const d = bounded ? 0.025 : 0.08;
    params.set('viewbox', `${location.lng - d},${location.lat + d},${location.lng + d},${location.lat - d}`);
    if (bounded) params.set('bounded', '1');
  }
  const res = await fetchWithTimeout(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {}, 6500);
  if (!res.ok) throw new Error(`スポット検索エラー (${res.status})`);
  const data = await res.json();
  return (Array.isArray(data) ? data : []).map((item, idx) => normalizeNominatimResult(item, idx));
}

async function fetchOverpassQuery(overpassQuery, timeoutMs = 5500) {
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const res = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
          body: `data=${encodeURIComponent(overpassQuery)}`
        },
        timeoutMs
      );
      if (!res.ok) continue;
      const data = await res.json();
      if (Array.isArray(data?.elements)) {
        return data.elements;
      }
    } catch {
      // Try next mirror
    }
  }
  return null;
}

function dedupeAndRankPlaces(places, anchorLoc = null) {
  const seen = new Set();
  const unique = [];
  for (const p of places) {
    if (!p || !isValidLatLng(p.lat, p.lng)) continue;
    const key = `${p.name}|${p.lat.toFixed(4)}|${p.lng.toFixed(4)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(p);
  }
  unique.sort((a, b) => {
    const aFood = FOOD_POI_TYPE_RE.test((a.types || []).join(' ')) ? 1 : 0;
    const bFood = FOOD_POI_TYPE_RE.test((b.types || []).join(' ')) ? 1 : 0;
    if (aFood !== bFood) return bFood - aFood;
    if (anchorLoc && isValidLatLng(anchorLoc.lat, anchorLoc.lng)) {
      const da = haversineDistanceKm(anchorLoc.lat, anchorLoc.lng, a.lat, a.lng) ?? 9999;
      const db = haversineDistanceKm(anchorLoc.lat, anchorLoc.lng, b.lat, b.lng) ?? 9999;
      return da - db;
    }
    return 0;
  });
  return unique;
}

function isAreaLikeToken(token) {
  return /(?:都|道|府|県|市|区|町|村|駅|銀座|渋谷|新宿|池袋|表参道|原宿|六本木|恵比寿|中目黒|代官山|上野|浅草|秋葉原|吉祥寺|下北沢|自由が丘|横浜|川崎|大宮|梅田|難波|心斎橋|天王寺|京都|河原町|祇園|名古屋|栄|博多|天神|札幌|仙台|広島|三田|清澄白河|谷中)$/u.test(
    token
  );
}

async function searchViaOsm({ query, location, mode }) {
  if (mode === 'nearby' && !query && isValidLatLng(location?.lat, location?.lng)) {
    const overpassQuery = `
      [out:json][timeout:10];
      (
        node(around:900,${location.lat},${location.lng})[amenity~"^(restaurant|cafe|fast_food|bakery|bar|pub|ice_cream|izakaya)$"][name];
        way(around:900,${location.lat},${location.lng})[amenity~"^(restaurant|cafe|fast_food|bakery|bar|pub|ice_cream|izakaya)$"][name];
      );
      out center 18;
    `;
    const elements = await fetchOverpassQuery(overpassQuery, 6500);
    if (elements && elements.length > 0) {
      const list = elements
        .map((el, idx) => normalizeOverpassElement(el, idx))
        .filter(Boolean);
      list.sort((a, b) => {
        const da = haversineDistanceKm(location.lat, location.lng, a.lat, a.lng) ?? 9999;
        const db = haversineDistanceKm(location.lat, location.lng, b.lat, b.lng) ?? 9999;
        return da - db;
      });
      return list.slice(0, 12);
    }

    // Fallback to Nominatim bounded food search when Overpass is unavailable
    const [restRes, cafeRes] = await Promise.allSettled([
      fetchNominatimSearch('restaurant', { location, bounded: true, limit: 8 }),
      fetchNominatimSearch('cafe', { location, bounded: true, limit: 6 })
    ]);
    const combined = [
      ...(restRes.status === 'fulfilled' ? restRes.value : []),
      ...(cafeRes.status === 'fulfilled' ? cafeRes.value : [])
    ];
    return dedupeAndRankPlaces(combined, location).slice(0, 12);
  }

  const q = normalizeSearchQuery(query);
  if (!q) return [];

  // Stage 1: Direct Nominatim search
  let results = await fetchNominatimSearch(q, { location, bounded: false, limit: 10 });
  const hasFoodHit = results.some((r) => FOOD_POI_TYPE_RE.test((r.types || []).join(' ')));
  if (results.length >= 2 && hasFoodHit) {
    return dedupeAndRankPlaces(results, location).slice(0, 10);
  }

  // Stage 2: Multi-token relaxation (e.g. "ラーメン二郎 三田本店", "ブルーボトルコーヒー 清澄白河", "渋谷 ラーメン")
  const tokens = q.split(/\s+/).filter(Boolean);
  let anchorLoc = location;

  if (tokens.length >= 2) {
    const first = tokens[0];
    const last = tokens[tokens.length - 1];
    const areaCandidate = isAreaLikeToken(first)
      ? first
      : isAreaLikeToken(last)
        ? last
        : stripBranchSuffix(last) || last;
    const shopTokens = areaCandidate === first ? tokens.slice(1) : tokens.slice(0, -1);
    const shopQuery = shopTokens.join(' ').trim();

    if (areaCandidate) {
      try {
        const areaMatches = await fetchNominatimSearch(stripBranchSuffix(areaCandidate) || areaCandidate, {
          limit: 1
        });
        if (areaMatches[0] && isValidLatLng(areaMatches[0].lat, areaMatches[0].lng)) {
          anchorLoc = { lat: areaMatches[0].lat, lng: areaMatches[0].lng };
        }
      } catch {
        // Ignore area lookup errors
      }
    }

    if (shopQuery) {
      const relaxedQueries = Array.from(
        new Set([shopQuery, stripBranchSuffix(shopQuery)].filter(Boolean))
      );
      for (const rq of relaxedQueries) {
        try {
          const boundedHits = anchorLoc
            ? await fetchNominatimSearch(rq, { location: anchorLoc, bounded: true, limit: 8 })
            : [];
          if (boundedHits.length > 0) {
            results = [...results, ...boundedHits];
            break;
          }
          const wideHits = await fetchNominatimSearch(rq, { location: anchorLoc, bounded: false, limit: 8 });
          if (wideHits.length > 0) {
            results = [...results, ...wideHits];
            break;
          }
        } catch {
          // continue fallback
        }
      }
    }
  } else if (tokens.length === 1) {
    const stripped = stripBranchSuffix(tokens[0]);
    if (stripped && stripped !== tokens[0]) {
      try {
        const strippedHits = await fetchNominatimSearch(stripped, { location, bounded: false, limit: 8 });
        results = [...results, ...strippedHits];
      } catch {
        // ignore
      }
    }
  }

  // Stage 3: If still empty and we have an anchor location, try Overpass name regex
  if (results.length === 0 && isValidLatLng(anchorLoc?.lat, anchorLoc?.lng)) {
    const mainToken = stripBranchSuffix(tokens[0] || q) || q;
    const safeRegex = mainToken.replace(/[.*+?^${}()|[\]\\";'\r\n]/g, '');
    if (safeRegex.length >= 2) {
      const ovQuery = `
        [out:json][timeout:8];
        (
          node(around:3000,${anchorLoc.lat},${anchorLoc.lng})["name"~"${safeRegex}",i];
          way(around:3000,${anchorLoc.lat},${anchorLoc.lng})["name"~"${safeRegex}",i];
        );
        out center 10;
      `;
      const elements = await fetchOverpassQuery(ovQuery, 4500);
      if (elements && elements.length > 0) {
        const ovPlaces = elements.map((el, idx) => normalizeOverpassElement(el, idx)).filter(Boolean);
        results = [...results, ...ovPlaces];
      }
    }
  }

  return dedupeAndRankPlaces(results, anchorLoc).slice(0, 10);
}

/**
 * Reverse-geocode coordinates into Japanese address and short area label.
 */
export async function reverseGeocodeCoords(lat, lng) {
  if (!isValidLatLng(lat, lng)) return { address: '', area: '' };
  try {
    const params = new URLSearchParams({
      lat: String(lat),
      lon: String(lng),
      format: 'jsonv2',
      addressdetails: '1',
      'accept-language': 'ja'
    });
    const res = await fetchWithTimeout(`https://nominatim.openstreetmap.org/reverse?${params.toString()}`, {}, 4500);
    if (!res.ok) return { address: '', area: '' };
    const data = await res.json();
    const normalized = normalizeNominatimResult(data);
    return {
      address: normalized.address || '',
      area: normalized.area || ''
    };
  } catch {
    return { address: '', area: '' };
  }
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
          lat: Number(pos.coords.latitude.toFixed(7)),
          lng: Number(pos.coords.longitude.toFixed(7)),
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

    const primaryLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors'
    });

    const fallbackGsiLayer = L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', {
      minZoom: 5,
      maxNativeZoom: 18,
      maxZoom: 19,
      attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener noreferrer">国土地理院</a>'
    });

    let activeLayer = primaryLayer;
    let primaryErrors = 0;
    let fallbackErrors = 0;

    primaryLayer.on('tileerror', () => {
      primaryErrors += 1;
      if (primaryErrors >= 4 && activeLayer === primaryLayer && this.leafletMap) {
        this.leafletMap.removeLayer(primaryLayer);
        activeLayer = fallbackGsiLayer;
        fallbackGsiLayer.addTo(this.leafletMap);
      }
    });

    fallbackGsiLayer.on('tileerror', () => {
      fallbackErrors += 1;
      if (fallbackErrors >= 4 && activeLayer === fallbackGsiLayer && this.mode === 'leaflet') {
        this.switchToVectorFallback();
      }
    });

    primaryLayer.addTo(this.leafletMap);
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
      try {
        const center = this.leafletMap.getCenter();
        const zoom = this.leafletMap.getZoom();
        if (center && isValidLatLng(center.lat, center.lng)) {
          this.vectorState.centerLat = center.lat;
          this.vectorState.centerLng = center.lng;
        }
        if (Number.isFinite(zoom)) {
          this.vectorState.zoom = Math.max(4, Math.min(18, zoom));
        }
      } catch {
        // Ignore if map was not initialized
      }
      this.leafletMap.remove();
      this.leafletMap = null;
      this.markersLayer = null;
    }
    this.mode = 'vector';
    this.initVectorMap();
    this.setVisits(this.visits, this.selectedId);
    this.setSearchResults(this.searchResults, this.selectedSearchId, { fit: false });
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
      this.vectorState.centerLng = Math.max(-180, Math.min(180, this.vectorState.dragOriginLng - dx / scale));
      this.vectorState.centerLat = Math.max(-85, Math.min(85, this.vectorState.dragOriginLat + dy / scale));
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
          lat: Number(Math.max(-85, Math.min(85, this.vectorState.centerLat - py / scale)).toFixed(6)),
          lng: Number(Math.max(-180, Math.min(180, this.vectorState.centerLng + px / scale)).toFixed(6))
        });
      }
    });

    root.addEventListener('pointercancel', () => {
      this.vectorState.dragging = false;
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
      this.leafletMap.invalidateSize({ animate: false });
      setTimeout(() => this.leafletMap?.invalidateSize({ animate: false }), 120);
    } else if (this.vectorRoot) {
      this.renderVectorPins();
    }
  }

  renderLeafletPins() {
    const L = window.L;
    if (!L || !this.markersLayer) return;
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
      marker.bindTooltip(`${escapeHtml(item.name)}${item.rating ? ` (★${escapeHtml(item.rating)})` : ''}`, {
        direction: 'top',
        offset: [0, -30]
      });
      marker.addTo(this.markersLayer);
    });

    this.visits.forEach((visit) => {
      const active = visit.id === this.selectedId;
      const rawThumb = visit.photos?.[0];
      const thumb = isSafeMapThumbSrc(rawThumb) ? escapeHtml(rawThumb.trim()) : '';
      const ratingVal = Math.max(0, Math.min(5, Math.round(Number(visit.rating) || 0)));
      const iconHtml = `
        <div class="leaflet-mogu-pin ${active ? 'is-active' : ''}">
          ${thumb ? `<img src="${thumb}" alt="" />` : `<span>🍽</span>`}
          <div class="pin-rating">★${ratingVal}</div>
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
      marker.bindTooltip(`${escapeHtml(visit.name)} (★${ratingVal})`, { direction: 'top', offset: [0, -44] });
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

      const rawThumb = visit.photos?.[0];
      const thumb = isSafeMapThumbSrc(rawThumb) ? escapeHtml(rawThumb.trim()) : '';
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

function isSafeMapThumbSrc(src) {
  if (typeof src !== 'string') return false;
  const s = src.trim();
  if (!s) return false;
  if (/^data:image\/(?!svg\+xml)[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+$/i.test(s)) return true;
  if (/^(?:\.?\/assets\/|https?:\/\/|blob:)[^\s"'<>]+$/i.test(s)) return true;
  return false;
}

function escapeHtml(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
