import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  parseGoogleMapsInput,
  normalizeSearchQuery,
  searchPlaces,
  reverseGeocodeCoords,
  buildGoogleMapsUrl,
  buildShareGoogleMapsUrl,
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsPlaceUrl,
  buildGoogleMapsEmbedUrl,
  guessCategoryFromPlace,
  normalizeGooglePlaceResult,
  normalizeNominatimResult,
  normalizeOverpassElement,
  haversineDistanceKm,
  isValidLatLng
} from '../js/maps.js';
import {
  formatStars,
  buildShareText,
  buildXShareUrl,
  buildLineShareUrl,
  photoSrcToFile,
  nativeSharePhotos
} from '../js/share.js';
import {
  SAMPLE_VISITS,
  isSampleVisit,
  formatLocalDate,
  isSafeImageSrc,
  validateImportPayload,
  mergeImportVisits,
  buildExportJson
} from '../js/db.js';
import {
  mergeSyncPayloads,
  buildDeviceSetupUrl,
  extractClientIdFromLocation
} from '../js/sync.js';

test('parseGoogleMapsInput extracts !3d/!4d pin coordinates and place name from Google Maps URL', () => {
  const url = 'https://www.google.com/maps/place/%E9%BA%BA%E5%87%A6+%E7%90%A5%E7%8F%80/@35.6569,139.6949,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d35.657123!4d139.695456';
  const res = parseGoogleMapsInput(url);
  assert.equal(res.lat, 35.657123);
  assert.equal(res.lng, 139.695456);
  assert.equal(res.placeName, '麺処 琥珀');
});

test('parseGoogleMapsInput extracts @lat,lng when !3d/!4d is absent', () => {
  const url = 'https://www.google.com/maps/@35.681236,139.767125,16z';
  const res = parseGoogleMapsInput(url);
  assert.equal(res.lat, 35.681236);
  assert.equal(res.lng, 139.767125);
});

test('parseGoogleMapsInput handles ?q=lat,lng and raw lat, lng text', () => {
  const qRes = parseGoogleMapsInput('https://maps.google.com/?q=35.0116,135.7681');
  assert.equal(qRes.lat, 35.0116);
  assert.equal(qRes.lng, 135.7681);

  const rawRes = parseGoogleMapsInput('35.658034, 139.701636');
  assert.equal(rawRes.lat, 35.658034);
  assert.equal(rawRes.lng, 139.701636);
});

test('buildGoogleMapsUrl and DirectionsUrl generate valid Google Maps links without API key', () => {
  const visit = { name: '茶寮 翠', area: '表参道', lat: 35.6675, lng: 139.7086 };
  const mapUrl = buildGoogleMapsUrl(visit);
  const dirUrl = buildGoogleMapsDirectionsUrl(visit);

  assert.match(mapUrl, /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/);
  assert.match(dirUrl, /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=35\.6675%2C139\.7086&travelmode=walking$/);
  assert.equal(buildGoogleMapsEmbedUrl(visit, ''), null);
  assert.match(buildGoogleMapsEmbedUrl(visit, 'AIzaTestKey'), /key=AIzaTestKey/);
});

test('haversineDistanceKm calculates reasonable distance between Shibuya and Tokyo Station', () => {
  const km = haversineDistanceKm(35.658, 139.7016, 35.6812, 139.7671);
  assert.ok(km > 5 && km < 8);
  assert.equal(isValidLatLng(95, 139), false);
});

test('SNS share builders format stars, X intent, and LINE share URLs', () => {
  assert.equal(formatStars(4), '★★★★☆');
  const visit = {
    name: '炭火串焼 とり粋',
    area: '新宿',
    lat: 35.6929,
    lng: 139.6995,
    rating: 5,
    menu: 'おまかせ串5本',
    memo: '炭火の香りが最高！',
    tags: ['横丁はしご']
  };
  const text = buildShareText(visit, '#食べ歩き');
  assert.match(text, /炭火串焼 とり粋（新宿） ★★★★★ \(5\/5\)/);
  assert.match(text, /#食べ歩き #横丁はしご/);
  assert.match(buildXShareUrl(text), /^https:\/\/twitter\.com\/intent\/tweet\?text=/);
  assert.match(buildLineShareUrl(text), /^https:\/\/line\.me\/R\/msg\/text\/\?/);
});

test('JSON export and import roundtrip preserves and normalizes visits', () => {
  const sample = [
    {
      id: 'v1',
      name: 'テスト店',
      category: 'ラーメン・麺',
      area: '渋谷',
      lat: 35.658,
      lng: 139.701,
      rating: 5,
      visitDate: '2026-12-01',
      tags: ['リピ確'],
      photos: ['data:image/jpeg;base64,abc']
    }
  ];
  const json = buildExportJson(sample);
  const imported = validateImportPayload(json);
  assert.equal(imported.length, 1);
  assert.equal(imported[0].name, 'テスト店');
  assert.equal(imported[0].lat, 35.658);
  assert.deepEqual(imported[0].tags, ['リピ確']);
});

test('mergeImportVisits keeps newer local edits and adds new entries', () => {
  const existing = [
    { id: 'a', name: 'Local Newer', updatedAt: 200 },
    { id: 'b', name: 'Local Older', updatedAt: 100 }
  ];
  const imported = [
    { id: 'a', name: 'Imported Older', updatedAt: 150 },
    { id: 'b', name: 'Imported Newer', updatedAt: 300 },
    { id: 'c', name: 'Brand New', updatedAt: 250 }
  ];
  const res = mergeImportVisits(existing, imported);
  assert.equal(res.added, 1);
  assert.equal(res.updated, 1);
  const byId = Object.fromEntries(res.merged.map((v) => [v.id, v]));
  assert.equal(byId.a.name, 'Local Newer');
  assert.equal(byId.b.name, 'Imported Newer');
  assert.equal(byId.c.name, 'Brand New');
});

test('mergeSyncPayloads merges multi-device visits and deletion tombstones accurately', () => {
  const res = mergeSyncPayloads({
    localVisits: [
      { id: 'keep-local', name: 'Local Wins', visitDate: '2026-12-01', updatedAt: 500 },
      { id: 'update-from-remote', name: 'Old Local', visitDate: '2026-11-30', updatedAt: 100 },
      { id: 'deleted-on-remote', name: 'Should Delete', visitDate: '2026-11-29', updatedAt: 200 }
    ],
    localTombstones: {
      'deleted-on-local': 400
    },
    remoteVisits: [
      { id: 'keep-local', name: 'Remote Older', visitDate: '2026-12-01', updatedAt: 300 },
      { id: 'update-from-remote', name: 'New Remote', visitDate: '2026-11-30', updatedAt: 600 },
      { id: 'added-from-remote', name: 'Phone Entry', visitDate: '2026-12-02', updatedAt: 700 },
      { id: 'deleted-on-local', name: 'Stale Remote', visitDate: '2026-11-28', updatedAt: 250 }
    ],
    remoteTombstones: {
      'deleted-on-remote': 350
    }
  });

  assert.equal(res.changedLocal, true);
  assert.equal(res.changedRemote, true);
  assert.deepEqual(res.stats, {
    addedFromRemote: 1,
    updatedFromRemote: 1,
    deletedLocally: 1
  });
  assert.deepEqual(
    res.visits.map((v) => [v.id, v.name]),
    [
      ['added-from-remote', 'Phone Entry'],
      ['keep-local', 'Local Wins'],
      ['update-from-remote', 'New Remote']
    ]
  );
  assert.deepEqual(res.tombstones, {
    'deleted-on-local': 400,
    'deleted-on-remote': 350
  });
});

test('buildDeviceSetupUrl and extractClientIdFromLocation transfer Google Client ID cleanly', () => {
  const clientId = '1234567890-abc.apps.googleusercontent.com';
  const setupUrl = buildDeviceSetupUrl('https://example.github.io/mogulog/', clientId);
  assert.equal(setupUrl, 'https://example.github.io/mogulog/#gclient=1234567890-abc.apps.googleusercontent.com');
  const parsed = new URL(setupUrl);
  assert.equal(extractClientIdFromLocation(parsed), clientId);
});

test('normalizeGooglePlaceResult and normalizeNominatimResult produce unified place objects', () => {
  const gPlace = normalizeGooglePlaceResult({
    place_id: 'ChIJ123',
    name: '麺処 琥珀',
    formatted_address: '日本、〒150-0044 東京都渋谷区円山町14-2',
    geometry: { location: { lat: () => 35.6569, lng: () => 139.6949 } },
    rating: 4.5,
    user_ratings_total: 120,
    opening_hours: { open_now: true },
    types: ['restaurant']
  });
  assert.equal(gPlace.source, 'google');
  assert.equal(gPlace.placeId, 'ChIJ123');
  assert.equal(gPlace.categoryGuess, 'ラーメン・麺');
  assert.equal(gPlace.area, '東京都・渋谷区');
  assert.match(gPlace.googleMapsUrl, /query_place_id=ChIJ123/);
  assert.match(buildGoogleMapsEmbedUrl({ placeId: 'ChIJ123' }, 'AIzaKey'), /q=place_id%3AChIJ123/);

  const osmPlace = normalizeNominatimResult({
    osm_id: 999,
    osm_type: 'node',
    name: '茶寮 翠',
    lat: '35.6675',
    lon: '139.7086',
    category: 'amenity',
    type: 'cafe',
    address: { province: '東京都', city: '渋谷区', suburb: '神宮前' }
  });
  assert.equal(osmPlace.source, 'osm');
  assert.equal(osmPlace.categoryGuess, 'カフェ・スイーツ');
  assert.equal(osmPlace.area, '東京都・渋谷区');
  assert.match(buildGoogleMapsPlaceUrl({ name: '茶寮 翠', lat: 35.6675, lng: 139.7086 }), /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/);

  const ovPlace = normalizeOverpassElement({
    id: 42,
    type: 'node',
    lat: 35.7276,
    lon: 139.7654,
    tags: { name: '陽だまりベーカリー', amenity: 'bakery', 'addr:city': '台東区' }
  });
  assert.equal(ovPlace.categoryGuess, 'パン・ベーカリー');
  assert.equal(guessCategoryFromPlace('炭火焼き鳥 とり粋', []), '居酒屋・焼き鳥');
});

test('SAMPLE_VISITS are clearly marked as sample entries and isSampleVisit distinguishes real shops', () => {
  assert.ok(SAMPLE_VISITS.length >= 4);
  for (const s of SAMPLE_VISITS) {
    assert.equal(s.isSample, true);
    assert.equal(isSampleVisit(s), true);
  }
  assert.equal(isSampleVisit({ id: 'sample-legacy-1', name: 'Legacy Sample' }), true);
  assert.equal(isSampleVisit({ id: 'visit-12345', name: 'My Real Shop' }), false);
});

test('parseGoogleMapsInput parses share-sheet text, short URLs, app-generated URLs, DMS coords, and !1d/!2d', () => {
  const shareRes = parseGoogleMapsInput('麺処 琥珀 · 東京都渋谷区円山町14-2\nhttps://maps.app.goo.gl/AbCdEf123?g_st=ic');
  assert.equal(shareRes.isShortUrl, true);
  assert.equal(shareRes.url, 'https://maps.app.goo.gl/AbCdEf123?g_st=ic');
  assert.equal(shareRes.placeName, '麺処 琥珀');

  const appGenUrl = buildGoogleMapsPlaceUrl({ name: '麺処 琥珀', lat: 35.6569, lng: 139.6949, placeId: 'ChIJxyz' });
  const appGenRes = parseGoogleMapsInput(appGenUrl);
  assert.equal(appGenRes.lat, 35.6569);
  assert.equal(appGenRes.lng, 139.6949);
  assert.equal(appGenRes.placeName, '麺処 琥珀');
  assert.equal(appGenRes.placeId, 'ChIJxyz');

  const dmsRes = parseGoogleMapsInput('35°39\'28.9"N 139°42\'05.9"E');
  assert.ok(Math.abs(dmsRes.lat - 35.658028) < 0.0001);
  assert.ok(Math.abs(dmsRes.lng - 139.701639) < 0.0001);

  const bangAltRes = parseGoogleMapsInput('https://www.google.com/maps/search/%E4%B8%80%E8%98%AD/data=!1d139.701!2d35.661');
  assert.equal(bangAltRes.lat, 35.661);
  assert.equal(bangAltRes.lng, 139.701);
  assert.equal(bangAltRes.query, '一蘭');

  const textQueryUrl = parseGoogleMapsInput('https://maps.google.com/?q=%E4%B8%80%E8%98%AD+%E6%B8%8B%E8%B0%B7');
  assert.equal(textQueryUrl.lat, null);
  assert.equal(textQueryUrl.query, '一蘭 渋谷');
});

test('normalizeSearchQuery normalizes full-width spaces and characters', () => {
  assert.equal(normalizeSearchQuery('　一蘭　渋谷ＡＢＣ１２３　'), '一蘭 渋谷ABC123');
});

test('searchPlaces falls back to area-bounded relaxed query when strict multi-token query returns empty', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    const strUrl = String(url);
    calls.push(strUrl);
    if (strUrl.includes('nominatim.openstreetmap.org/search')) {
      const u = new URL(strUrl);
      const q = u.searchParams.get('q');
      if (q === 'ラーメン二郎 三田本店') {
        return { ok: true, json: async () => [] };
      }
      if (q === '三田') {
        return {
          ok: true,
          json: async () => [{ osm_type: 'node', osm_id: 1, name: '三田', lat: '35.6481', lon: '139.7476', address: { city: '港区', 'ISO3166-2-lvl4': 'JP-13' } }]
        };
      }
      if (q === 'ラーメン二郎') {
        return {
          ok: true,
          json: async () => [{ osm_type: 'node', osm_id: 2, name: 'ラーメン二郎 三田本店', lat: '35.6481', lon: '139.7417', category: 'amenity', type: 'fast_food', address: { city: '港区', suburb: '三田', 'ISO3166-2-lvl4': 'JP-13' } }]
        };
      }
    }
    return { ok: true, json: async () => [] };
  };

  try {
    const res = await searchPlaces({ query: 'ラーメン二郎　三田本店' });
    assert.equal(res.engine, 'osm');
    assert.equal(res.results.length, 1);
    assert.equal(res.results[0].name, 'ラーメン二郎 三田本店');
    assert.equal(res.results[0].area, '東京都・港区');
    assert.ok(calls.some((c) => c.includes('bounded=1')));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('reverseGeocodeCoords extracts Tokyo ward address and area from Nominatim ISO code', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      osm_type: 'node',
      osm_id: 99,
      lat: '35.6569',
      lon: '139.6949',
      address: {
        neighbourhood: '円山町',
        city: '渋谷区',
        'ISO3166-2-lvl4': 'JP-13'
      }
    })
  });

  try {
    const rev = await reverseGeocodeCoords(35.6569, 139.6949);
    assert.equal(rev.area, '東京都・渋谷区');
    assert.equal(rev.address, '東京都渋谷区円山町');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('index.html allows arbitrary decimal precision for lat/lng and 1-yen increments for price', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const latTag = html.match(/<input[^>]*id="field-lat"[^>]*>/i)?.[0] || '';
  const lngTag = html.match(/<input[^>]*id="field-lng"[^>]*>/i)?.[0] || '';
  const priceTag = html.match(/<input[^>]*id="field-price"[^>]*>/i)?.[0] || '';

  assert.match(latTag, /step="any"/);
  assert.doesNotMatch(latTag, /step="0\.000001"/);
  assert.match(lngTag, /step="any"/);
  assert.doesNotMatch(lngTag, /step="0\.000001"/);
  assert.match(priceTag, /step="1"/);
  assert.doesNotMatch(priceTag, /step="50"/);
});

test('buildShareGoogleMapsUrl preserves shop identity (CID / PlaceID / name+ll) and exact coords without SNS truncation', () => {
  const realPlaceUrl =
    'https://www.google.com/maps/place/%E3%80%92699-1701+%E5%B3%B6%E6%A0%B9%E7%9C%8C%E4%BB%81%E5%A4%9A%E9%83%A1%E5%A5%A5%E5%87%BA%E9%9B%B2%E7%94%BA%E4%BA%80%E5%B5%A92268-2+%E5%91%B3%E5%87%A6+%E7%8E%89%E5%B3%B0/@35.2158508,133.066864,16z/data=!4m6!3m5!1s0x3557247a1554ec8b:0x6635e1787c4b8e43!8m2!3d35.2158508!4d133.066864!16s%2Fg%2F1tp1wnl7';

  const withCidFromPlaceUrl = buildShareGoogleMapsUrl({
    name: '味処 玉峰',
    area: '島根県・奥出雲町',
    lat: 35.2158508,
    lng: 133.066864,
    googleMapsUrl: realPlaceUrl
  });
  assert.equal(withCidFromPlaceUrl, 'https://maps.google.com/?cid=7365040673231965763');
  assert.match(withCidFromPlaceUrl, /^[\x21-\x7e]+$/);
  assert.ok(withCidFromPlaceUrl.length <= 50);

  const parsedFromUrlOnly = buildShareGoogleMapsUrl({
    name: '味処 玉峰',
    area: '島根県・奥出雲町',
    lat: null,
    lng: null,
    googleMapsUrl: realPlaceUrl
  });
  assert.equal(parsedFromUrlOnly, 'https://maps.google.com/?cid=7365040673231965763');

  const shortGooGl = buildShareGoogleMapsUrl({
    name: '味処 玉峰',
    lat: 35.2158508,
    lng: 133.066864,
    googleMapsUrl: 'https://maps.app.goo.gl/AbCdEf12345'
  });
  assert.equal(shortGooGl, 'https://maps.app.goo.gl/AbCdEf12345');

  const cidUrl = buildShareGoogleMapsUrl({
    name: '味処 玉峰',
    googleMapsUrl: 'https://maps.google.com/?cid=12345678901234567890&hl=ja'
  });
  assert.equal(cidUrl, 'https://maps.google.com/?cid=12345678901234567890');

  const withPlaceId = buildShareGoogleMapsUrl({
    name: '味処 玉峰',
    lat: 35.2158508,
    lng: 133.066864,
    placeId: 'ChIJN1t_tDeuEmsRUsoyG83frY4'
  });
  assert.equal(
    withPlaceId,
    'https://www.google.com/maps/search/?api=1&query=%E5%91%B3%E5%87%A6%20%E7%8E%89%E5%B3%B0&query_place_id=ChIJN1t_tDeuEmsRUsoyG83frY4'
  );
  assert.ok(withPlaceId.length <= 140);

  const nameAndExactCoords = buildShareGoogleMapsUrl({
    name: '味処 玉峰',
    area: '島根県・奥出雲町',
    lat: 35.2158508,
    lng: 133.066864
  });
  assert.equal(
    nameAndExactCoords,
    'https://maps.google.com/?q=%E5%91%B3%E5%87%A6%20%E7%8E%89%E5%B3%B0%20%E5%A5%A5%E5%87%BA%E9%9B%B2%E7%94%BA&ll=35.2158508,133.066864'
  );
  assert.ok(nameAndExactCoords.length <= 140);

  const zeroFtidFallsBackToNameAndExactCoords = buildShareGoogleMapsUrl({
    name: 'テスト店',
    area: '渋谷区',
    lat: 35.6571234,
    lng: 139.6954567,
    googleMapsUrl: 'https://www.google.com/maps/place/%E3%83%86%E3%82%B9%E3%83%88%E5%BA%97/@35.6571234,139.6954567,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d35.6571234!4d139.6954567'
  });
  assert.match(zeroFtidFallsBackToNameAndExactCoords, /&ll=35\.6571234,139\.6954567$/);

  const coordsOnlyExact = buildShareGoogleMapsUrl({
    name: '',
    lat: 35.2158508,
    lng: 133.066864
  });
  assert.equal(coordsOnlyExact, 'https://maps.google.com/?q=35.2158508,133.066864');

  const noCoordsLongName = buildShareGoogleMapsUrl({
    name: 'とても長い日本語の店舗名テスト本店・奥出雲別館スペシャルレストラン極上蕎麦処',
    area: '島根県仁多郡奥出雲町亀嵩2268-2',
    lat: null,
    lng: null
  });
  assert.ok(noCoordsLongName.length > 0 && noCoordsLongName.length <= 120);
  assert.match(noCoordsLongName, /^https:\/\/maps\.google\.com\/\?q=/);
});

test('buildShareText handles compact CID/place URL, includeMapUrl option, surrogate-safe memo truncation, hashtags, and missing rating', () => {
  const emojiMemo = '🍣'.repeat(95);
  const visitObj = {
    name: '味処 玉峰',
    area: '島根県・奥出雲町',
    category: 'ラーメン',
    rating: 5,
    memo: emojiMemo,
    lat: 35.2158508,
    lng: 133.066864,
    googleMapsUrl:
      'https://www.google.com/maps/place/%E3%80%92699-1701+%E5%B3%B6%E6%A0%B9%E7%9C%8C+%E5%91%B3%E5%87%A6+%E7%8E%89%E5%B3%B0/@35.2158508,133.066864,16z/data=!4m6!3m5!1s0x3557247a1554ec8b:0x6635e1787c4b8e43!8m2!3d35.2158508!4d133.066864!16s%2Fg%2F1tp1wnl7'
  };
  const text = buildShareText(visitObj, ['#ラーメン', 'もぐログ', '#奥出雲 グルメ', '#奥出雲グルメ']);

  assert.doesNotMatch(text, /\/maps\/place\/%/);
  assert.match(text, /📍 https:\/\/maps\.google\.com\/\?cid=7365040673231965763/);
  assert.match(text, /🍣…/);
  assert.doesNotMatch(text, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/);

  const hashtagMatches = text.match(/#[^\s#]+/g) || [];
  assert.equal(new Set(hashtagMatches).size, hashtagMatches.length);
  assert.ok(hashtagMatches.includes('#奥出雲グルメ'));
  assert.doesNotMatch(text, /##/);

  const noMapText = buildShareText(visitObj, '#食べ歩き', { includeMapUrl: false });
  assert.doesNotMatch(noMapText, /https:\/\//);
  assert.doesNotMatch(noMapText, /📍/);
  assert.match(noMapText, /#食べ歩き$/);

  const noRatingText = buildShareText(
    {
      name: 'テスト店',
      area: '東京都',
      rating: null,
      memo: ''
    },
    null
  );
  assert.doesNotMatch(noRatingText, /undefined|NaN/);
  assert.match(noRatingText, /\(0\/5\)/);
});

test('parseGoogleMapsInput handles decoded spaces, coordinate paths, full-width coords, parens, and ll queries', () => {
  const spacedUrl = parseGoogleMapsInput('https://www.google.com/maps/place/味処 玉峰/@35.2158508,133.0668652,16z');
  assert.equal(spacedUrl.lat, 35.2158508);
  assert.equal(spacedUrl.lng, 133.0668652);
  assert.equal(spacedUrl.placeName, '味処 玉峰');

  const coordPlacePath = parseGoogleMapsInput('https://www.google.com/maps/place/35.658034,139.701636/@35.658,139.701,17z');
  assert.equal(coordPlacePath.lat, 35.658);
  assert.equal(coordPlacePath.lng, 139.701);
  assert.equal(coordPlacePath.placeName, null);

  const fullWidthCoords = parseGoogleMapsInput('３５．６５８０３４、１３９．７０１６３６');
  assert.ok(Math.abs(fullWidthCoords.lat - 35.658034) < 1e-6);
  assert.ok(Math.abs(fullWidthCoords.lng - 139.701636) < 1e-6);

  const parenUrl = parseGoogleMapsInput('(https://www.google.com/maps/place/Shop+(Main)/@35.658,139.701,17z)');
  assert.match(parenUrl.url, /\(Main\)/);
  assert.doesNotMatch(parenUrl.url, /\)$/);
  assert.equal(parenUrl.placeName, 'Shop (Main)');

  const queryAndLl = parseGoogleMapsInput('https://maps.google.com/?q=一蘭&ll=35.661,139.701');
  assert.equal(queryAndLl.query, '一蘭');
  assert.equal(queryAndLl.lat, 35.661);
  assert.equal(queryAndLl.lng, 139.701);
});

test('normalizeGooglePlaceResult extracts short area for gun + town addresses', () => {
  const place = normalizeGooglePlaceResult({
    id: 'place_okuidzumo',
    displayName: { text: '味処 玉峰' },
    formattedAddress: '日本、〒699-1701 島根県仁多郡奥出雲町亀嵩2268-2',
    location: { latitude: 35.2158508, longitude: 133.0668652 },
    types: ['restaurant']
  });
  assert.equal(place.name, '味処 玉峰');
  assert.equal(place.area, '島根県・奥出雲町');
});

test('buildGoogleMapsUrl and buildGoogleMapsDirectionsUrl clean wrapped URLs and include placeId', () => {
  const cleaned = buildGoogleMapsUrl({
    name: '味処 玉峰',
    googleMapsUrl: 'おすすめ店 https://maps.app.goo.gl/abc123\nぜひ行ってみて'
  });
  assert.equal(cleaned, 'https://maps.app.goo.gl/abc123');

  const fallbackWithPlaceId = buildGoogleMapsUrl({
    name: 'テスト店',
    lat: 35.68,
    lng: 139.76,
    placeId: 'ChIJ12345'
  });
  assert.match(fallbackWithPlaceId, /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/);
  assert.match(fallbackWithPlaceId, /query_place_id=ChIJ12345/);

  const directions = buildGoogleMapsDirectionsUrl({
    name: 'テスト店',
    lat: 35.68,
    lng: 139.76,
    placeId: 'ChIJ12345'
  });
  assert.match(directions, /destination_place_id=ChIJ12345/);
});

test('validateImportPayload and isSafeImageSrc sanitize unsafe URLs, preserve 0 price, and validate coords', () => {
  assert.equal(isSafeImageSrc('./assets/sample-ramen.jpg'), true);
  assert.equal(isSafeImageSrc('https://example.com/photo.jpg'), true);
  assert.equal(isSafeImageSrc('blob:https://example.com/12345'), true);
  assert.equal(isSafeImageSrc('data:image/jpeg;base64,/9j/4AAQSkZJRg=='), true);
  assert.equal(isSafeImageSrc('javascript:alert(1)'), false);
  assert.equal(isSafeImageSrc('data:image/svg+xml,<svg onload=alert(1)>'), false);
  assert.equal(isSafeImageSrc('vbscript:msgbox(1)'), false);

  const validated = validateImportPayload(JSON.stringify({
    visits: [
      {
        id: 'v_free',
        name: '試食イベント',
        price: 0,
        lat: 35.68,
        lng: 139.76,
        photos: [
          './assets/ok.jpg',
          'data:image/jpeg;base64,/9j/4AAQ',
          'javascript:alert(1)',
          'data:image/svg+xml,<svg></svg>'
        ],
        googleMapsUrl: 'javascript:alert(2)'
      },
      {
        id: 'v_bad_nums',
        name: '不正数値店',
        price: -500,
        lat: 999,
        lng: 139.76
      },
      {
        id: 'v_unpaired',
        name: '片側座標店',
        price: null,
        lat: 35.68,
        lng: null
      }
    ]
  }));

  assert.equal(validated.length, 3);
  assert.equal(validated[0].price, 0);
  assert.deepEqual(validated[0].photos, ['./assets/ok.jpg', 'data:image/jpeg;base64,/9j/4AAQ']);
  assert.equal(validated[0].googleMapsUrl, '');
  assert.equal(validated[0].lat, 35.68);
  assert.equal(validated[0].lng, 139.76);

  assert.equal(validated[1].price, null);
  assert.equal(validated[1].lat, null);
  assert.equal(validated[1].lng, null);

  assert.equal(validated[2].price, null);
  assert.equal(validated[2].lat, null);
  assert.equal(validated[2].lng, null);
});

test('mergeImportVisits treats equal updatedAt as unchanged', () => {
  const existing = [
    { id: 'v1', name: 'A', updatedAt: '2026-01-01T00:00:00.000Z' }
  ];
  const incoming = [
    { id: 'v1', name: 'A edited', updatedAt: '2026-01-01T00:00:00.000Z' }
  ];
  const res = mergeImportVisits(existing, incoming);
  assert.equal(res.updated, 0);
  assert.equal(res.added, 0);
  assert.equal(res.merged[0].name, 'A');
});

test('formatLocalDate formats local calendar YYYY-MM-DD', () => {
  const d = new Date(2026, 2, 5, 23, 55, 0);
  assert.equal(formatLocalDate(d), '2026-03-05');
});

test('sw.js uses mogulog-v12 cache and bypasses /api/ requests', () => {
  const swSource = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(swSource, /const CACHE_NAME = 'mogulog-v12';/);
  assert.match(swSource, /url\.pathname\.startsWith\('\/api\/'\)/);
});

test('photoSrcToFile converts safe raster data URLs and blocks unsafe sources', async () => {
  const sampleJpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';
  const file = await photoSrcToFile(sampleJpeg, 0, '味処 玉峰');
  assert.ok(file instanceof File);
  assert.equal(file.type, 'image/jpeg');
  assert.equal(file.name, '味処_玉峰_1.jpg');

  const blockedSvg = await photoSrcToFile('data:image/svg+xml,<svg onload=alert(1)>', 0, '店');
  assert.equal(blockedSvg, null);
  const blockedJs = await photoSrcToFile('javascript:alert(1)', 0, '店');
  assert.equal(blockedJs, null);
});

test('nativeSharePhotos shares up to 4 safe photos via Web Share API and copies text beforehand', async () => {
  const samplePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const originalNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let sharedPayload = null;
  let copiedText = '';

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      clipboard: {
        writeText: async (txt) => {
          copiedText = txt;
        }
      },
      canShare: ({ files }) => Array.isArray(files) && files.length > 0 && files.length <= 4,
      share: async (payload) => {
        sharedPayload = payload;
      }
    }
  });

  try {
    const res = await nativeSharePhotos(
      {
        name: '味処 玉峰',
        photos: [
          'javascript:alert(1)',
          samplePng,
          samplePng,
          samplePng,
          samplePng,
          samplePng
        ]
      },
      '味処 玉峰 ★★★★★',
      { maxPhotos: 4, copyText: true }
    );

    assert.equal(res.mode, 'shared');
    assert.equal(res.fileCount, 4);
    assert.equal(res.copied, true);
    assert.equal(copiedText, '味処 玉峰 ★★★★★');
    assert.equal(sharedPayload.title, '味処 玉峰');
    assert.equal(sharedPayload.text, '味処 玉峰 ★★★★★');
    assert.equal(sharedPayload.files.length, 4);
    assert.ok(sharedPayload.files.every((f) => f instanceof File && f.type === 'image/png'));
  } finally {
    if (originalNavDesc) {
      Object.defineProperty(globalThis, 'navigator', originalNavDesc);
    } else {
      delete globalThis.navigator;
    }
  }
});

test('nativeSharePhotos rethrows AbortError when user cancels share sheet', async () => {
  const samplePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const originalNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      canShare: () => true,
      share: async () => {
        const err = new Error('User canceled');
        err.name = 'AbortError';
        throw err;
      }
    }
  });

  try {
    await assert.rejects(
      nativeSharePhotos({ name: 'Test', photos: [samplePng] }, 'hello', { copyText: false }),
      (err) => err?.name === 'AbortError'
    );
  } finally {
    if (originalNavDesc) {
      Object.defineProperty(globalThis, 'navigator', originalNavDesc);
    } else {
      delete globalThis.navigator;
    }
  }
});

test('nativeSharePhotos omits title and text on iOS so LINE/X share extensions keep attached photos', async () => {
  const samplePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const originalNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let sharedPayload = null;
  let copiedText = '';

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      clipboard: {
        writeText: async (txt) => {
          copiedText = txt;
        }
      },
      canShare: ({ files }) => Array.isArray(files) && files.length > 0,
      share: async (payload) => {
        sharedPayload = payload;
      }
    }
  });

  try {
    const res = await nativeSharePhotos(
      {
        name: '味処 玉峰',
        photos: [samplePng, samplePng]
      },
      '味処 玉峰 ★★★★★',
      { maxPhotos: 4, copyText: true }
    );

    assert.equal(res.mode, 'shared');
    assert.equal(res.fileCount, 2);
    assert.equal(res.copied, true);
    assert.equal(res.filesOnlyTextCopied, true);
    assert.equal(copiedText, '味処 玉峰 ★★★★★');
    assert.equal('title' in sharedPayload, false);
    assert.equal('text' in sharedPayload, false);
    assert.equal(sharedPayload.files.length, 2);
  } finally {
    if (originalNavDesc) {
      Object.defineProperty(globalThis, 'navigator', originalNavDesc);
    } else {
      delete globalThis.navigator;
    }
  }
});

