import {
  CATEGORIES,
  isSampleVisit,
  ensureSeeded,
  getAllVisits,
  saveVisit,
  deleteVisit,
  clearAllVisits,
  replaceAllVisits,
  restoreSampleVisits,
  removeSampleVisits,
  loadTombstones,
  saveTombstones,
  clearTombstone,
  validateImportPayload,
  mergeImportVisits,
  buildExportJson,
  compressImageFile,
  loadSettings,
  saveSettings,
  formatLocalDate,
  isSafeImageSrc
} from './db.js';
import {
  MapController,
  parseGoogleMapsInput,
  resolveGoogleMapsLink,
  reverseGeocodeCoords,
  guessCategoryFromPlace,
  buildGoogleMapsUrl,
  buildShareGoogleMapsUrl,
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsSearchHelperUrl,
  buildGoogleMapsPlaceUrl,
  buildGoogleMapsEmbedUrl,
  searchPlaces,
  getCurrentPositionPromise,
  haversineDistanceKm,
  isValidLatLng
} from './maps.js';
import {
  formatStars,
  buildShareText,
  buildXShareUrl,
  buildLineShareUrl,
  renderInstagramCard,
  downloadShareCard,
  nativeShareCard,
  nativeSharePhotos,
  prepareSharePhotoFiles,
  copyTextSafely,
  shareBackupJsonFile
} from './share.js';
import {
  GoogleDriveSyncClient,
  buildDeviceSetupUrl,
  extractClientIdFromLocation
} from './sync.js';

const state = {
  visits: [],
  activeView: 'timeline',
  search: '',
  category: 'すべて',
  minRating: 0,
  sortBy: 'newest',
  userLocation: null,
  selectedVisitId: null,
  mapSearch: {
    results: [],
    selectedId: null,
    tab: 'visits',
    engine: '',
    loading: false,
    lastQuery: ''
  },
  editorPhotos: [],
  editorRating: 5,
  settings: loadSettings(),
  igStudio: {
    visit: null,
    template: 'editorial',
    aspect: 'portrait'
  },
  lightbox: {
    photos: [],
    index: 0
  },
  syncing: false
};

const driveSync = new GoogleDriveSyncClient();
let deferredInstallPrompt = null;
let mapController = null;
let toastTimer = null;
let mapSearchSeq = 0;
let editorSearchSeq = 0;
let igRenderSeq = 0;
let savingVisit = false;
let lastParsedGmapsInput = '';

document.addEventListener('DOMContentLoaded', async () => {
  applyTheme(state.settings.theme);

  const incomingClientId = extractClientIdFromLocation(window.location);
  if (incomingClientId) {
    state.settings = saveSettings({ ...state.settings, googleClientId: incomingClientId });
    if (window.history?.replaceState) {
      const cleanParams = new URLSearchParams(window.location.search);
      cleanParams.delete('gclient');
      const searchStr = cleanParams.toString();
      const cleanUrl = `${window.location.pathname}${searchStr ? `?${searchStr}` : ''}`;
      window.history.replaceState(null, '', cleanUrl);
    }
    showToast('同期用GoogleクライアントIDを取り込みました');
  }

  populateStaticInputs();
  bindEvents();
  setupPwaInstall();
  registerServiceWorker();

  state.visits = await ensureSeeded();
  renderAll();
  renderSyncStatus();

  const params = new URLSearchParams(window.location.search);
  const viewParam = params.get('view');
  const actionParam = params.get('action');
  if (incomingClientId) {
    switchView('settings');
  } else if (viewParam === 'map' || viewParam === 'settings' || viewParam === 'timeline' || viewParam === 'guide') {
    switchView(viewParam);
  }
  if (actionParam === 'add') {
    openEditorModal();
  }

  if (
    state.settings.googleClientId &&
    state.settings.autoSync &&
    driveSync.hasValidToken(state.settings.googleClientId)
  ) {
    runCloudSync({ interactive: false, quiet: true });
  }
});

function registerServiceWorker() {
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

function isStandaloneMode() {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

function setupPwaInstall() {
  const topBtn = document.getElementById('btn-install-pwa');
  const cardBtn = document.getElementById('btn-install-pwa-card');
  const badge = document.getElementById('pwa-status-badge');
  const desc = document.getElementById('pwa-install-desc');

  const refreshPwaUi = () => {
    const standalone = isStandaloneMode();
    if (standalone) {
      if (topBtn) topBtn.hidden = true;
      if (badge) {
        badge.textContent = 'アプリモード起動中';
        badge.classList.add('is-ok');
      }
      if (cardBtn) {
        cardBtn.textContent = 'インストール済み';
        cardBtn.disabled = true;
      }
      if (desc) {
        desc.textContent = 'この端末ではインストール済みアプリとして動作しています。';
      }
      return;
    }

    if (badge) {
      badge.textContent = 'ブラウザ表示中';
      badge.classList.remove('is-ok');
    }

    const ua = navigator.userAgent || '';
    const isIOS = /iPhone|iPad|iPod/i.test(ua);
    const isMacSafari = /Macintosh/i.test(ua) && /Safari/i.test(ua) && !/Chrome|Edg/i.test(ua);

    if (topBtn) {
      topBtn.hidden = !(deferredInstallPrompt || isIOS || isMacSafari);
    }
  };

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    refreshPwaUi();
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    refreshPwaUi();
    showToast('もぐログをアプリとしてインストールしました！');
  });

  const handleInstallClick = async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice?.outcome === 'accepted') {
        deferredInstallPrompt = null;
      }
      refreshPwaUi();
      return;
    }

    const ua = navigator.userAgent || '';
    if (/iPhone|iPad|iPod/i.test(ua)) {
      showToast('Safari下部の「共有（□↑）」→「ホーム画面に追加」でインストールできます');
    } else if (/Macintosh/i.test(ua) && /Safari/i.test(ua) && !/Chrome|Edg/i.test(ua)) {
      showToast('メニューバー「ファイル」→「Dockに追加」でMacアプリ化できます');
    } else {
      showToast('ブラウザのアドレスバー右端またはメニューから「アプリをインストール」を選択してください');
    }
    switchView('settings');
  };

  topBtn?.addEventListener('click', handleInstallClick);
  cardBtn?.addEventListener('click', handleInstallClick);
  refreshPwaUi();
}

function applyTheme(theme) {
  const dark = theme === 'dark';
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  const icon = document.getElementById('theme-icon');
  if (icon) icon.textContent = dark ? '☀' : '☾';
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.setAttribute('content', dark ? '#151311' : '#C84B31');
}

function syncSelectedMapCardAfterStateChange() {
  if (state.selectedVisitId && !state.visits.some((v) => v.id === state.selectedVisitId)) {
    state.selectedVisitId = null;
    const card = document.getElementById('map-selected-card');
    if (card) card.hidden = true;
  }
}

function populateStaticInputs() {
  const catSelect = document.getElementById('field-category');
  catSelect.innerHTML = CATEGORIES.map((c) => `<option value="${c}">${c}</option>`).join('');

  const chipsWrap = document.getElementById('category-chips');
  const allCats = ['すべて', ...CATEGORIES];
  chipsWrap.innerHTML = allCats
    .map(
      (cat) =>
        `<button type="button" class="chip ${cat === state.category ? 'is-active' : ''}" data-cat="${cat}">${cat}</button>`
    )
    .join('');

  document.getElementById('setting-hashtags').value = state.settings.defaultHashtags || '';
  document.getElementById('setting-gmaps-key').value = state.settings.googleMapsApiKey || '';
  document.getElementById('setting-gclient-id').value = state.settings.googleClientId || '';
  document.getElementById('setting-auto-sync').checked = Boolean(state.settings.autoSync);
}

function bindEvents() {
  // Navigation
  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  document.getElementById('brand-home').addEventListener('click', (e) => {
    e.preventDefault();
    switchView('timeline');
  });
  document.getElementById('btn-open-guide-top')?.addEventListener('click', () => switchView('guide'));
  document.getElementById('btn-open-guide-from-banner')?.addEventListener('click', () => switchView('guide'));

  document.getElementById('btn-remove-samples')?.addEventListener('click', async () => {
    if (!window.confirm('初期サンプル店舗のみを削除しますか？（ご自身で記録したお店は残ります）')) return;
    const res = await removeSampleVisits();
    state.visits = res.visits;
    syncSelectedMapCardAfterStateChange();
    renderAll();
    showToast(`${res.removedCount}件のサンプル店舗を削除しました`);
    scheduleAutoSync();
  });

  document.querySelectorAll('[data-guide-jump]').forEach((btn) => {
    btn.addEventListener('click', () => jumpToGuideSection(btn.dataset.guideJump));
  });

  document.getElementById('guide-toc-chips')?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-guide-target]');
    if (!chip) return;
    jumpToGuideSection(chip.dataset.guideTarget);
  });

  document.getElementById('guide-search-input')?.addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    document.querySelectorAll('#guide-sections .guide-card').forEach((card) => {
      const text = card.textContent.toLowerCase();
      card.hidden = Boolean(q && !text.includes(q));
    });
  });

  // Theme toggle
  document.getElementById('theme-toggle').addEventListener('click', () => {
    const next = state.settings.theme === 'dark' ? 'light' : 'dark';
    state.settings = saveSettings({ ...state.settings, theme: next });
    applyTheme(next);
  });

  // Filters
  document.getElementById('search-input').addEventListener('input', (e) => {
    state.search = e.target.value.trim().toLowerCase();
    renderTimeline();
  });

  document.getElementById('rating-filter').addEventListener('change', (e) => {
    state.minRating = Number(e.target.value) || 0;
    renderTimeline();
  });

  document.getElementById('sort-select').addEventListener('change', async (e) => {
    state.sortBy = e.target.value;
    if (state.sortBy === 'nearest' && !state.userLocation) {
      try {
        state.userLocation = await getCurrentPositionPromise();
        showToast('現在地を取得して近い順に並べ替えました');
      } catch (err) {
        state.sortBy = 'newest';
        e.target.value = 'newest';
        showToast(err.message);
      }
    }
    renderTimeline();
  });

  document.getElementById('category-chips').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    state.category = chip.dataset.cat;
    document.querySelectorAll('#category-chips .chip').forEach((el) => {
      el.classList.toggle('is-active', el.dataset.cat === state.category);
    });
    renderTimeline();
  });

  // Add buttons
  ['btn-open-add-top', 'btn-open-add-mobile', 'btn-empty-add'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', () => openEditorModal());
  });
  document.getElementById('btn-empty-sample')?.addEventListener('click', async () => {
    state.visits = await restoreSampleVisits();
    renderAll();
    showToast('サンプルデータを読み込みました');
    scheduleAutoSync();
  });

  // Map actions & Place Search
  document.getElementById('btn-map-locate').addEventListener('click', async () => {
    try {
      const coords = await getCurrentPositionPromise();
      state.userLocation = coords;
      mapController?.setUserLocation(coords);
      showToast(`現在地に移動しました（精度 約${coords.accuracy}m）`);
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('btn-map-fit').addEventListener('click', () => {
    mapController?.fitAllVisits();
  });

  document.getElementById('map-place-search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const query = document.getElementById('map-place-query').value.trim();
    if (!query) {
      showToast('検索キーワード（例：渋谷 ラーメン）を入力してください');
      return;
    }
    runMapPlaceSearch({ query, mode: 'text' });
  });

  document.getElementById('map-place-query').addEventListener('paste', () => {
    setTimeout(() => {
      const val = document.getElementById('map-place-query').value.trim();
      const parsed = parseGoogleMapsInput(val);
      if (parsed.url || isValidLatLng(parsed.lat, parsed.lng)) {
        runMapPlaceSearch({ query: val, mode: 'text' });
      }
    }, 60);
  });

  document.getElementById('btn-map-nearby').addEventListener('click', async () => {
    let loc = state.userLocation;
    if (!loc) {
      try {
        loc = await getCurrentPositionPromise();
        state.userLocation = loc;
        mapController?.setUserLocation(loc);
      } catch {
        loc = mapController?.getCenter() || { lat: 35.6762, lng: 139.73 };
        showToast('現在地を取得できないため、地図中心の周辺を検索します');
      }
    }
    const query = document.getElementById('map-place-query').value.trim();
    runMapPlaceSearch({ query, location: loc, mode: 'nearby' });
  });

  document.getElementById('btn-map-open-gmaps').addEventListener('click', () => {
    const query = document.getElementById('map-place-query').value.trim();
    const loc = state.userLocation || mapController?.getCenter() || null;
    const url = buildGoogleMapsSearchHelperUrl(query || '近くの飲食店', loc);
    window.open(url, '_blank', 'noopener,noreferrer');
  });

  document.getElementById('map-quick-genres').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-place-genre]');
    if (!chip) return;
    const genre = chip.dataset.placeGenre;
    const input = document.getElementById('map-place-query');
    const loc = state.userLocation || mapController?.getCenter() || null;
    input.value = genre;
    runMapPlaceSearch({ query: genre, location: loc, mode: 'text' });
  });

  document.getElementById('map-sidebar-seg').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-map-tab]');
    if (!btn) return;
    state.mapSearch.tab = btn.dataset.mapTab;
    renderMapView();
  });

  document.getElementById('btn-clear-map-search').addEventListener('click', () => {
    state.mapSearch.results = [];
    state.mapSearch.selectedId = null;
    state.mapSearch.tab = 'visits';
    state.mapSearch.engine = '';
    document.getElementById('map-selected-card').hidden = true;
    mapController?.setSearchResults([], null, { fit: false });
    renderMapView();
  });

  // Editor modal events
  const dropzone = document.getElementById('photo-dropzone');
  const photoInput = document.getElementById('photo-input');
  dropzone.addEventListener('click', () => photoInput.click());
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('is-dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('is-dragover');
    handlePhotoFiles(e.dataTransfer.files);
  });
  photoInput.addEventListener('change', (e) => {
    handlePhotoFiles(e.target.files);
    photoInput.value = '';
  });

  document.getElementById('star-picker').addEventListener('click', (e) => {
    const btn = e.target.closest('.star-btn');
    if (!btn) return;
    setEditorRating(Number(btn.dataset.value));
  });

  document.getElementById('tag-suggestions').addEventListener('click', (e) => {
    const btn = e.target.closest('.tag-chip');
    if (!btn) return;
    const tag = btn.dataset.tag;
    const input = document.getElementById('field-tags');
    const existing = parseTagString(input.value);
    if (!existing.includes(tag)) {
      input.value = [...existing, tag].join(', ');
    }
  });

  document.getElementById('btn-gps-now').addEventListener('click', async () => {
    try {
      const coords = await getCurrentPositionPromise();
      state.userLocation = coords;
      document.getElementById('field-lat').value = coords.lat;
      document.getElementById('field-lng').value = coords.lng;
      const urlInput = document.getElementById('field-gmaps-url');
      const curUrl = urlInput.value.trim();
      if (!curUrl || /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=-?\d+(?:\.\d+)?(?:,|%2C)-?\d+(?:\.\d+)?$/i.test(curUrl)) {
        urlInput.value = `https://www.google.com/maps/search/?api=1&query=${coords.lat}%2C${coords.lng}`;
      }
      showToast(`現在地の座標（${coords.lat}, ${coords.lng}）を入力しました`);
      const areaInput = document.getElementById('field-area');
      const addrInput = document.getElementById('field-address');
      if (!areaInput.value.trim() || !addrInput.value.trim()) {
        reverseGeocodeCoords(coords.lat, coords.lng)
          .then((rev) => {
            if (rev.area && !areaInput.value.trim()) areaInput.value = rev.area;
            if (rev.address && !addrInput.value.trim()) addrInput.value = rev.address;
          })
          .catch(() => {});
      }
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('btn-search-gmaps').addEventListener('click', () => {
    const name = document.getElementById('field-name').value.trim();
    const area = document.getElementById('field-area').value.trim();
    const url = buildGoogleMapsSearchHelperUrl([name, area].filter(Boolean).join(' '), state.userLocation);
    window.open(url, '_blank', 'noopener,noreferrer');
  });

  document.getElementById('btn-name-place-search')?.addEventListener('click', () => {
    const nameVal = document.getElementById('field-name').value.trim();
    const areaVal = document.getElementById('field-area').value.trim();
    const query = [nameVal, areaVal].filter(Boolean).join(' ');
    if (!query) {
      showToast('先に「店名」を入力してください');
      document.getElementById('field-name').focus();
      return;
    }
    const searchInput = document.getElementById('field-editor-place-search');
    if (searchInput) searchInput.value = query;
    document.getElementById('editor-gmaps-box')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    runEditorPlaceSearch({ overrideQuery: query });
  });

  document.getElementById('btn-editor-place-search').addEventListener('click', () => runEditorPlaceSearch());
  document.getElementById('field-editor-place-search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runEditorPlaceSearch();
    }
  });

  document.getElementById('btn-parse-gmaps').addEventListener('click', () => applyParsedGoogleMapsUrl());
  document.getElementById('field-gmaps-url').addEventListener('paste', () => {
    setTimeout(() => applyParsedGoogleMapsUrl(), 60);
  });
  document.getElementById('field-gmaps-url').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyParsedGoogleMapsUrl();
    }
  });
  document.getElementById('field-gmaps-url').addEventListener('change', () => {
    const raw = document.getElementById('field-gmaps-url').value.trim();
    if (!raw || raw === lastParsedGmapsInput) return;
    const lat = document.getElementById('field-lat').value.trim();
    const lng = document.getElementById('field-lng').value.trim();
    if (!lat || !lng) {
      applyParsedGoogleMapsUrl({ silentEmpty: true });
    }
  });

  document.getElementById('visit-form').addEventListener('submit', handleSaveVisit);

  // Detail modal edit / delete
  document.getElementById('btn-detail-edit').addEventListener('click', () => {
    const visit = state.visits.find((v) => v.id === state.selectedVisitId);
    if (!visit) return;
    closeModal('modal-detail');
    openEditorModal(visit);
  });

  document.getElementById('btn-detail-delete').addEventListener('click', async () => {
    const visit = state.visits.find((v) => v.id === state.selectedVisitId);
    if (!visit) return;
    if (!window.confirm(`「${visit.name}」の記録を削除しますか？`)) return;
    await deleteVisit(visit.id);
    state.visits = await getAllVisits();
    syncSelectedMapCardAfterStateChange();
    closeModal('modal-detail');
    renderAll();
    showToast('記録を削除しました');
    scheduleAutoSync();
  });

  // Instagram Studio controls
  document.getElementById('ig-template-seg').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    state.igStudio.template = btn.dataset.template;
    document.querySelectorAll('#ig-template-seg .seg-btn').forEach((el) => {
      el.classList.toggle('is-active', el === btn);
    });
    redrawInstagramStudio();
  });

  document.getElementById('ig-aspect-seg').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    state.igStudio.aspect = btn.dataset.aspect;
    document.querySelectorAll('#ig-aspect-seg .seg-btn').forEach((el) => {
      el.classList.toggle('is-active', el === btn);
    });
    redrawInstagramStudio();
  });

  document.getElementById('btn-ig-download').addEventListener('click', () => {
    const canvas = document.getElementById('ig-preview-canvas');
    downloadShareCard(canvas, state.igStudio.visit?.name);
    showToast('Instagram用カードを保存しました');
  });

  document.getElementById('btn-ig-native-share').addEventListener('click', async () => {
    try {
      const canvas = document.getElementById('ig-preview-canvas');
      const res = await nativeShareCard(canvas, state.igStudio.visit, state.settings.defaultHashtags);
      if (res?.filesOnlyTextCopied) {
        showToast('共有シートに画像を渡しました（投稿テキストもコピー済みなので貼り付けて使えます）');
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        showToast(err.message);
      }
    }
  });

  // Google Drive Cloud Sync & App URL Sharing
  document.getElementById('setting-gclient-id').addEventListener('change', (e) => {
    state.settings = saveSettings({
      ...state.settings,
      googleClientId: e.target.value.trim()
    });
    renderSyncStatus();
  });

  document.getElementById('setting-auto-sync').addEventListener('change', (e) => {
    state.settings = saveSettings({
      ...state.settings,
      autoSync: e.target.checked
    });
    renderSyncStatus();
  });

  document.getElementById('btn-sync-now').addEventListener('click', () => {
    const inputId = document.getElementById('setting-gclient-id').value.trim();
    if (inputId !== state.settings.googleClientId) {
      state.settings = saveSettings({ ...state.settings, googleClientId: inputId });
    }
    runCloudSync({ interactive: true });
  });

  document.getElementById('btn-sync-top').addEventListener('click', () => {
    runCloudSync({ interactive: true });
  });

  document.getElementById('btn-sync-disconnect').addEventListener('click', () => {
    driveSync.disconnect();
    renderSyncStatus();
    showToast('Googleドライブの接続を解除しました');
  });

  document.getElementById('btn-share-sync-setup').addEventListener('click', async () => {
    const clientId = document.getElementById('setting-gclient-id').value.trim();
    if (!clientId) {
      showToast('先にGoogle OAuth クライアントIDを入力してください');
      return;
    }
    state.settings = saveSettings({ ...state.settings, googleClientId: clientId });
    const setupUrl = buildDeviceSetupUrl(window.location.href, clientId);
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'もぐログ 同期設定リンク',
          text: '他の端末でこのリンクを開くと、もぐログのGoogleドライブ同期設定が引き継がれます。',
          url: setupUrl
        });
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    const ok = await copyTextSafely(setupUrl);
    showToast(ok ? '同期設定URLをコピーしました（別端末で開いてください）' : 'URLのコピーに失敗しました');
  });

  document.getElementById('btn-share-app-url').addEventListener('click', async () => {
    const cleanUrl = `${window.location.origin}${window.location.pathname}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'もぐログ | 食べ歩き記録＆マップ',
          text: 'Mac・PC・スマホで使える食べ歩き記録アプリ「もぐログ」',
          url: cleanUrl
        });
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    const ok = await copyTextSafely(cleanUrl);
    showToast(ok ? 'アプリのURLをコピーしました' : 'URLのコピーに失敗しました');
  });

  // Settings & Backup
  document.getElementById('settings-form').addEventListener('submit', (e) => {
    e.preventDefault();
    state.settings = saveSettings({
      ...state.settings,
      defaultHashtags: document.getElementById('setting-hashtags').value.trim() || '#食べ歩き #もぐログ',
      googleMapsApiKey: document.getElementById('setting-gmaps-key').value.trim(),
      googleClientId: document.getElementById('setting-gclient-id').value.trim(),
      autoSync: document.getElementById('setting-auto-sync').checked
    });
    renderSyncStatus();
    showToast('設定を保存しました');
  });

  document.getElementById('btn-share-json').addEventListener('click', async () => {
    try {
      const json = buildExportJson(state.visits);
      const filename = `mogulog-backup-${formatLocalDate()}.json`;
      const res = await shareBackupJsonFile(json, filename);
      showToast(
        res === 'shared'
          ? 'バックアップデータを共有しました'
          : `${state.visits.length}件の記録を書き出しました`
      );
    } catch (err) {
      if (err?.name !== 'AbortError') {
        showToast(`共有に失敗しました: ${err.message}`);
      }
    }
  });

  document.getElementById('btn-export-json').addEventListener('click', () => {
    const json = buildExportJson(state.visits);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mogulog-backup-${formatLocalDate()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    showToast(`${state.visits.length}件の記録を書き出しました`);
  });

  document.getElementById('input-import-json').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const imported = validateImportPayload(text);
      const { merged, added, updated } = mergeImportVisits(state.visits, imported);
      await replaceAllVisits(merged);
      const mergedIds = new Set(merged.map((v) => v.id));
      for (const imp of imported) {
        if (mergedIds.has(imp.id)) {
          clearTombstone(imp.id);
        }
      }
      state.visits = await getAllVisits();
      renderAll();
      showToast(`インポート完了（新規 ${added}件 / 更新 ${updated}件）`);
      scheduleAutoSync();
    } catch (err) {
      showToast(`インポート失敗: ${err.message}`);
    }
  });

  document.getElementById('btn-restore-samples').addEventListener('click', async () => {
    state.visits = await restoreSampleVisits();
    renderAll();
    showToast('サンプルデータを復元しました');
    scheduleAutoSync();
  });

  document.getElementById('btn-clear-all').addEventListener('click', async () => {
    if (!window.confirm('保存されているすべての食べ歩き記録と写真を削除します。よろしいですか？')) return;
    const ids = state.visits.map((v) => v.id);
    await clearAllVisits({ markCleared: true, recordTombstonesForIds: ids });
    state.visits = [];
    syncSelectedMapCardAfterStateChange();
    renderAll();
    showToast('すべての記録を削除しました');
    scheduleAutoSync();
  });

  // Modal close buttons & Lightbox controls & Keyboard shortcuts (Mac/PC)
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });

  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal(backdrop.id);
    });
  });

  document.getElementById('btn-lightbox-close').addEventListener('click', () => closeModal('modal-lightbox'));
  document.getElementById('btn-lightbox-prev').addEventListener('click', () => stepLightbox(-1));
  document.getElementById('btn-lightbox-next').addEventListener('click', () => stepLightbox(1));
  document.getElementById('modal-lightbox').addEventListener('click', (e) => {
    if (e.target.id === 'modal-lightbox') closeModal('modal-lightbox');
  });

  document.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape') {
      const topModalId = ['modal-lightbox', 'modal-ig-studio', 'modal-editor', 'modal-detail'].find((id) => {
        const el = document.getElementById(id);
        return el && !el.hidden;
      });
      if (topModalId) closeModal(topModalId);
      return;
    }

    const lightboxOpen = !document.getElementById('modal-lightbox').hidden;
    if (lightboxOpen) {
      if (e.key === 'ArrowLeft') stepLightbox(-1);
      if (e.key === 'ArrowRight') stepLightbox(1);
      return;
    }

    const tag = document.activeElement?.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) {
      e.preventDefault();
      switchView('timeline');
      document.getElementById('search-input')?.focus();
    }
  });
}

function switchView(viewName) {
  state.activeView = viewName;
  document.querySelectorAll('.view').forEach((el) => {
    el.classList.toggle('is-active', el.id === `view-${viewName}`);
  });
  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.view === viewName);
  });

  if (viewName === 'map') {
    ensureMapInitialized();
    mapController.setVisits(state.visits, state.selectedVisitId);
    mapController.setSearchResults(state.mapSearch.results, state.mapSearch.selectedId, { fit: false });
    mapController.invalidateSize();
    if (!state.selectedVisitId && !state.mapSearch.selectedId && state.visits.length > 0 && state.mapSearch.results.length === 0) {
      mapController.fitAllVisits();
    }
  }
}

function ensureMapInitialized() {
  if (mapController) return;
  const el = document.getElementById('main-map-canvas');
  mapController = new MapController(el, {
    onSelectVisit: (visit) => {
      state.selectedVisitId = visit.id;
      state.mapSearch.selectedId = null;
      renderMapFloatingCard(visit);
      highlightMapListItem(visit.id);
    },
    onSelectSearchResult: (place) => {
      state.mapSearch.selectedId = place.id;
      state.selectedVisitId = null;
      state.mapSearch.tab = 'search';
      renderMapView();
      renderMapSearchFloatingCard(place);
    }
  });
  mapController.init();
}

function renderAll() {
  renderMiniStats();
  renderTimeline();
  renderMapView();
  renderSettingsStats();
}

function renderMiniStats() {
  const totalPhotos = state.visits.reduce((sum, v) => sum + (v.photos?.length || 0), 0);
  const el = document.getElementById('mini-stats');
  el.innerHTML = `<span>🍽 ${state.visits.length}軒</span><span>📷 ${totalPhotos}枚</span>`;
}

function getFilteredVisits() {
  const q = state.search;
  let items = state.visits.filter((v) => {
    if (state.category !== 'すべて' && v.category !== state.category) return false;
    if ((Number(v.rating) || 0) < state.minRating) return false;
    if (q) {
      const hay = [v.name, v.area, v.address, v.menu, v.memo, v.category, ...(v.tags || [])]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (state.sortBy === 'rating') {
    items = [...items].sort((a, b) => (b.rating || 0) - (a.rating || 0));
  } else if (state.sortBy === 'nearest' && state.userLocation) {
    items = [...items].sort((a, b) => {
      const da = haversineDistanceKm(state.userLocation.lat, state.userLocation.lng, a.lat, a.lng) ?? 99999;
      const db = haversineDistanceKm(state.userLocation.lat, state.userLocation.lng, b.lat, b.lng) ?? 99999;
      return da - db;
    });
  }
  return items;
}

function renderTimeline() {
  const grid = document.getElementById('visits-grid');
  const empty = document.getElementById('empty-state');
  const sampleBanner = document.getElementById('sample-notice-banner');
  const list = getFilteredVisits();

  const hasSamples = state.visits.some((v) => isSampleVisit(v));
  if (sampleBanner) {
    sampleBanner.hidden = !hasSamples;
  }

  if (state.visits.length === 0) {
    grid.innerHTML = '';
    empty.hidden = false;
    return;
  }

  empty.hidden = true;
  if (list.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1;">
        <div class="empty-illustration">🔍</div>
        <h2>条件に一致するお店が見つかりません</h2>
        <p>検索キーワードやジャンル絞り込みを変更してみてください。</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = list
    .map((v) => {
      const rawCover = v.photos?.[0];
      const cover = isSafeImageSrc(rawCover) ? escapeHtml(rawCover.trim()) : '';
      const sample = isSampleVisit(v);
      const dist =
        state.userLocation && isValidLatLng(v.lat, v.lng)
          ? haversineDistanceKm(state.userLocation.lat, state.userLocation.lng, v.lat, v.lng)
          : null;
      const distLabel = dist !== null ? `・約${dist < 1 ? `${Math.round(dist * 1000)}m` : `${dist.toFixed(1)}km`}` : '';

      return `
      <article class="visit-card" data-id="${escapeHtml(v.id)}">
        <div class="card-media" data-action="open-detail">
          ${
            cover
              ? `<img src="${cover}" alt="${escapeHtml(v.name)}" loading="lazy" />`
              : `<div class="card-no-photo"><span>🍽</span><span>写真なし</span></div>`
          }
          <span class="card-badge-top">${escapeHtml(v.category)}</span>
          ${sample ? `<span class="card-sample-badge">サンプル</span>` : ''}
          ${v.photos?.length > 1 ? `<span class="card-photo-count">📷 ${v.photos.length}</span>` : ''}
        </div>
        <div class="card-body">
          <div class="card-meta-row">
            <span class="card-stars">${formatStars(v.rating)} (${v.rating})</span>
            <div style="display:flex;align-items:center;gap:6px;">
              ${sample ? `<span class="sample-pill">サンプル</span>` : ''}
              <span class="card-date">${escapeHtml(v.visitDate || '')}</span>
            </div>
          </div>
          <h2 class="card-title" data-action="open-detail">${escapeHtml(v.name)}</h2>
          <div class="card-area">📍 ${escapeHtml(v.area || v.address || '場所未設定')}${distLabel}</div>
          ${v.menu ? `<div class="card-menu-line">🍽 ${escapeHtml(v.menu)}</div>` : ''}
          ${v.memo ? `<p class="card-memo">${escapeHtml(v.memo)}</p>` : ''}
          ${
            v.tags?.length
              ? `<div class="card-tags">${v.tags.slice(0, 4).map((t) => `<span class="mini-tag">#${escapeHtml(t)}</span>`).join('')}</div>`
              : ''
          }
          <div class="card-actions">
            <div class="card-action-group">
              <a class="btn btn-secondary btn-xs" href="${escapeHtml(buildGoogleMapsUrl(v))}" target="_blank" rel="noopener noreferrer">Googleマップ</a>
              <button type="button" class="btn btn-secondary btn-xs" data-action="open-map-pin">ピン</button>
            </div>
            <button type="button" class="btn btn-primary btn-xs" data-action="open-detail">詳細 / SNS共有</button>
          </div>
        </div>
      </article>
    `;
    })
    .join('');

  grid.querySelectorAll('.visit-card').forEach((card) => {
    const id = card.dataset.id;
    const visit = state.visits.find((v) => v.id === id);
    if (!visit) return;

    card.querySelectorAll('[data-action="open-detail"]').forEach((el) => {
      el.addEventListener('click', () => openDetailModal(visit));
    });
    card.querySelector('[data-action="open-map-pin"]')?.addEventListener('click', () => {
      state.selectedVisitId = visit.id;
      state.mapSearch.tab = 'visits';
      state.mapSearch.selectedId = null;
      switchView('map');
      renderMapView();
      if (isValidLatLng(visit.lat, visit.lng)) {
        mapController.focusVisit(visit);
      } else {
        showToast('座標が未登録のため、Googleマップリンクをご利用ください');
      }
      renderMapFloatingCard(visit);
      highlightMapListItem(visit.id);
    });
  });
}

function renderMapView() {
  const mappable = state.visits.filter((v) => isValidLatLng(v.lat, v.lng));
  const results = state.mapSearch.results;
  const tab = state.mapSearch.tab;

  document.getElementById('map-tab-visits').textContent = `記録済み (${state.visits.length})`;
  document.getElementById('map-tab-search').textContent = `検索結果 (${results.length})`;
  document.querySelectorAll('#map-sidebar-seg [data-map-tab]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.mapTab === tab);
  });
  document.getElementById('btn-clear-map-search').hidden = results.length === 0;

  const badge = document.getElementById('search-engine-badge');
  if (badge) {
    if (state.mapSearch.engine === 'google') {
      badge.textContent = 'Google Places 連携中';
    } else if (state.mapSearch.engine === 'osm') {
      badge.textContent = 'スポット検索＋Googleマップ連携';
    } else {
      badge.textContent = state.settings.googleMapsApiKey ? 'Google Places API 有効' : '';
    }
  }

  const listEl = document.getElementById('map-list');

  if (tab === 'search') {
    if (state.mapSearch.loading) {
      document.getElementById('map-count-label').textContent = 'お店を検索中...';
      listEl.innerHTML = `<div style="padding:20px;text-align:center;color:var(--muted);font-size:0.85rem;">🔍 検索しています...</div>`;
      return;
    }

    document.getElementById('map-count-label').textContent =
      results.length > 0 ? `${results.length}件のお店が見つかりました` : '上の検索欄からお店や周辺スポットを検索できます';

    if (results.length === 0) {
      const lastQ = state.mapSearch.lastQuery || '';
      if (lastQ) {
        const parsedLast = parseGoogleMapsInput(lastQ);
        if (parsedLast.isShortUrl && parsedLast.url && !isValidLatLng(parsedLast.lat, parsedLast.lng)) {
          listEl.innerHTML = `
            <div style="padding:16px;text-align:center;color:var(--muted);font-size:0.82rem;display:flex;flex-direction:column;gap:10px;align-items:center;">
              <div>短縮URL（<code>maps.app.goo.gl</code> 等）はブラウザから直接座標を取得できません。下のボタンでリンクを開き、アドレスバーの長いURLを貼るか、店名で検索してください。</div>
              <div style="display:flex;flex-wrap:wrap;gap:6px;justify-content:center;">
                <a class="btn btn-primary btn-xs" href="${escapeHtml(parsedLast.url)}" target="_blank" rel="noopener noreferrer">↗ リンクを開いて長いURLをコピー</a>
                <button type="button" class="btn btn-secondary btn-xs" id="btn-map-record-raw">＋ URLを入れて記録画面へ</button>
              </div>
            </div>
          `;
        } else {
          listEl.innerHTML = `
            <div style="padding:16px;text-align:center;color:var(--muted);font-size:0.82rem;display:flex;flex-direction:column;gap:10px;align-items:center;">
              <div>「<strong>${escapeHtml(lastQ)}</strong>」の候補が地図データから見つかりませんでした。</div>
              <div style="display:flex;flex-wrap:wrap;gap:6px;justify-content:center;">
                <button type="button" class="btn btn-primary btn-xs" id="btn-map-record-raw">＋ この店名で記録を作成</button>
                <a class="btn btn-secondary btn-xs" href="${escapeHtml(buildGoogleMapsSearchHelperUrl(lastQ, state.userLocation))}" target="_blank" rel="noopener noreferrer">↗ Googleマップで探す</a>
              </div>
            </div>
          `;
        }
        document.getElementById('btn-map-record-raw')?.addEventListener('click', () => {
          const parsed = parseGoogleMapsInput(lastQ);
          openEditorModal({
            name: parsed.placeName || parsed.query || (parsed.url ? '' : lastQ),
            googleMapsUrl: parsed.url || '',
            lat: parsed.lat,
            lng: parsed.lng,
            placeId: parsed.placeId || ''
          });
        });
      } else {
        listEl.innerHTML = `<div style="padding:18px;text-align:center;color:var(--muted);font-size:0.82rem;">例：「一蘭 渋谷」「表参道 カフェ」またはGoogleマップURLを入力するか、「📍 周辺を探す」を押してください。</div>`;
      }
    } else {
      listEl.innerHTML = results
        .map((place, idx) => {
          const dist =
            state.userLocation && isValidLatLng(place.lat, place.lng)
              ? haversineDistanceKm(state.userLocation.lat, state.userLocation.lng, place.lat, place.lng)
              : null;
          const distStr = dist !== null ? `約${dist < 1 ? `${Math.round(dist * 1000)}m` : `${dist.toFixed(1)}km`}` : '';
          const ratingStr = place.rating
            ? `★${place.rating.toFixed(1)}${place.userRatingsTotal ? ` (${place.userRatingsTotal})` : ''}`
            : '';
          const openStr = place.openNow === true ? '営業中' : place.openNow === false ? '営業時間外' : '';
          const metaLine = [place.categoryGuess, ratingStr, openStr, distStr].filter(Boolean).join(' ・ ');

          return `
          <div class="search-result-card ${place.id === state.mapSearch.selectedId ? 'is-selected' : ''}" data-search-id="${escapeHtml(place.id)}">
            <div class="search-result-head">
              <span class="search-num-badge">${idx + 1}</span>
              <div class="search-result-meta">
                <strong>${escapeHtml(place.name)}</strong>
                ${metaLine ? `<div class="search-result-sub">${escapeHtml(metaLine)}</div>` : ''}
                ${place.address ? `<div class="search-result-sub">📍 ${escapeHtml(place.address)}</div>` : ''}
              </div>
            </div>
            <div class="search-result-actions">
              <button type="button" class="btn btn-primary btn-xs" data-action="record-place">＋ 記録する</button>
              <a class="btn btn-secondary btn-xs" href="${escapeHtml(place.googleMapsUrl)}" target="_blank" rel="noopener noreferrer">Googleマップ</a>
              <a class="btn btn-secondary btn-xs" href="${escapeHtml(buildGoogleMapsDirectionsUrl(place))}" target="_blank" rel="noopener noreferrer">徒歩ルート</a>
            </div>
          </div>
          `;
        })
        .join('');

      listEl.querySelectorAll('.search-result-card').forEach((card) => {
        const place = results.find((r) => r.id === card.dataset.searchId);
        if (!place) return;
        card.addEventListener('click', (e) => {
          if (e.target.closest('a, button')) return;
          state.mapSearch.selectedId = place.id;
          state.selectedVisitId = null;
          mapController?.focusSearchResult(place);
          renderMapSearchFloatingCard(place);
          listEl.querySelectorAll('.search-result-card').forEach((el) => {
            el.classList.toggle('is-selected', el === card);
          });
        });
        card.querySelector('[data-action="record-place"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          openEditorFromPlace(place);
        });
      });
    }

    if (mapController) {
      mapController.setVisits(state.visits, state.selectedVisitId);
      mapController.setSearchResults(results, state.mapSearch.selectedId, { fit: false });
    }
    return;
  }

  document.getElementById('map-count-label').textContent = `${mappable.length}軒のマップピン（全${state.visits.length}軒）`;

  listEl.innerHTML = state.visits
    .map((v) => {
      const hasPin = isValidLatLng(v.lat, v.lng);
      const sample = isSampleVisit(v);
      const safeThumb = isSafeImageSrc(v.photos?.[0]) ? escapeHtml(v.photos[0].trim()) : '';
      return `
      <button type="button" class="map-list-item ${v.id === state.selectedVisitId ? 'is-selected' : ''}" data-id="${escapeHtml(v.id)}">
        ${
          safeThumb
            ? `<img src="${safeThumb}" alt="" />`
            : `<div style="width:52px;height:52px;border-radius:8px;background:var(--surface-subtle);display:flex;align-items:center;justify-content:center;flex-shrink:0;">🍽</div>`
        }
        <div class="map-list-meta">
          <strong>${escapeHtml(v.name)} ${sample ? `<span class="sample-pill">サンプル</span>` : ''}</strong>
          <span>${formatStars(v.rating)} ・ ${escapeHtml(v.area || 'エリア未設定')}</span>
          <span>${hasPin ? '📍 ピン登録済み' : '⚠️ 座標未設定（Googleマップ検索可）'}</span>
        </div>
      </button>
    `;
    })
    .join('');

  listEl.querySelectorAll('.map-list-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const visit = state.visits.find((v) => v.id === btn.dataset.id);
      if (!visit) return;
      state.selectedVisitId = visit.id;
      state.mapSearch.selectedId = null;
      highlightMapListItem(visit.id);
      renderMapFloatingCard(visit);
      if (isValidLatLng(visit.lat, visit.lng)) {
        mapController?.focusVisit(visit);
      } else {
        showToast('座標が未登録です。「Googleマップ」からURLを読み込めます。');
      }
    });
  });

  if (mapController) {
    mapController.setVisits(state.visits, state.selectedVisitId);
    mapController.setSearchResults(results, state.mapSearch.selectedId, { fit: false });
  }
}

async function runMapPlaceSearch({ query = '', location = null, mode = 'text' } = {}) {
  ensureMapInitialized();
  const seq = ++mapSearchSeq;
  state.mapSearch.loading = true;
  state.mapSearch.tab = 'search';
  state.mapSearch.lastQuery = String(query || '').trim();
  renderMapView();

  try {
    const loc = location || state.userLocation || mapController?.getCenter() || null;
    let effectiveQuery = String(query || '').trim();

    if (effectiveQuery) {
      const resolved = await resolveGoogleMapsLink(effectiveQuery);
      if (seq !== mapSearchSeq) return;
      if (isValidLatLng(resolved.lat, resolved.lng)) {
        const rev = await reverseGeocodeCoords(resolved.lat, resolved.lng);
        if (seq !== mapSearchSeq) return;
        const name = resolved.placeName || resolved.query || 'Googleマップの場所';
        const place = {
          id: `url-${resolved.lat}-${resolved.lng}`,
          source: 'url',
          placeId: resolved.placeId || '',
          name,
          address: rev.address || '',
          area: rev.area || '',
          lat: resolved.lat,
          lng: resolved.lng,
          rating: null,
          userRatingsTotal: null,
          openNow: null,
          types: [],
          categoryGuess: guessCategoryFromPlace(name, []),
          googleMapsUrl: resolved.resolvedUrl || buildGoogleMapsPlaceUrl({ name, lat: resolved.lat, lng: resolved.lng, placeId: resolved.placeId || '' })
        };
        state.mapSearch.results = [place];
        state.mapSearch.engine = 'url';
        state.mapSearch.selectedId = place.id;
        state.mapSearch.loading = false;
        renderMapView();
        mapController.setSearchResults([place], place.id, { fit: true });
        renderMapSearchFloatingCard(place);
        showToast(`「${place.name}」をGoogleマップURLからマップに反映しました`);
        return;
      }

      if (resolved.isShortUrl && resolved.resolveFailedShortUrl && !resolved.placeName && !resolved.query) {
        state.mapSearch.results = [];
        state.mapSearch.selectedId = null;
        state.mapSearch.loading = false;
        renderMapView();
        showToast('短縮URL（maps.app.goo.gl）はブラウザから直接展開できないため、店名検索または開いた先の長いURLをお試しください');
        return;
      }

      if (resolved.url && (resolved.placeName || resolved.query)) {
        effectiveQuery = resolved.placeName || resolved.query;
      }
    }

    const res = await searchPlaces({
      query: effectiveQuery,
      location: loc,
      apiKey: state.settings.googleMapsApiKey,
      mode
    });
    if (seq !== mapSearchSeq) return;

    state.mapSearch.results = res.results;
    state.mapSearch.engine = res.engine;
    state.mapSearch.selectedId = res.results[0]?.id || null;
    state.mapSearch.loading = false;

    renderMapView();
    mapController.setSearchResults(res.results, state.mapSearch.selectedId, { fit: true });

    if (res.results.length > 0) {
      renderMapSearchFloatingCard(res.results[0]);
      const msg = res.fallbackReason
        ? `${res.results.length}件見つかりました（通常検索へフォールバック）`
        : `${res.results.length}件のお店が見つかりました`;
      showToast(msg);
    } else {
      document.getElementById('map-selected-card').hidden = true;
      showToast('該当するお店が見つかりませんでした。「＋ この店名で記録を作成」もご利用いただけます');
    }
  } catch (err) {
    if (seq !== mapSearchSeq) return;
    state.mapSearch.loading = false;
    renderMapView();
    showToast(`検索エラー: ${err.message}`);
  }
}

function highlightMapListItem(id) {
  document.querySelectorAll('#map-list .map-list-item').forEach((el) => {
    el.classList.toggle('is-selected', el.dataset.id === id);
  });
}

function renderMapFloatingCard(visit) {
  const card = document.getElementById('map-selected-card');
  if (!visit) {
    card.hidden = true;
    return;
  }
  const safeThumb = isSafeImageSrc(visit.photos?.[0]) ? escapeHtml(visit.photos[0].trim()) : '';
  card.hidden = false;
  card.innerHTML = `
    ${safeThumb ? `<img src="${safeThumb}" alt="${escapeHtml(visit.name)}" />` : ''}
    <div class="map-floating-info">
      <h3>${escapeHtml(visit.name)}</h3>
      <p>${formatStars(visit.rating)} ・ ${escapeHtml(visit.area || visit.address || '')}</p>
      <div class="map-floating-btns">
        <button type="button" class="btn btn-primary btn-xs" id="mf-detail">詳細・SNS共有</button>
        <a class="btn btn-secondary btn-xs" href="${escapeHtml(buildGoogleMapsDirectionsUrl(visit))}" target="_blank" rel="noopener noreferrer">経路案内</a>
        <button type="button" class="btn btn-ghost btn-xs" id="mf-close">✕</button>
      </div>
    </div>
  `;
  document.getElementById('mf-detail').addEventListener('click', () => openDetailModal(visit));
  document.getElementById('mf-close').addEventListener('click', () => {
    card.hidden = true;
  });
}

function renderMapSearchFloatingCard(place) {
  const card = document.getElementById('map-selected-card');
  if (!place) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  const ratingText = place.rating ? `★${place.rating.toFixed(1)} ・ ` : '';
  card.innerHTML = `
    <div style="width:58px;height:58px;border-radius:10px;background:color-mix(in srgb, #2563EB 14%, var(--surface-subtle));display:flex;align-items:center;justify-content:center;font-size:1.5rem;flex-shrink:0;">📍</div>
    <div class="map-floating-info">
      <h3>${escapeHtml(place.name)}</h3>
      <p>${escapeHtml(ratingText + (place.address || place.area || place.categoryGuess))}</p>
      <div class="map-floating-btns">
        <button type="button" class="btn btn-primary btn-xs" id="mf-record-place">＋ 食べ歩きを記録</button>
        <a class="btn btn-secondary btn-xs" href="${escapeHtml(place.googleMapsUrl)}" target="_blank" rel="noopener noreferrer">Googleマップ</a>
        <a class="btn btn-secondary btn-xs" href="${escapeHtml(buildGoogleMapsDirectionsUrl(place))}" target="_blank" rel="noopener noreferrer">経路案内</a>
        <button type="button" class="btn btn-ghost btn-xs" id="mf-search-close">✕</button>
      </div>
    </div>
  `;
  document.getElementById('mf-record-place').addEventListener('click', () => openEditorFromPlace(place));
  document.getElementById('mf-search-close').addEventListener('click', () => {
    card.hidden = true;
  });
}

function openEditorFromPlace(place) {
  openEditorModal({
    name: place.name,
    category: CATEGORIES.includes(place.categoryGuess) ? place.categoryGuess : CATEGORIES[0],
    area: place.area || '',
    address: place.address || '',
    lat: place.lat,
    lng: place.lng,
    googleMapsUrl: place.googleMapsUrl || '',
    placeId: place.placeId || ''
  });
}

function renderSettingsStats() {
  const total = state.visits.length;
  const photos = state.visits.reduce((s, v) => s + (v.photos?.length || 0), 0);
  const pinned = state.visits.filter((v) => isValidLatLng(v.lat, v.lng)).length;
  const avg = total
    ? (state.visits.reduce((s, v) => s + (Number(v.rating) || 0), 0) / total).toFixed(1)
    : '0.0';

  document.getElementById('stats-breakdown').innerHTML = `
    <div class="stat-tile"><div class="stat-tile-val">${total}</div><div class="stat-tile-lbl">記録したお店</div></div>
    <div class="stat-tile"><div class="stat-tile-val">${photos}</div><div class="stat-tile-lbl">保存した写真</div></div>
    <div class="stat-tile"><div class="stat-tile-val">${pinned}</div><div class="stat-tile-lbl">マップ登録済み</div></div>
    <div class="stat-tile"><div class="stat-tile-val">★${avg}</div><div class="stat-tile-lbl">平均おすすめ度</div></div>
  `;
}

// ---------- Editor Modal ----------
function setGmapsParseStatus({ kind = 'ok', message = '', actions = [] } = {}) {
  const box = document.getElementById('gmaps-parse-status');
  if (!box) return;
  if (!message) {
    box.hidden = true;
    box.className = 'gmaps-parse-status';
    box.innerHTML = '';
    return;
  }
  box.hidden = false;
  box.className = `gmaps-parse-status is-${kind}`;
  box.innerHTML = `<div>${escapeHtml(message)}</div>`;
  if (actions.length > 0) {
    const row = document.createElement('div');
    row.className = 'gmaps-parse-actions';
    actions.forEach((act) => {
      if (act.href) {
        const a = document.createElement('a');
        a.className = 'btn btn-secondary btn-xs';
        a.href = act.href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = act.label;
        row.appendChild(a);
      } else if (typeof act.onClick === 'function') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-secondary btn-xs';
        btn.textContent = act.label;
        btn.addEventListener('click', act.onClick);
        row.appendChild(btn);
      }
    });
    box.appendChild(row);
  }
}

function applyPickedPlaceToEditor(picked) {
  if (!picked) return;
  document.getElementById('field-name').value = picked.name;
  if (picked.area) document.getElementById('field-area').value = picked.area;
  if (picked.address) document.getElementById('field-address').value = picked.address;
  if (isValidLatLng(picked.lat, picked.lng)) {
    document.getElementById('field-lat').value = picked.lat;
    document.getElementById('field-lng').value = picked.lng;
  }
  document.getElementById('field-gmaps-url').value = picked.googleMapsUrl || '';
  lastParsedGmapsInput = picked.googleMapsUrl || '';
  document.getElementById('field-place-id').value = picked.placeId || '';
  if (CATEGORIES.includes(picked.categoryGuess)) {
    document.getElementById('field-category').value = picked.categoryGuess;
  }
  const resultsEl = document.getElementById('editor-place-results');
  if (resultsEl) resultsEl.hidden = true;
  setGmapsParseStatus({
    kind: 'ok',
    message: `「${picked.name}」の位置情報・住所を反映しました。`
  });
  showToast(`「${picked.name}」の位置情報を入力しました`);
}

function openEditorModal(visit = null) {
  const isEdit = Boolean(visit?.id);
  document.getElementById('editor-title').textContent = isEdit ? '記録を編集する' : '新しいお店を記録する';
  document.getElementById('edit-id').value = visit?.id || '';
  document.getElementById('field-name').value = visit?.name || '';
  document.getElementById('field-category').value = CATEGORIES.includes(visit?.category) ? visit.category : CATEGORIES[0];
  document.getElementById('field-date').value = visit?.visitDate || formatLocalDate();
  document.getElementById('field-area').value = visit?.area || '';
  document.getElementById('field-price').value = visit?.price != null && visit?.price !== '' ? visit.price : '';
  document.getElementById('field-place-id').value = visit?.placeId || '';
  document.getElementById('field-editor-place-search').value = '';
  const resultsEl = document.getElementById('editor-place-results');
  resultsEl.hidden = true;
  resultsEl.innerHTML = '';
  setGmapsParseStatus({ message: '' });
  document.getElementById('field-gmaps-url').value = visit?.googleMapsUrl || '';
  lastParsedGmapsInput = '';
  document.getElementById('field-address').value = visit?.address || '';
  document.getElementById('field-lat').value = isValidLatLng(visit?.lat, visit?.lng) ? visit.lat : '';
  document.getElementById('field-lng').value = isValidLatLng(visit?.lat, visit?.lng) ? visit.lng : '';
  document.getElementById('field-menu').value = visit?.menu || '';
  document.getElementById('field-memo').value = visit?.memo || '';
  document.getElementById('field-tags').value = (visit?.tags || []).join(', ');

  state.editorPhotos = (visit?.photos || []).filter((p) => isSafeImageSrc(p));
  renderEditorPhotoThumbs();
  setEditorRating(visit?.rating || 5);
  openModal('modal-editor');
}

async function runEditorPlaceSearch({ overrideQuery = '', autoPickSingle = false } = {}) {
  const input = document.getElementById('field-editor-place-search');
  const nameFallback = document.getElementById('field-name').value.trim();
  const areaFallback = document.getElementById('field-area').value.trim();
  const rawInput = String(overrideQuery || input.value || '').trim();
  const query = rawInput || [nameFallback, areaFallback].filter(Boolean).join(' ');
  const resultsEl = document.getElementById('editor-place-results');

  if (!query) {
    showToast('店名または駅名・エリアを入力してください');
    input.focus();
    return;
  }

  // If the user pasted a Google Maps URL or coordinates into the place search field, handle it directly
  if (!overrideQuery) {
    const maybeUrl = parseGoogleMapsInput(query);
    if (maybeUrl.url || isValidLatLng(maybeUrl.lat, maybeUrl.lng)) {
      document.getElementById('field-gmaps-url').value = query;
      await applyParsedGoogleMapsUrl();
      return;
    }
  }

  const seq = ++editorSearchSeq;
  resultsEl.hidden = false;
  resultsEl.innerHTML = `<div style="padding:8px;font-size:0.8rem;color:var(--muted);">🔍 「${escapeHtml(query)}」を検索中...</div>`;

  try {
    const res = await searchPlaces({
      query,
      location: state.userLocation,
      apiKey: state.settings.googleMapsApiKey,
      mode: 'text'
    });
    if (seq !== editorSearchSeq) return;

    if (!res.results.length) {
      resultsEl.innerHTML = `
        <div class="editor-place-empty">
          <div>「<strong>${escapeHtml(query)}</strong>」の候補が地図データから見つかりませんでした。</div>
          <div class="editor-place-empty-actions">
            <button type="button" class="btn btn-secondary btn-xs" id="btn-empty-fill-name">✏️ 店名に「${escapeHtml(query)}」を入力</button>
            <a class="btn btn-secondary btn-xs" href="${escapeHtml(buildGoogleMapsSearchHelperUrl(query, state.userLocation))}" target="_blank" rel="noopener noreferrer">↗ Googleマップで探す</a>
          </div>
        </div>
      `;
      document.getElementById('btn-empty-fill-name')?.addEventListener('click', () => {
        document.getElementById('field-name').value = query;
        const guessedCat = guessCategoryFromPlace(query);
        if (CATEGORIES.includes(guessedCat)) {
          document.getElementById('field-category').value = guessedCat;
        }
        resultsEl.hidden = true;
        showToast(`店名に「${query}」を入力しました`);
      });
      return;
    }

    if (autoPickSingle && res.results.length === 1) {
      applyPickedPlaceToEditor(res.results[0]);
      return;
    }

    resultsEl.innerHTML = res.results
      .slice(0, 8)
      .map(
        (p, i) => `
      <button type="button" class="editor-place-item" data-idx="${i}">
        <div>
          <strong>${escapeHtml(p.name)}${p.rating ? ` ★${p.rating.toFixed(1)}` : ''}</strong>
          <small>${escapeHtml(p.address || p.area || '住所情報なし')}</small>
        </div>
        <span class="btn btn-secondary btn-xs">選択</span>
      </button>
    `
      )
      .join('');

    resultsEl.querySelectorAll('.editor-place-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = res.results[Number(btn.dataset.idx)];
        applyPickedPlaceToEditor(picked);
      });
    });
  } catch (err) {
    if (seq !== editorSearchSeq) return;
    resultsEl.innerHTML = `<div style="padding:8px;font-size:0.8rem;color:var(--accent);">検索エラー: ${escapeHtml(err.message)}</div>`;
  }
}

function setEditorRating(val) {
  state.editorRating = Math.max(1, Math.min(5, Number(val) || 5));
  document.querySelectorAll('#star-picker .star-btn').forEach((btn) => {
    btn.classList.toggle('is-on', Number(btn.dataset.value) <= state.editorRating);
  });
  document.getElementById('star-label').textContent = `${state.editorRating} / 5`;
}

async function handlePhotoFiles(fileList) {
  const files = Array.from(fileList || []).filter(
    (f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|heif|avif)$/i.test(f.name || '')
  );
  if (!files.length) return;
  showToast('写真を最適化して読み込み中...');
  for (const file of files) {
    try {
      const dataUrl = await compressImageFile(file);
      state.editorPhotos.push(dataUrl);
    } catch {
      showToast('一部の画像を読み込めませんでした');
    }
  }
  renderEditorPhotoThumbs();
}

function renderEditorPhotoThumbs() {
  const wrap = document.getElementById('photo-preview-list');
  wrap.innerHTML = state.editorPhotos
    .map((src, idx) => {
      const safeSrc = isSafeImageSrc(src) ? escapeHtml(src.trim()) : '';
      return `
      <div class="photo-thumb-item ${idx === 0 ? 'is-cover' : ''}" data-idx="${idx}" title="クリックで表紙に設定">
        ${safeSrc ? `<img src="${safeSrc}" alt="写真プレビュー ${idx + 1}" />` : ''}
        ${idx === 0 ? `<span class="photo-cover-tag">表紙</span>` : ''}
        <button type="button" class="photo-remove-btn" data-remove="${idx}" aria-label="写真を削除">✕</button>
      </div>
    `;
    })
    .join('');

  wrap.querySelectorAll('.photo-thumb-item').forEach((el) => {
    el.addEventListener('click', (e) => {
      const rem = e.target.closest('[data-remove]');
      if (rem) {
        state.editorPhotos.splice(Number(rem.dataset.remove), 1);
        renderEditorPhotoThumbs();
        return;
      }
      const idx = Number(el.dataset.idx);
      if (idx > 0) {
        const [picked] = state.editorPhotos.splice(idx, 1);
        state.editorPhotos.unshift(picked);
        renderEditorPhotoThumbs();
      }
    });
  });
}

async function applyParsedGoogleMapsUrl({ silentEmpty = false } = {}) {
  const urlInput = document.getElementById('field-gmaps-url');
  const raw = urlInput.value.trim();
  if (!raw) {
    lastParsedGmapsInput = '';
    if (!silentEmpty) setGmapsParseStatus({ message: '' });
    return;
  }

  lastParsedGmapsInput = raw;
  setGmapsParseStatus({ kind: 'warn', message: '⏳ Googleマップ情報を解析しています...' });
  const parsed = await resolveGoogleMapsLink(raw);

  const normalizedUrl = parsed.resolvedUrl || parsed.url;
  if (normalizedUrl && normalizedUrl !== raw) {
    urlInput.value = normalizedUrl;
    lastParsedGmapsInput = normalizedUrl;
  }

  const nameInput = document.getElementById('field-name');
  const areaInput = document.getElementById('field-area');
  const addrInput = document.getElementById('field-address');
  const catSelect = document.getElementById('field-category');
  const placeIdInput = document.getElementById('field-place-id');

  if (parsed.placeId) {
    placeIdInput.value = parsed.placeId;
  }

  if (isValidLatLng(parsed.lat, parsed.lng)) {
    document.getElementById('field-lat').value = parsed.lat;
    document.getElementById('field-lng').value = parsed.lng;

    const actions = [];
    if (parsed.placeName) {
      if (!nameInput.value.trim()) {
        nameInput.value = parsed.placeName;
        const guessedCat = guessCategoryFromPlace(parsed.placeName);
        if (catSelect.value === CATEGORIES[0] && CATEGORIES.includes(guessedCat)) {
          catSelect.value = guessedCat;
        }
      } else if (nameInput.value.trim() !== parsed.placeName) {
        actions.push({
          label: `店名を「${parsed.placeName}」に更新`,
          onClick: () => {
            nameInput.value = parsed.placeName;
            setGmapsParseStatus({
              kind: 'ok',
              message: `座標と店名「${parsed.placeName}」を反映しました。`
            });
          }
        });
      }
    }

    if (!areaInput.value.trim() || !addrInput.value.trim()) {
      const rev = await reverseGeocodeCoords(parsed.lat, parsed.lng);
      if (rev.area && !areaInput.value.trim()) areaInput.value = rev.area;
      if (rev.address && !addrInput.value.trim()) addrInput.value = rev.address;
    }

    setGmapsParseStatus({
      kind: 'ok',
      message: `Googleマップから座標（${parsed.lat}, ${parsed.lng}）${parsed.placeName ? `・店名「${parsed.placeName}」` : ''}を反映しました。`,
      actions
    });
    showToast('Googleマップ情報から座標・住所を反映しました');
    return;
  }

  // Short link (maps.app.goo.gl / goo.gl/maps) without local redirect proxy
  if (parsed.isShortUrl && parsed.resolveFailedShortUrl) {
    const searchTerm = parsed.placeName || parsed.query;
    if (searchTerm) {
      if (!nameInput.value.trim()) nameInput.value = searchTerm;
      document.getElementById('field-editor-place-search').value = searchTerm;
      setGmapsParseStatus({
        kind: 'warn',
        message: `短縮URL内のテキスト「${searchTerm}」から候補を検索しています...`
      });
      await runEditorPlaceSearch({ overrideQuery: searchTerm, autoPickSingle: false });
      return;
    }

    setGmapsParseStatus({
      kind: 'warn',
      message: '「maps.app.goo.gl」等の短縮URLはブラウザ制限により直接座標を取得できません。下のボタンでリンクを開いてアドレスバーの長いURLを貼るか、上の「店舗検索」で店名を入力してください。',
      actions: [
        { href: parsed.url, label: '↗ リンクを開いて長いURLをコピー' },
        {
          label: '🔍 上の「店舗検索」へ移動',
          onClick: () => document.getElementById('field-editor-place-search')?.focus()
        }
      ]
    });
    showToast('短縮URLは直接展開できないため、開いた先のURLまたは店名検索をご利用ください');
    return;
  }

  // URL with place name or search query (e.g. ?query=一蘭+渋谷, /maps/place/店名/) or plain text typed into URL box
  const fallbackSearch = parsed.placeName || parsed.query || (!parsed.url ? raw : '');
  if (fallbackSearch) {
    if (!nameInput.value.trim()) {
      nameInput.value = fallbackSearch;
    }
    const guessedCat = guessCategoryFromPlace(fallbackSearch);
    if (catSelect.value === CATEGORIES[0] && CATEGORIES.includes(guessedCat)) {
      catSelect.value = guessedCat;
    }
    document.getElementById('field-editor-place-search').value = fallbackSearch;
    setGmapsParseStatus({
      kind: 'warn',
      message: `URLに座標が含まれていないため、「${fallbackSearch}」で店舗検索を実行しました。下の候補をタップすると座標・住所が反映されます。`
    });
    await runEditorPlaceSearch({ overrideQuery: fallbackSearch, autoPickSingle: true });
    return;
  }

  setGmapsParseStatus({
    kind: 'error',
    message: '座標または店名を読み取れませんでした。GoogleマップのURL、または「35.6580, 139.7016」形式の座標をご確認ください。'
  });
  showToast('座標が見つかりませんでした（リンク形式、または「緯度, 経度」をご確認ください）');
}

async function handleSaveVisit(e) {
  e.preventDefault();
  if (savingVisit) return;
  const name = document.getElementById('field-name').value.trim();
  if (!name) {
    showToast('店名を入力してください');
    document.getElementById('field-name').focus();
    return;
  }

  savingVisit = true;
  const saveBtn = document.getElementById('btn-save-visit');
  if (saveBtn) saveBtn.disabled = true;

  try {
    const id = document.getElementById('edit-id').value.trim();
    const existing = id ? state.visits.find((v) => v.id === id) : null;
    let gmapsUrl = document.getElementById('field-gmaps-url').value.trim();
    let placeId = document.getElementById('field-place-id').value.trim();
    const latRaw = document.getElementById('field-lat').value.trim();
    const lngRaw = document.getElementById('field-lng').value.trim();
    let lat = latRaw !== '' ? Number(latRaw) : null;
    let lng = lngRaw !== '' ? Number(lngRaw) : null;

    if (gmapsUrl) {
      const parsed = parseGoogleMapsInput(gmapsUrl);
      if (!isValidLatLng(lat, lng) && isValidLatLng(parsed.lat, parsed.lng)) {
        lat = parsed.lat;
        lng = parsed.lng;
      }
      if (parsed.placeId && !placeId) {
        placeId = parsed.placeId;
      }
      gmapsUrl = parsed.url || (/^https?:\/\//i.test(gmapsUrl) ? gmapsUrl : '');
    }

    const priceRaw = document.getElementById('field-price').value.trim();
    const priceNum = priceRaw !== '' ? Number(priceRaw) : NaN;
    const price = Number.isFinite(priceNum) && priceNum >= 0 ? priceNum : null;

    const payload = {
      ...(existing || {}),
      id: id || undefined,
      name,
      category: document.getElementById('field-category').value,
      visitDate: document.getElementById('field-date').value,
      area: document.getElementById('field-area').value.trim(),
      price,
      placeId,
      googleMapsUrl: gmapsUrl,
      address: document.getElementById('field-address').value.trim(),
      lat: isValidLatLng(lat, lng) ? lat : null,
      lng: isValidLatLng(lat, lng) ? lng : null,
      rating: state.editorRating,
      menu: document.getElementById('field-menu').value.trim(),
      memo: document.getElementById('field-memo').value.trim(),
      tags: parseTagString(document.getElementById('field-tags').value),
      photos: [...state.editorPhotos]
    };

    const saved = await saveVisit(payload);
    state.visits = await getAllVisits();
    state.selectedVisitId = saved.id;
    if (state.activeView === 'map' && state.mapSearch.tab === 'search') {
      state.mapSearch.tab = 'visits';
    }
    closeModal('modal-editor');
    renderAll();
    if (state.activeView === 'map') {
      if (isValidLatLng(saved.lat, saved.lng)) {
        mapController?.focusVisit(saved);
        renderMapFloatingCard(saved);
      } else {
        const card = document.getElementById('map-selected-card');
        if (card) card.hidden = true;
      }
    }
    showToast(`「${saved.name}」を記録しました！`);
    scheduleAutoSync();
  } finally {
    savingVisit = false;
    if (saveBtn) saveBtn.disabled = false;
  }
}

// ---------- Detail Modal & SNS Sharing ----------
function openDetailModal(visit) {
  state.selectedVisitId = visit.id;
  document.getElementById('detail-title').textContent = visit.name;
  const embedUrl = buildGoogleMapsEmbedUrl(visit, state.settings.googleMapsApiKey);
  const shareText = buildShareText(visit, state.settings.defaultHashtags);
  const safePhotos = (visit.photos || []).filter((p) => isSafeImageSrc(p));
  const hasPrice = visit.price != null && visit.price !== '' && Number.isFinite(Number(visit.price));

  const body = document.getElementById('detail-body');
  body.innerHTML = `
    ${
      safePhotos.length
        ? `<div class="detail-gallery">${safePhotos
            .map((p, i) => `<img src="${escapeHtml(p.trim())}" alt="${escapeHtml(visit.name)} 写真${i + 1}" data-zoom-idx="${i}" />`)
            .join('')}</div>`
        : ''
    }

    <div class="detail-header-info">
      <div class="detail-badges">
        <span class="badge badge-accent">${escapeHtml(visit.category)}</span>
        ${visit.area ? `<span class="badge badge-matcha">📍 ${escapeHtml(visit.area)}</span>` : ''}
        ${isSampleVisit(visit) ? `<span class="sample-pill">サンプル（ダミーデータ）</span>` : ''}
        <span class="card-date">${escapeHtml(visit.visitDate || '')}</span>
      </div>
      <h3>${escapeHtml(visit.name)}</h3>
      <div class="detail-badges">
        <span class="card-stars">${formatStars(visit.rating)} (${visit.rating}/5)</span>
        ${hasPrice ? `<span class="mini-tag">💴 ¥${Number(visit.price).toLocaleString()}</span>` : ''}
      </div>
    </div>

    ${
      visit.menu || visit.memo || visit.tags?.length
        ? `<div class="detail-section-card">
            ${visit.menu ? `<div><strong>食べたメニュー：</strong>${escapeHtml(visit.menu)}</div>` : ''}
            ${visit.memo ? `<p style="margin:0;white-space:pre-line;">${escapeHtml(visit.memo)}</p>` : ''}
            ${
              visit.tags?.length
                ? `<div class="card-tags">${visit.tags.map((t) => `<span class="mini-tag">#${escapeHtml(t)}</span>`).join('')}</div>`
                : ''
            }
          </div>`
        : ''
    }

    <div class="detail-section-card">
      <h4>📍 Googleマップ・アクセス連携</h4>
      ${visit.address ? `<div style="font-size:0.86rem;color:var(--muted);">${escapeHtml(visit.address)}</div>` : ''}
      ${
        isValidLatLng(visit.lat, visit.lng)
          ? `<div style="font-family:var(--font-mono);font-size:0.78rem;color:var(--muted);">座標: ${visit.lat}, ${visit.lng}</div>`
          : ''
      }
      <div class="sns-btn-row">
        <a class="btn btn-primary btn-sm" href="${escapeHtml(buildGoogleMapsUrl(visit))}" target="_blank" rel="noopener noreferrer">Googleマップで開く</a>
        <a class="btn btn-secondary btn-sm" href="${escapeHtml(buildGoogleMapsDirectionsUrl(visit))}" target="_blank" rel="noopener noreferrer">徒歩ルート案内</a>
        <button type="button" class="btn btn-secondary btn-sm" id="btn-detail-show-map">アプリ内マップで表示</button>
      </div>
      ${embedUrl ? `<iframe class="gmaps-embed-frame" loading="lazy" allowfullscreen src="${escapeHtml(embedUrl)}" title="Googleマッププレビュー"></iframe>` : ''}
    </div>

    <div class="detail-section-card">
      <h4>📣 SNSで食べ歩き記録を共有する</h4>
      <div class="share-options-row">
        <label class="check-row">
          <input type="checkbox" id="detail-share-include-map" checked />
          <span>📍 GoogleマップURLを含める</span>
        </label>
      </div>
      <textarea id="detail-share-textarea" class="share-text-preview" rows="5">${escapeHtml(shareText)}</textarea>
      <div class="sns-btn-row">
        ${
          safePhotos.length
            ? `<button type="button" class="btn btn-primary btn-sm" id="btn-share-photos">📸 写真付きで共有（LINE・X・${Math.min(safePhotos.length, 4)}枚）</button>`
            : ''
        }
        <button type="button" class="btn btn-x btn-sm" id="btn-share-x">${safePhotos.length ? '𝕏 テキストのみで投稿' : '𝕏 (Twitter) で投稿'}</button>
        <button type="button" class="btn btn-line btn-sm" id="btn-share-line">${safePhotos.length ? 'LINE テキストのみで送る' : 'LINE で送る'}</button>
        <button type="button" class="btn btn-ig btn-sm" id="btn-share-ig">Instagram用カード作成</button>
        <button type="button" class="btn btn-secondary btn-sm" id="btn-copy-share">テキストコピー</button>
      </div>
      ${
        safePhotos.length
          ? `<p class="share-hint">💡 LINEやXに写真も載せる場合は「📸 写真付きで共有」（最大4枚）をお使いください（iPhoneでは写真が落ちないよう画像のみ共有シートへ渡し、投稿文は自動コピーするためLINE/X側で貼り付けできます）。下の「𝕏」「LINE」ボタンは仕様上テキスト専用です。</p>`
          : ''
      }
    </div>
  `;

  body.querySelectorAll('[data-zoom-idx]').forEach((img) => {
    img.addEventListener('click', () => {
      openLightbox(safePhotos, Number(img.dataset.zoomIdx) || 0);
    });
  });

  document.getElementById('btn-detail-show-map').addEventListener('click', () => {
    closeModal('modal-detail');
    state.selectedVisitId = visit.id;
    state.mapSearch.tab = 'visits';
    state.mapSearch.selectedId = null;
    switchView('map');
    renderMapView();
    if (isValidLatLng(visit.lat, visit.lng)) {
      mapController.focusVisit(visit);
    } else {
      showToast('座標が未登録のため、Googleマップリンクをご利用ください');
    }
    renderMapFloatingCard(visit);
    highlightMapListItem(visit.id);
  });

  let preloadedPhotoFiles = null;
  if (safePhotos.length) {
    prepareSharePhotoFiles(visit, 4)
      .then((files) => {
        preloadedPhotoFiles = files;
      })
      .catch(() => {});
  }

  const shareTextarea = document.getElementById('detail-share-textarea');
  const includeMapToggle = document.getElementById('detail-share-include-map');
  let lastAutoShareText = shareText;
  includeMapToggle?.addEventListener('change', () => {
    const includeMapUrl = includeMapToggle.checked;
    const nextAuto = buildShareText(visit, state.settings.defaultHashtags, { includeMapUrl });
    const currentVal = shareTextarea.value;
    if (currentVal.trim() === lastAutoShareText.trim()) {
      shareTextarea.value = nextAuto;
    } else {
      const mapUrl = buildShareGoogleMapsUrl(visit);
      if (!includeMapUrl) {
        shareTextarea.value = currentVal
          .split('\n')
          .filter((line) => !line.trim().startsWith('📍 '))
          .join('\n')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
      } else if (mapUrl && !currentVal.includes(mapUrl)) {
        const lines = currentVal.split('\n');
        const lastLine = lines[lines.length - 1] || '';
        if (lastLine.trim().startsWith('#')) {
          lines.splice(lines.length - 1, 0, `📍 ${mapUrl}`);
        } else {
          lines.push(`📍 ${mapUrl}`);
        }
        shareTextarea.value = lines.join('\n').trim();
      }
    }
    lastAutoShareText = nextAuto;
  });

  const getEditedText = () => shareTextarea.value;
  document.getElementById('btn-share-photos')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-share-photos');
    if (btn) btn.disabled = true;
    try {
      const res = await nativeSharePhotos(visit, getEditedText(), {
        maxPhotos: 4,
        copyText: true,
        preloadedFiles: preloadedPhotoFiles
      });
      if (res.mode === 'shared') {
        if (res.filesOnlyTextCopied) {
          showToast(`写真${res.fileCount}枚を共有しました（本文はコピー済みなのでLINE/Xで貼り付けできます）`);
        } else {
          showToast(`写真${res.fileCount}枚を共有しました${res.copied ? '（本文もコピー済み）' : ''}`);
        }
      } else {
        showToast(
          `写真${res.fileCount}枚を保存しました${res.copied ? '（本文もコピー済み）' : ''}。SNSの投稿画面から添付してください`
        );
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        showToast(err?.message || '写真の共有に失敗しました');
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  document.getElementById('btn-share-x').addEventListener('click', () => {
    window.open(buildXShareUrl(getEditedText()), '_blank', 'noopener,noreferrer');
  });
  document.getElementById('btn-share-line').addEventListener('click', () => {
    window.open(buildLineShareUrl(getEditedText()), '_blank', 'noopener,noreferrer');
  });
  document.getElementById('btn-copy-share').addEventListener('click', async () => {
    const ok = await copyTextSafely(getEditedText());
    showToast(ok ? '投稿テキストをコピーしました' : 'コピーに失敗しました');
  });
  document.getElementById('btn-share-ig').addEventListener('click', () => {
    openInstagramStudio(visit);
  });

  openModal('modal-detail');
}

function openInstagramStudio(visit) {
  state.igStudio.visit = visit;
  openModal('modal-ig-studio');
  redrawInstagramStudio();
}

async function redrawInstagramStudio() {
  if (!state.igStudio.visit) return;
  const seq = ++igRenderSeq;
  const previewCanvas = document.getElementById('ig-preview-canvas');
  const offscreen = document.createElement('canvas');
  try {
    await renderInstagramCard(offscreen, state.igStudio.visit, {
      template: state.igStudio.template,
      aspect: state.igStudio.aspect
    });
    if (seq !== igRenderSeq) return;
    previewCanvas.width = offscreen.width;
    previewCanvas.height = offscreen.height;
    previewCanvas.getContext('2d').drawImage(offscreen, 0, 0);
  } catch {
    if (seq === igRenderSeq) showToast('プレビュー画像の描画に失敗しました');
  }
}

// ---------- Cloud Sync ----------
function renderSyncStatus() {
  const badge = document.getElementById('sync-status-badge');
  const lastEl = document.getElementById('sync-last-time');
  const topBtn = document.getElementById('btn-sync-top');
  const clientId = (state.settings.googleClientId || '').trim();
  const connected = clientId && driveSync.hasValidToken(clientId);

  if (topBtn) {
    topBtn.hidden = !clientId;
  }

  if (badge) {
    badge.classList.remove('is-ok', 'is-accent');
    if (state.syncing) {
      badge.textContent = '同期中...';
      badge.classList.add('is-accent');
    } else if (connected) {
      badge.textContent = 'Google接続中';
      badge.classList.add('is-ok');
    } else if (clientId) {
      badge.textContent = 'ID設定済み（未認証）';
    } else {
      badge.textContent = '未設定';
    }
  }

  if (lastEl) {
    if (state.settings.lastSyncedAt) {
      const d = new Date(state.settings.lastSyncedAt);
      lastEl.textContent = `最終同期：${d.toLocaleString('ja-JP')}`;
    } else {
      lastEl.textContent = '最終同期：未同期';
    }
  }
}

function scheduleAutoSync() {
  const clientId = (state.settings.googleClientId || '').trim();
  if (!clientId || !state.settings.autoSync) return;
  if (!driveSync.hasValidToken(clientId)) return;
  runCloudSync({ interactive: false, quiet: true });
}

async function runCloudSync({ interactive = true, quiet = false } = {}) {
  if (state.syncing) return;
  const clientId = (state.settings.googleClientId || '').trim();
  if (!clientId) {
    if (!quiet) showToast('先にGoogle OAuth クライアントIDを入力してください');
    return;
  }

  state.syncing = true;
  renderSyncStatus();

  try {
    const localVisits = await getAllVisits();
    const localTombstones = loadTombstones();
    const result = await driveSync.sync(
      clientId,
      { visits: localVisits, tombstones: localTombstones },
      { interactive }
    );

    if (result.changedLocal) {
      await replaceAllVisits(result.visits);
      state.visits = await getAllVisits();
      syncSelectedMapCardAfterStateChange();
      renderAll();
    }
    saveTombstones(result.tombstones);

    state.settings = saveSettings({
      ...state.settings,
      lastSyncedAt: new Date().toISOString()
    });

    if (!quiet) {
      const { addedFromRemote, updatedFromRemote, deletedLocally } = result.stats;
      if (addedFromRemote || updatedFromRemote || deletedLocally) {
        showToast(
          `同期完了（追加 ${addedFromRemote} / 更新 ${updatedFromRemote} / 削除反映 ${deletedLocally}）`
        );
      } else {
        showToast('Googleドライブと同期しました（最新状態です）');
      }
    }
  } catch (err) {
    if (!quiet) {
      showToast(`同期エラー: ${err.message}`);
    }
  } finally {
    state.syncing = false;
    renderSyncStatus();
  }
}

// ---------- Lightbox & Helpers ----------
function openLightbox(photos, index = 0) {
  const safePhotos = (photos || []).filter((p) => isSafeImageSrc(p)).map((p) => p.trim());
  if (!safePhotos.length) return;
  state.lightbox.photos = safePhotos;
  state.lightbox.index = Math.max(0, Math.min(index, safePhotos.length - 1));
  updateLightboxView();
  openModal('modal-lightbox');
}

function stepLightbox(delta) {
  const len = state.lightbox.photos.length;
  if (len <= 1) return;
  state.lightbox.index = (state.lightbox.index + delta + len) % len;
  updateLightboxView();
}

function updateLightboxView() {
  const photos = state.lightbox.photos;
  const idx = state.lightbox.index;
  document.getElementById('lightbox-img').src = photos[idx] || '';
  const multi = photos.length > 1;
  document.getElementById('btn-lightbox-prev').hidden = !multi;
  document.getElementById('btn-lightbox-next').hidden = !multi;
  const counter = document.getElementById('lightbox-counter');
  counter.hidden = !multi;
  counter.textContent = `${idx + 1} / ${photos.length}`;
}

function jumpToGuideSection(sectionId) {
  switchView('guide');
  const searchInput = document.getElementById('guide-search-input');
  if (searchInput && searchInput.value) {
    searchInput.value = '';
    document.querySelectorAll('#guide-sections .guide-card').forEach((card) => {
      card.hidden = false;
    });
  }
  const target = document.getElementById(sectionId);
  if (!target) return;
  document.querySelectorAll('#guide-sections .guide-card').forEach((card) => {
    card.classList.toggle('is-highlighted', card === target);
  });
  setTimeout(() => {
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 60);
}

function openModal(id) {
  document.getElementById(id).hidden = false;
  document.body.style.overflow = 'hidden';
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.hidden = true;
  const anyOpen = Array.from(document.querySelectorAll('.modal-backdrop, .lightbox-backdrop')).some((m) => !m.hidden);
  if (!anyOpen) document.body.style.overflow = '';
}

function parseTagString(str) {
  return String(str || '')
    .split(/[,、\s]+/)
    .map((t) => t.replace(/^#/, '').trim())
    .filter(Boolean);
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 3200);
}

function escapeHtml(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
