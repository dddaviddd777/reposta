const fs = require('node:fs');
const { API_HOSTS, API_PATH, normalize, timestamp, mergePrices } = require('../js/data.js');

// Només per a la primera còpia. Dades obertes MITECO via PabloTheBlink,
// versió fixada per no importar canvis de tercers en les actualitzacions.
const seedUrl = 'https://raw.githubusercontent.com/PabloTheBlink/datos-abiertos-espana/32b677ab745021c83a480b1867393bc784581b98/gasolineras/gasolineras.json';
async function seedMissing(dir, missing) {
  const res = await fetch(seedUrl, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw Error('Còpia inicial HTTP ' + res.status);
  const groups = new Map(missing.map(id => [id, []]));
  for (const r of await res.json()) {
    const cp = String(r.postal_code).padStart(5, '0');
    const id = cp.slice(0, 2);
    if (!groups.has(id) || !/^\d{5}$/.test(cp) || !/^\d+$/.test(r.station_id) ||
        r.source_updated_at !== '17/12/2026 6:17:40') continue;
    groups.get(id).push({
      IDEESS: String(r.station_id), IDProvincia: id, 'C.P.': cp,
      'Rótulo': r.brand_title, 'Dirección': r.address, Municipio: r.municipio_name,
      Horario: r.horario, Latitud: r.latitude, 'Longitud (WGS84)': r.longitude,
      'Precio Gasolina 95 E5': r.price_gasoline_95_e5,
      'Precio Gasolina 98 E5': r.price_gasoline_98_e5,
      'Precio Gasoleo A': r.price_diesel_a
    });
  }
  for (const [id, rows] of groups) {
    const snapshot = { Fecha: '17/12/2026 06:17:40', ListaEESSPrecio: rows, source: seedUrl };
    try { normalize(snapshot, id); } catch { console.warn('Sense còpia inicial', id); continue; }
    fs.writeFileSync(dir + '/' + id + '.json', JSON.stringify(snapshot), { flag: 'wx' });
    console.log('Còpia inicial', id, rows.length);
  }
}

// Consulta independent del servei REST. Fecha és l'hora de la consulta
// al Geoportal, no l'hora en què cada benzinera ha canviat el preu.
async function geoportal(dir, ids) {
  const url = 'https://geoportalgasolineras.es/geoportal/rest/busquedaEstaciones';
  const fields = new Map([[1,'Precio Gasolina 95 E5'],[3,'Precio Gasolina 98 E5'],
    [4,'Precio Gasoleo A'],[5,'Precio Gasoleo Premium']]);
  const known = new Map(), rows = new Map();
  for (const id of ids) {
    const path = dir + '/' + id + '.json';
    if (fs.existsSync(path))
      for (const row of JSON.parse(fs.readFileSync(path,'utf8')).ListaEESSPrecio)
        known.set(String(row.IDEESS), id);
  }
  for (const [idProducto, field] of fields) {
    try {
      const res = await fetch(url, {
        method:'POST', signal:AbortSignal.timeout(25000),
        headers:{Accept:'application/json','Content-Type':'application/json'},
        body: JSON.stringify({tipoEstacion:'EESS',idProducto,idProvincia:null,idMunicipio:null,
          rotulo:'',eessEconomicas:false,conPlanesDescuento:false,horarioInicial:null,
          horarioFinal:null,calle:'',numero:'',codPostal:'',tipoVenta:null,tipoServicio:null,
          idOperador:null,nombrePlan:'',idTipoDestinatario:null})
      });
      if (!res.ok) throw Error('HTTP ' + res.status);
      const { estaciones } = await res.json();
      if (!estaciones?.length) throw Error('Resposta buida');
      let count = 0;
      for (const {estacion:e, precio} of estaciones) {
        const value = Number(String(precio).replace(',', '.'));
        if (!e?.id || !(value > 0 && value < 10)) continue;
        const key = String(e.id);
        const cp = String(e.codPostal || '').trim().padStart(5,'0');
        const id = known.get(key) || cp.slice(0,2);
        if (!ids.includes(id)) continue;
        if (!rows.has(key)) rows.set(key, {
          IDEESS:key, IDProvincia:id, 'C.P.':cp, 'Rótulo':String(e.rotulo || ''),
          'Dirección':String(e.direccion || ''), Municipio:String(e.localidad || e.municipio || ''),
          Horario:String(e.horario || ''), Latitud:e.coordenadaY_dec, 'Longitud (WGS84)':e.coordenadaX_dec
        });
        rows.get(key)[field] = value;
        count++;
      }
      console.log('Geoportal', field, count);
    } catch (e) { console.warn('Geoportal', field, e.cause?.code || e.message); }
  }
  const Fecha = new Intl.DateTimeFormat('en-GB', {timeZone:'Europe/Madrid',
    dateStyle:'short',timeStyle:'medium'}).format(new Date()).replace(',', '');
  return {Fecha, source:url, ListaEESSPrecio:[...rows.values()]};
}

async function refresh(dir) {
  const saved = new Set();
  function save(id, json, rows) {
    const snapshot = { Fecha: json.Fecha, ListaEESSPrecio: rows, source: json.source };
    let data;
    try { data = normalize(snapshot, id); } catch { return false; }
    if (!Number.isFinite(timestamp({ updated: data.updated }))) return false;
    const path = dir + '/' + id + '.json';
    if (fs.existsSync(path)) {
      const old = JSON.parse(fs.readFileSync(path, 'utf8'));
      if (timestamp(data) < timestamp({ updated: old.Fecha })) return false;
      mergePrices(data, normalize(old, id));
      const stations = data.stations.filter(s => s.savedDates);
      if (stations.length) snapshot.retained = { schema: data.schema, updated: data.updated, stations };
    }
    fs.writeFileSync(path, JSON.stringify(snapshot));
    saved.add(id);
    return true;
  }
  const ids = Array.from({ length: 52 }, (_, i) => String(i + 1).padStart(2, '0'));
  const geo = await geoportal(dir, ids);
  for (const id of ids) {
    const rows = geo.ListaEESSPrecio.filter(row => row.IDProvincia === id);
    if (rows.length) save(id, geo, rows);
  }
  console.log('Províncies amb dades del Geoportal:', saved.size);
  for (const host of API_HOSTS) {
    if (saved.size === ids.length) break;
    try {
      const res = await fetch(host + '/PreciosCarburantes/EstacionesTerrestres/', {
        headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(30000)
      });
      if (!res.ok) throw Error('HTTP ' + res.status);
      const json = await res.json();
      if (!json.Fecha || !json.ListaEESSPrecio?.length || json.ResultadoConsulta !== 'OK')
        throw Error('No hi ha dades vàlides');
      for (let n = 1; n <= 52; n++) {
        const id = String(n).padStart(2, '0');
        if (saved.has(id)) continue;
        const rows = json.ListaEESSPrecio.filter(r => Number(r?.IDProvincia) === n);
        save(id, json, rows);
      }
      if (saved.size === 52) break;
    } catch (e) { console.warn(host, e.cause?.code || e.message); }
  }
  // Si el fitxer estatal falla o és incomplet, consulta les províncies pendents.
  const queue = ids.filter(id => !saved.has(id));
  const deadline = Date.now() + 75000;
  async function worker() {
    while (queue.length && Date.now() < deadline) {
      const id = queue.shift();
      for (const host of API_HOSTS) {
        try {
          const res = await fetch(host + API_PATH + id, {
            headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000)
          });
          if (!res.ok) continue;
          const json = await res.json();
          if (json.ResultadoConsulta === 'OK' && Array.isArray(json.ListaEESSPrecio) &&
              save(id, json, json.ListaEESSPrecio.filter(r => Number(r?.IDProvincia) === Number(id)))) break;
        } catch (e) { console.warn(id, host, e.cause?.code || e.message); }
      }
    }
  }
  await Promise.all(Array.from({ length: 5 }, worker));
  console.log('Províncies amb preus vàlids:', saved.size);
  if (saved.size && saved.size < ids.length) console.log('Sense actualització oficial: ' +
    ids.filter(id => !saved.has(id)).join(', '));
  const missing = () => ids.filter(id => !fs.existsSync(dir + '/' + id + '.json'));
  if (missing().length && require.main === module) {
    try { await seedMissing(dir, missing()); } catch (e) { console.warn('::warning::' + e.message); }
    if (missing().length === 52) throw Error('Sense cap còpia de preus');
    if (missing().length) console.warn('::warning::Falten províncies: ' + missing().join(', '));
  }
  if (!saved.size && require.main === module) {
    // Sense dades noves, conservar una còpia vàlida és un resultat normal.
    for (const id of ids) {
      const path = dir + '/' + id + '.json';
      if (fs.existsSync(path)) normalize(JSON.parse(fs.readFileSync(path, 'utf8')), id);
    }
    console.log('Sense preus nous. Es conserven els preus desats.');
  }
}
module.exports = refresh;
if (require.main === module) refresh(process.argv[2]);
