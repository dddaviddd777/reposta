// Capa de dades: descàrrega de l'API del Ministeri, normalització i cache a IndexedDB.
(function () {
  // L'API oficial cau sovint. El mateix servei, amb el mateix esquema, viu en un
  // segon host (domini antic del ministeri): es proven en ordre.
  const API_HOSTS = [
    'https://sedeaplicaciones.minetur.gob.es/ServiciosRESTCarburantes',
    'https://energia.serviciosmin.gob.es/ServiciosRestCarburantes',
  ];
  const API_PATH = '/PreciosCarburantes/EstacionesTerrestres/FiltroProvincia/';
  const API_TIMEOUT_MS = 9000;
  const BACKUP = 'https://raw.githubusercontent.com/dddaviddd777/reposta/prices/';
  const MAX_AGE_MS = 30 * 60 * 1000; // les dades oficials s'actualitzen cada ~30 min
  const DB_NAME = 'preu-gasolina';
  const STORE = 'provinces';
  // Puja aquest número si canvia el format o el processament de les dades guardades.
  // v3: corregit el descart de longituds negatives (tot l'oest d'Espanya quedava buit)
  //     i filtre de coordenades invàlides.
  const SCHEMA = 3;

  const FUELS = {
    g95: { label: 'Gasolina 95', short: 'G95', field: 'Precio Gasolina 95 E5' },
    g98: { label: 'Gasolina 98', short: 'G98', field: 'Precio Gasolina 98 E5' },
    ga:  { label: 'Gasoil A', short: 'Gasoil', field: 'Precio Gasoleo A' },
    gp:  { label: 'Gasoil Premium', short: 'Gasoil+', field: 'Precio Gasoleo Premium' },
  };

  // "1,729" -> 1.729 ; "-5,98" -> -5.98 ; "" -> null
  function num(s) {
    if (s == null || s === '') return null;
    const n = parseFloat(String(s).replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  }
  // Preus: només valors positius (0 o buit = no disponible)
  function price(s) {
    const n = num(s);
    return n != null && n > 0 ? n : null;
  }

  function titleCase(s) {
    return (s || '').trim().toLowerCase().replace(/(^|[\s\-\/'(.])(\p{L})/gu, (m, sep, ch) => sep + ch.toUpperCase());
  }

  function parseStation(r) {
    const prices = {};
    for (const [key, f] of Object.entries(FUELS)) prices[key] = price(r[f.field]);
    return {
      id: r.IDEESS,
      name: titleCase(r['Rótulo']) || 'Gasolinera',
      address: titleCase(r['Dirección']),
      town: r.Municipio || '',
      cp: r['C.P.'] || '',
      hours: r.Horario || '',
      lat: num(r.Latitud),
      lon: num(r['Longitud (WGS84)']),
      prices,
    };
  }

  // Coordenades dins d'Espanya (península, Balears, Canàries, Ceuta i Melilla).
  // Descarta les que vénen buides o a 0, que l'API fa servir quan no en té.
  function hasValidCoords(s) {
    return s.lat != null && s.lon != null && s.lat !== 0 && s.lon !== 0 &&
      s.lat > 27 && s.lat < 44.5 && s.lon > -18.5 && s.lon < 4.6;
  }

  // --- IndexedDB mínim ---
  let dbPromise = null;
  function db() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve) => {
        try {
          const req = indexedDB.open(DB_NAME, 1);
          req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null); // sense cache, l'app continua funcionant
        } catch (e) { resolve(null); }
      });
    }
    return dbPromise;
  }
  async function cacheGet(id) {
    const d = await db();
    if (!d) return null;
    return new Promise((resolve) => {
      try {
        const req = d.transaction(STORE).objectStore(STORE).get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch (e) { resolve(null); }
    });
  }
  const memory = new Map();
  async function cachePut(value) {
    memory.set(value.id, value);
    const d = await db();
    if (!d) return;
    await new Promise(resolve => {
      try {
        const tx = d.transaction(STORE, 'readwrite');
        tx.oncomplete = tx.onabort = resolve;
        tx.objectStore(STORE).put(value);
      } catch { resolve(); }
    });
  }

  // Una resposta parcial només substitueix els preus que realment aporta.
  function mergePrices(data, previous) {
    if (!usable(previous)) return data;
    const stations = new Map(data.stations.map(s => [String(s.id), s]));
    for (const old of previous.stations) {
      const key = String(old.id);
      const station = stations.get(key) || { ...old, prices: {}, savedDates: {} };
      for (const fuel of Object.keys(FUELS)) {
        if (!(old.prices[fuel] > 0)) continue;
        const date = old.savedDates?.[fuel] || previous.updated;
        const current = station.savedDates?.[fuel] || data.updated;
        if (station.prices[fuel] != null && timestamp({updated: current}) >= timestamp({updated: date})) continue;
        station.prices[fuel] = old.prices[fuel];
        (station.savedDates ||= {})[fuel] = date;
      }
      stations.set(key, station);
    }
    data.stations = [...stations.values()];
    return data;
  }

  function usable(data) {
    return data?.schema === SCHEMA && Array.isArray(data.stations) &&
      data.stations.some(s => s?.id && hasValidCoords(s) &&
        Object.keys(FUELS).some(k => Number.isFinite(s.prices?.[k]) && s.prices[k] > 0));
  }

  function normalize(json, id) {
    if (!Array.isArray(json.ListaEESSPrecio) || (json.ResultadoConsulta && json.ResultadoConsulta !== 'OK'))
      throw new Error('Resposta incorrecta');
    const stations = json.ListaEESSPrecio.filter(r => r?.IDEESS &&
      (!r.IDProvincia || String(r.IDProvincia).padStart(2, '0') === id))
      .map(parseStation).filter(hasValidCoords);
    const data = { id, schema: SCHEMA, fetchedAt: Date.now(), updated: json.Fecha || '', stations };
    if (!usable(data)) throw new Error('Sense preus vàlids');
    if (!Number.isFinite(timestamp({ updated: data.updated }))) throw Error('Data invàlida');
    return mergePrices(data, json.retained);
  }

  async function download(url) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), API_TIMEOUT_MS);
    try {
      const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store', headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } finally { clearTimeout(timer); }
  }

  async function fetchProvince(id) {
    const results = await Promise.allSettled(API_HOSTS.map(async host =>
      normalize(await download(host + API_PATH + id), id)));
    const valid = results.filter(r => r.status === 'fulfilled').map(r => r.value);
    if (!valid.length) throw new Error('Preus del Ministeri no disponibles');
    return valid.sort((a,b) => timestamp(b) - timestamp(a))[0];
  }

  function timestamp(data) {
    const m = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(data.updated);
    return m ? Date.UTC(+m[3], +m[2]-1, +m[1], +m[4], +m[5], +(m[6] || 0)) : data.fetchedAt;
  }

  // L'hora de la font és peninsular, independentment del fus del dispositiu.
  function summarizePrices(data) {
    let oldest = data.updated;
    let partial = false;
    for (const station of data.stations) {
      for (const date of Object.values(station.savedDates || {})) {
        partial = true;
        if (timestamp({updated: date}) < timestamp({updated: oldest})) oldest = date;
      }
    }
    return { updated: data.updated, oldest, stale: data.stale, partial };
  }

  function priceStatus(provinces, missing, loading, now = new Date()) {
    if (!provinces.size) return {
      text: loading ? 'Carregant preus…' : missing ? 'Preus no disponibles' : '',
      warning: missing && !loading
    };
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Madrid', dateStyle: 'short', timeStyle: 'short'
    }).format(now).replace(',', '');
    const cutoff = timestamp({updated: parts}) - 60 * 60 * 1000;
    let min = Infinity, max = -Infinity, warning = false;
    for (const p of provinces.values()) {
      const first = timestamp({updated: p.oldest});
      const last = timestamp(p);
      if (Number.isFinite(first)) min = Math.min(min, first);
      if (Number.isFinite(last)) max = Math.max(max, last);
      if (!Number.isFinite(last) || last < cutoff) warning = true;
    }
    const format = time => {
      const iso = new Date(time).toISOString();
      return iso.slice(8,10) + '/' + iso.slice(5,7) + '/' + iso.slice(0,4) + ' ' + iso.slice(11,16);
    };
    const today = parts.split(' ')[0];
    const latest = Number.isFinite(max) ? format(max) : '';
    const date = latest.slice(0,10);
    const time = latest.slice(11);
    const short = !latest ? '—' : date === today ? time : date.slice(0,5) + ' · ' + time;
    return { text: 'Preus de les ' + short, warning: warning || missing, retained: min < max };
  }

  const inFlight = new Map();

  // Retorna { id, fetchedAt, updated, stations, stale }.
  // Usa la cache si té menys de 30 minuts; si l'API falla, retorna la cache antiga marcada com a "stale".
  function getProvince(id, { force = false, onCached } = {}) {
    const key = id;
    if (inFlight.has(key)) return inFlight.get(key);
    const p = (async () => {
      let cached = memory.get(id) || await cacheGet(id);
      if (!usable(cached)) cached = null; // dades guardades amb una versió antiga: es descarten
      if (!force && cached && !cached.stale && Date.now() - cached.fetchedAt < MAX_AGE_MS) return { ...cached, stale: false };
      if (cached && onCached) onCached({ ...cached, stale: true });
      // Sense dades locals, mostra la còpia tan aviat com arribi.
      // Una resposta tardana de GitHub mai no escriu sobre dades noves.
      const readBackup = () => download(BACKUP + id + '.json?t=' + Math.floor(Date.now() / 300000))
        .then(json => ({ ...normalize(json, id), stale: true }))
        .catch(e => { console.warn('Còpia no disponible', id, e.message); return null; });
      const live = fetchProvince(id).then(fresh => ({ fresh }), error => ({ error }));
      const pending = readBackup();
      {
        const first = await Promise.race([live, pending.then(backup => ({ backup }))]);
        if (first.backup && (!cached || timestamp(first.backup) > timestamp(cached))) {
          mergePrices(first.backup, cached);
          cached = first.backup;
          await cachePut(cached);
          if (onCached) onCached(cached);
        }
      }
      const { fresh, error } = await live;
      const backup = await pending;
      if (backup && (!fresh || timestamp(backup) > timestamp(fresh)) &&
          (!cached || timestamp(backup) > timestamp(cached))) {
        if (fresh) mergePrices(backup, fresh);
        await cachePut(mergePrices(backup, cached));
        return backup;
      }
      if (fresh) {
        if (cached && timestamp(cached) > timestamp(fresh)) return { ...cached, stale: true };
        await cachePut(mergePrices(fresh, cached));
        return { ...fresh, stale: false };
      }
      if (cached) return { ...cached, stale: true };
      throw error;
    })();
    inFlight.set(key, p);
    const clear = () => inFlight.delete(key);
    p.then(clear, clear);
    return p;
  }

  if (typeof window === 'undefined') {
    module.exports = { API_HOSTS, API_PATH, normalize, timestamp, getProvince, mergePrices, summarizePrices, priceStatus };
    return;
  }
  window.FuelData = { FUELS, getProvince, summarizePrices, priceStatus };
})();
