import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  parseGoogleMapsInput,
  normalizeSearchQuery,
  searchPlaces,
  reverseGeocodeCoords,
  buildGoogleMapsUrl,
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
  buildLineShareUrl
} from '../js/share.js';
import {
  SAMPLE_VISITS,
  isSampleVisit,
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

