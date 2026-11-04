// Capa de dades: descàrrega de l'API del Ministeri, normalització i cache a IndexedDB.
(function () {
  const API = 'https://sedeaplicaciones.minetur.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres/FiltroProvincia/';
  const MAX_AGE_MS = 30 * 60 * 1000; // les dades oficials s'actualitzen cada ~30 min
  const DB_NAME = 'preu-gasolina';
  const STORE = 'provinces';

  const FUELS = {
    g95: { label: 'Gasolina 95', short: 'G95', field: 'Precio Gasolina 95 E5' },
    g98: { label: 'Gasolina 98', short: 'G98', field: 'Precio Gasolina 98 E5' },
    ga:  { label: 'Gasoil A', short: 'Gasoil', field: 'Precio Gasoleo A' },
    gp:  { label: 'Gasoil Premium', short: 'Gasoil+', field: 'Precio Gasoleo Premium' },
  };

  // "1,729" -> 1.729 ; "" -> null
  function num(s) {
    if (!s) return null;
    const n = parseFloat(String(s).replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  function titleCase(s) {
    return (s || '').trim().toLowerCase().replace(/(^|[\s\-\/'(.])(\p{L})/gu, (m, sep, ch) => sep + ch.toUpperCase());
  }

  function parseStation(r) {
    const prices = {};
    for (const [key, f] of Object.entries(FUELS)) prices[key] = num(r[f.field]);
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
  async function cachePut(value) {
    const d = await db();
    if (!d) return;
    try { d.transaction(STORE, 'readwrite').objectStore(STORE).put(value); } catch (e) { /* ignora */ }
  }

  async function fetchProvince(id) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 45000);
    try {
      const res = await fetch(API + id, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const json = await res.json();
      const stations = (json.ListaEESSPrecio || []).map(parseStation).filter(s => s.lat && s.lon);
      return { id, fetchedAt: Date.now(), updated: json.Fecha || '', stations };
    } finally {
      clearTimeout(timer);
    }
  }

  const inFlight = new Map();

  // Retorna { id, fetchedAt, updated, stations, stale }.
  // Usa la cache si té menys de 30 minuts; si l'API falla, retorna la cache antiga marcada com a "stale".
  function getProvince(id, { force = false } = {}) {
    const key = id + (force ? ':f' : '');
    if (inFlight.has(key)) return inFlight.get(key);
    const p = (async () => {
      const cached = await cacheGet(id);
      if (!force && cached && Date.now() - cached.fetchedAt < MAX_AGE_MS) return { ...cached, stale: false };
      try {
        const fresh = await fetchProvince(id);
        cachePut(fresh);
        return { ...fresh, stale: false };
      } catch (err) {
        if (cached) return { ...cached, stale: true };
        throw err;
      }
    })();
    inFlight.set(key, p);
    p.finally(() => inFlight.delete(key));
    return p;
  }

  window.FuelData = { FUELS, getProvince };
})();
