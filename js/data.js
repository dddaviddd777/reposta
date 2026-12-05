// Capa de dades: descàrrega de l'API del Ministeri, normalització i cache a IndexedDB.
(function () {
  // L'API oficial cau sovint. El mateix servei, amb el mateix esquema, viu en un
  // segon host (domini antic del ministeri): es proven en ordre.
  const API_HOSTS = [
    'https://sedeaplicaciones.minetur.gob.es/ServiciosRESTCarburantes',
    'https://energia.serviciosmin.gob.es/ServiciosRestCarburantes',
  ];
  const API_PATH = '/PreciosCarburantes/EstacionesTerrestres/FiltroProvincia/';
  const API_TIMEOUT_MS = 15000;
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
  async function cachePut(value) {
    const d = await db();
    if (!d) return;
    try { d.transaction(STORE, 'readwrite').objectStore(STORE).put(value); } catch (e) { /* ignora */ }
  }

  async function fetchFrom(host, id) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), API_TIMEOUT_MS);
    try {
      const res = await fetch(host + API_PATH + id, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(host + ' → HTTP ' + res.status);
      const json = await res.json();
      const stations = (json.ListaEESSPrecio || []).map(parseStation).filter(hasValidCoords);
      return { id, schema: SCHEMA, fetchedAt: Date.now(), updated: json.Fecha || '', stations };
    } finally {
      clearTimeout(timer);
    }
  }

  // Prova els hosts en ordre: el primer que respongui guanya.
  async function fetchProvince(id) {
    const errors = [];
    for (const host of API_HOSTS) {
      try { return await fetchFrom(host, id); }
      catch (e) { errors.push(e.message || String(e)); }
    }
    throw new Error('cap host respon (' + errors.join('; ') + ')');
  }

  const inFlight = new Map();

  // Retorna { id, fetchedAt, updated, stations, stale }.
  // Usa la cache si té menys de 30 minuts; si l'API falla, retorna la cache antiga marcada com a "stale".
  function getProvince(id, { force = false } = {}) {
    const key = id + (force ? ':f' : '');
    if (inFlight.has(key)) return inFlight.get(key);
    const p = (async () => {
      let cached = await cacheGet(id);
      if (cached && cached.schema !== SCHEMA) cached = null; // dades guardades amb una versió antiga: es descarten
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
