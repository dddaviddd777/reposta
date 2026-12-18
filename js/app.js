// Lògica principal: mapa, marcadors, selector de carburant i fitxa de detall.
(function () {
  const { FUELS, getProvince } = window.FuelData;
  const MIN_ZOOM_DATA = 9;               // per sota d'aquest zoom no es carreguen dades
  const DEFAULT_VIEW = [[41.3874, 2.1686], 12]; // Barcelona, si no hi ha ubicació

  // ---------- Estat ----------
  const state = {
    fuel: loadPref('fuel', 'g95'),
    stations: new Map(),        // id -> estació
    provinces: new Map(),       // id -> { updated, stale }
    loading: new Set(),
    errors: new Set(),
    user: null,                 // [lat, lon]
    selectedId: null,
    thresholds: null,           // [p33, p66] del carburant actual
    sort: loadPref('sort', 'price'),
    listOpen: false,
  };
  if (!FUELS[state.fuel]) state.fuel = 'g95';

  function loadPref(k, d) { try { return localStorage.getItem('pg:' + k) || d; } catch (e) { return d; } }
  function savePref(k, v) { try { localStorage.setItem('pg:' + k, v); } catch (e) { /* ignora */ } }

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (p) => p == null ? '—' : p.toFixed(3).replace('.', ',');

  // ---------- Mapa ----------
  const map = L.map('map', { zoomControl: false, attributionControl: true })
    .setView(DEFAULT_VIEW[0], DEFAULT_VIEW[1]);
  map.attributionControl.setPrefix('Preus: <a href="https://geoportalgasolineras.es" target="_blank" rel="noopener">MITECO</a>');

  const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    crossOrigin: true, // permet guardar els mosaics al service worker per a ús sense connexió
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
  }).addTo(map);
  // En mode fosc s'inverteixen els colors del mapa amb CSS
  function setTiles() { map.getContainer().classList.toggle('dark-tiles', darkQuery.matches); }
  setTiles();
  darkQuery.addEventListener?.('change', setTiles);

  const cluster = L.markerClusterGroup({
    disableClusteringAtZoom: 14,
    maxClusterRadius: 80,
    showCoverageOnHover: false,
    spiderfyOnMaxZoom: false,
    chunkedLoading: true,
    iconCreateFunction(c) {
      let min = Infinity;
      for (const m of c.getAllChildMarkers()) if (m.options.price < min) min = m.options.price;
      return L.divIcon({
        className: '',
        html: `<div class="cluster ${band(min)}" style="width:64px;height:40px"><small>${c.getChildCount()} · des de</small><b>${fmt(min)}</b></div>`,
        iconSize: [64, 40],
      });
    },
  });
  map.addLayer(cluster);
  const markers = new Map(); // id -> marker

  let userMarker = null;

  // ---------- Selector de carburant ----------
  function renderFuels() {
    $('fuels').innerHTML = Object.entries(FUELS).map(([k, f]) =>
      `<button class="fuel" data-fuel="${k}" aria-pressed="${k === state.fuel}" title="${esc(f.label)}">${esc(f.short)}</button>`
    ).join('');
  }
  $('fuels').addEventListener('click', (e) => {
    const b = e.target.closest('[data-fuel]');
    if (!b || b.dataset.fuel === state.fuel) return;
    state.fuel = b.dataset.fuel;
    savePref('fuel', state.fuel);
    renderFuels();
    rebuildMarkers();
    if (state.selectedId) openSheet(state.selectedId);
  });

  // ---------- Panell inferior: la més barata + llista ----------
  const MAX_LIST = 60;
  function refPoint() {
    // Distàncies des de la teva ubicació si es coneix i és a prop de la vista; si no, des del centre del mapa
    if (state.user && map.getBounds().pad(0.5).contains(state.user)) return { pt: state.user, fromUser: true };
    const c = map.getCenter();
    return { pt: [c.lat, c.lng], fromUser: false };
  }
  function fmtKm(d) { return d < 1 ? Math.round(d * 1000) + ' m' : d.toFixed(1).replace('.', ',') + ' km'; }

  function visibleStations() {
    const b = map.getBounds();
    const ref = refPoint();
    const out = [];
    for (const s of state.stations.values()) {
      const p = s.prices[state.fuel];
      if (p == null || !b.contains([s.lat, s.lon])) continue;
      out.push({ s, p, d: distanceKm(ref.pt, [s.lat, s.lon]) });
    }
    return { items: out, ref };
  }

  function updatePanel() {
    const panel = $('panel');
    if (map.getZoom() < MIN_ZOOM_DATA || state.stations.size === 0) { panel.hidden = true; return; }
    panel.hidden = !$('sheet').hidden;
    const { items, ref } = visibleStations();
    const fuelLabel = FUELS[state.fuel].label;

    if (items.length === 0) {
      $('best').innerHTML = `<span class="best-label">Cap gasolinera amb ${esc(fuelLabel)} en aquesta zona</span>`;
      $('best').dataset.id = '';
      $('list-count').textContent = 'Llista';
      $('list').innerHTML = '';
      return;
    }

    const cheapest = items.reduce((a, b) => (b.p < a.p || (b.p === a.p && b.d < a.d)) ? b : a);
    $('best').dataset.id = cheapest.s.id;
    $('best').innerHTML = `
      <span class="best-label">Més barata a la vista · ${esc(fuelLabel)}</span>
      <span class="best-row">
        <span class="best-name">${esc(cheapest.s.name)} <small>${esc(cheapest.s.town)}</small></span>
        <span class="best-price">${fmt(cheapest.p)}${cheapest.s.savedDates?.[state.fuel] ? "*" : ""}<small> €/L</small></span>
      </span>`;
    $('list-count').textContent = `Llista (${items.length})`;

    if (!state.listOpen) return;
    items.sort(state.sort === 'distance'
      ? (a, b) => a.d - b.d
      : (a, b) => a.p - b.p || a.d - b.d);
    const distLabel = ref.fromUser ? '' : ' del centre';
    $('list').innerHTML = items.slice(0, MAX_LIST).map(({ s, p, d }) => `
      <li><button class="item" data-id="${esc(s.id)}">
        <span class="item-main">
          <span class="item-name">${esc(s.name)}</span>
          <span class="item-sub">${esc(s.town)} · ${fmtKm(d)}${distLabel}</span>
        </span>
        <span class="item-price ${band(p)}">${fmt(p)}${s.savedDates?.[state.fuel] ? "*" : ""}</span>
      </button></li>`).join('') +
      (items.length > MAX_LIST ? `<li class="list-more">Apropa el mapa per veure'n més (${items.length - MAX_LIST} més)</li>` : '');
  }

  function setListOpen(open) {
    state.listOpen = open;
    $('list-wrap').hidden = !open;
    $('panel').classList.toggle('is-open', open);
    $('btn-list').setAttribute('aria-expanded', String(open));
    updatePanel();
    if (open) $('list').scrollTop = 0;
  }
  function renderSort() {
    document.querySelectorAll('.sort-btn').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.sort === state.sort)));
  }
  $('btn-list').addEventListener('click', () => setListOpen(!state.listOpen));
  document.querySelector('.sort').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sort]');
    if (!b) return;
    state.sort = b.dataset.sort;
    savePref('sort', state.sort);
    renderSort();
    updatePanel();
    $('list').scrollTop = 0;
  });
  function goToStation(id) {
    const s = state.stations.get(id);
    if (!s) return;
    setListOpen(false);
    map.setView([s.lat, s.lon], Math.max(map.getZoom(), 15));
    selectStation(id);
  }
  $('best').addEventListener('click', () => { if ($('best').dataset.id) goToStation($('best').dataset.id); });
  $('list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-id]');
    if (b) goToStation(b.dataset.id);
  });

  // ---------- Marcadors ----------
  function computeThresholds() {
    const prices = [];
    for (const s of state.stations.values()) {
      const p = s.prices[state.fuel];
      if (p != null) prices.push(p);
    }
    if (prices.length < 3) return null;
    prices.sort((a, b) => a - b);
    return [prices[Math.floor(prices.length / 3)], prices[Math.floor(prices.length * 2 / 3)]];
  }
  function band(p) {
    const t = state.thresholds;
    if (!t) return 'mid';
    return p <= t[0] ? 'cheap' : p <= t[1] ? 'mid' : 'pricey';
  }
  function pinIcon(s, p) {
    const sel = s.id === state.selectedId ? ' is-selected' : '';
    return L.divIcon({
      className: 'pin-wrap',
      html: `<div class="pin ${band(p)}${sel}">${fmt(p)}${s.savedDates?.[state.fuel] ? "*" : ""}</div>`,
      iconSize: [0, 0],
    });
  }
  function rebuildMarkers() {
    state.thresholds = computeThresholds();
    cluster.clearLayers();
    markers.clear();
    const list = [];
    for (const s of state.stations.values()) {
      const p = s.prices[state.fuel];
      if (p == null) continue; // aquesta gasolinera no ven el carburant triat
      const m = L.marker([s.lat, s.lon], { icon: pinIcon(s, p), price: p, keyboard: false });
      m.on('click', () => selectStation(s.id));
      markers.set(s.id, m);
      list.push(m);
    }
    cluster.addLayers(list);
    updatePanel();
  }
  function refreshMarkerIcon(id) {
    const m = markers.get(id), s = state.stations.get(id);
    if (m && s) m.setIcon(pinIcon(s, s.prices[state.fuel]));
  }

  // ---------- Càrrega de dades ----------
  async function loadProvince(id, force = false) {
    if (state.loading.has(id)) return;
    state.loading.add(id);
    state.errors.delete(id);
    updateStatus();
    function display(data) {
      for (const s of data.stations) state.stations.set(s.id, { ...s, updated: data.updated });
      state.provinces.set(id, { updated: data.updated, stale: data.stale, partial: data.stations.some(s => s.savedDates) });
      rebuildMarkers();
      if (state.selectedId) openSheet(state.selectedId);
    }
    try {
      display(await getProvince(id, { force, onCached: display }));
    } catch (err) {
      console.error('Error carregant província', id, err);
      state.errors.add(id);
    } finally {
      state.loading.delete(id);
      updateStatus();
    }
  }

  function loadForView() {
    if (map.getZoom() < MIN_ZOOM_DATA) {
      showHint('Apropa el mapa per veure les gasolineres');
      return;
    }
    hideHint();
    for (const id of window.provincesForBounds(map.getBounds())) {
      if (!state.provinces.has(id) && !state.loading.has(id)) loadProvince(id);
    }
  }
  let moveTimer = null;
  map.on('moveend', () => {
    clearTimeout(moveTimer);
    moveTimer = setTimeout(() => { loadForView(); updatePanel(); }, 250);
  });

  // ---------- Estat i avisos ----------
  function parseApiDate(s) {
    // L'API pot enviar l'hora amb una o dues xifres.
    const m = /(\d{2})\/(\d{2})\/(\d{4}) (\d{1,2}):(\d{2})/.exec(s || '');
    return m ? new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]) : null;
  }
  function updateStatus() {
    const el = $('status');
    el.classList.remove('is-error');
    $('btn-refresh').classList.toggle('is-spinning', state.loading.size > 0);
    if (state.loading.size > 0) { el.textContent = 'Carregant preus…'; return; }
    if (state.errors.size > 0 && state.provinces.size === 0) {
      el.textContent = 'Preus no disponibles';
      el.classList.add('is-error');
      return;
    }
    let oldest = null, stale = false;
    for (const p of state.provinces.values()) {
      const d = parseApiDate(p.updated);
      if (d && (!oldest || d < oldest)) oldest = d;
      stale = stale || p.stale;
    }
    if ([...state.provinces.values()].some(p => p.partial)) {
      el.textContent = 'Inclou preus antics*';
      el.classList.add('is-error');
      return;
    }
    if (state.errors.size) {
      el.textContent = stale ? 'Còpia parcial · ' + (oldest?.toLocaleDateString('ca-ES') || 'sense data') : 'Falten províncies';
      el.classList.add('is-error');
      return;
    }
    if (!oldest) { el.textContent = stale ? 'Preus desats' : ''; return; }
    const today = new Date().toDateString() === oldest.toDateString();
    const hhmm = oldest.toLocaleTimeString('ca-ES', { hour: '2-digit', minute: '2-digit' });
    const when = today ? hhmm : oldest.toLocaleDateString('ca-ES', { day: 'numeric', month: 'short' }) + ' ' + hhmm;
    el.textContent = (stale ? 'Preus desats · ' : 'Preus de les ') + when;
    if (stale) el.classList.add('is-error');
  }
  let hintTimer = null;
  function showHint(text, ms) {
    const h = $('hint');
    h.textContent = text;
    h.hidden = false;
    clearTimeout(hintTimer);
    if (ms) hintTimer = setTimeout(hideHint, ms);
  }
  function hideHint() { $('hint').hidden = true; }

  // ---------- Fitxa de detall ----------
  function distanceKm(a, b) {
    const R = 6371, toRad = (x) => x * Math.PI / 180;
    const dLat = toRad(b[0] - a[0]), dLon = toRad(b[1] - a[1]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function selectStation(id) {
    const prev = state.selectedId;
    state.selectedId = id;
    if (prev) refreshMarkerIcon(prev);
    refreshMarkerIcon(id);
    openSheet(id);
  }
  function openSheet(id) {
    const s = state.stations.get(id);
    if (!s) return;
    const meta = [];
    if (state.user) {
      const d = distanceKm(state.user, [s.lat, s.lon]);
      meta.push(`📍 a ${d < 1 ? Math.round(d * 1000) + ' m' : d.toFixed(1).replace('.', ',') + ' km'}`);
    }
    if (s.hours) meta.push(`🕒 ${esc(s.hours)}`);
    const prices = Object.entries(FUELS).map(([k, f]) => {
      const p = s.prices[k];
      const cls = ['price', k === state.fuel ? 'is-active' : '', p == null ? 'is-na' : ''].join(' ');
      return `<div class="${cls}"><span>${esc(f.label)}${p == null ? '' : '<br><small>' + (s.savedDates?.[k] ? '* Desat · ' : '') + esc(s.savedDates?.[k] || s.updated || '') + '</small>'}</span><b>${p == null ? 'No disponible' : fmt(p) + ' <small>€/L</small>'}</b></div>`;
    }).join('');
    const nav = `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lon}`;
    $('sheet-body').innerHTML = `
      <h2 class="st-name">${esc(s.name)}</h2>
      <p class="st-addr">${esc(s.address)} · ${esc(s.town)}</p>
      <p class="st-meta">${meta.map(m => `<span>${m}</span>`).join('')}</p>
      <div class="prices">${prices}</div>
      <a class="btn-primary" href="${nav}" target="_blank" rel="noopener">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M21.7 11.3l-9-9a1 1 0 0 0-1.4 0l-9 9a1 1 0 0 0 0 1.4l9 9a1 1 0 0 0 1.4 0l9-9a1 1 0 0 0 0-1.4zM14 14.5V12h-4v3H8v-4a1 1 0 0 1 1-1h5V7.5l3.5 3.5-3.5 3.5z"/></svg>
        Com arribar-hi
      </a>`;
    $('sheet').hidden = false;
    $('panel').hidden = true;
    document.body.classList.add('has-sheet');
  }
  function closeSheet() {
    const prev = state.selectedId;
    state.selectedId = null;
    if (prev) refreshMarkerIcon(prev);
    $('sheet').hidden = true;
    document.body.classList.remove('has-sheet');
    updatePanel();
  }
  $('sheet-close').addEventListener('click', closeSheet);
  map.on('click', () => {
    if (!$('sheet').hidden) closeSheet();
    else if (state.listOpen) setListOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('sheet').hidden) closeSheet(); else if (state.listOpen) setListOpen(false);
  });

  // ---------- Ubicació ----------
  function locate(centerMap) {
    if (!('geolocation' in navigator)) { showHint('Aquest navegador no permet la ubicació', 3000); return; }
    $('btn-locate').classList.add('is-spinning');
    navigator.geolocation.getCurrentPosition((pos) => {
      $('btn-locate').classList.remove('is-spinning');
      state.user = [pos.coords.latitude, pos.coords.longitude];
      if (!userMarker) {
        userMarker = L.marker(state.user, {
          icon: L.divIcon({ className: '', html: '<div class="user-dot"></div>', iconSize: [18, 18] }),
          interactive: false, zIndexOffset: 1000,
        }).addTo(map);
      } else {
        userMarker.setLatLng(state.user);
      }
      if (centerMap) map.setView(state.user, 14);
      updatePanel();
    }, () => {
      $('btn-locate').classList.remove('is-spinning');
      showHint('No s\'ha pogut obtenir la teva ubicació', 3500);
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  }
  $('btn-locate').addEventListener('click', () => locate(true));

  $('btn-refresh').addEventListener('click', () => {
    const ids = [...new Set([...state.provinces.keys(), ...state.errors])];
    if (ids.length === 0) { loadForView(); return; }
    ids.forEach(id => loadProvince(id, true));
  });

  // ---------- App instal·lable (PWA) ----------
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(err => console.warn('Service worker no registrat', err));
    });
  }
  let installPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();          // mostrem el nostre botó en lloc del bàner del navegador
    installPrompt = e;
    $('btn-install').hidden = false;
  });
  $('btn-install').addEventListener('click', async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;
    $('btn-install').hidden = true;
  });
  window.addEventListener('appinstalled', () => {
    $('btn-install').hidden = true;
    showHint('App instal·lada! La trobaràs a la pantalla d\'inici', 3500);
  });

  // ---------- Inici ----------
  renderFuels();
  renderSort();
  updateStatus();
  loadForView();
  // Només centrem el mapa si el permís de ubicació ja està concedit: així no
  // apareix cap diàleg sense que l'usuari l'hagi demanat (el botó segueix demanant-lo).
  (async () => {
    try {
      const p = await navigator.permissions.query({ name: 'geolocation' });
      if (p.state === 'granted') locate(true);
    } catch (e) { /* sense Permissions API: no demanem res a l'inici */ }
  })();
})();
