const fs = require('node:fs');
const { API_HOSTS, normalize, timestamp, mergePrices } = require('../js/data.js');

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

async function refresh(dir) {
  const saved = new Set();
  for (const host of API_HOSTS) {
    try {
      const res = await fetch(host + '/PreciosCarburantes/EstacionesTerrestres/', {
        headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(60000)
      });
      if (!res.ok) throw Error('HTTP ' + res.status);
      const json = await res.json();
      if (!json.Fecha || !json.ListaEESSPrecio?.length || json.ResultadoConsulta !== 'OK')
        throw Error('No hi ha dades vàlides');
      for (let n = 1; n <= 52; n++) {
        const id = String(n).padStart(2, '0');
        if (saved.has(id)) continue;
        const rows = json.ListaEESSPrecio.filter(r => Number(r?.IDProvincia) === n);
        const snapshot = { Fecha: json.Fecha, ListaEESSPrecio: rows };
        let data;
        try { data = normalize(snapshot, id); } catch { continue; }
        if (!Number.isFinite(timestamp({ updated: data.updated }))) continue;
        const path = dir + '/' + id + '.json';
        if (fs.existsSync(path)) {
          const old = JSON.parse(fs.readFileSync(path, 'utf8'));
          if (timestamp(data) < timestamp({ updated: old.Fecha })) continue;
          mergePrices(data, normalize(old, id));
          const stations = data.stations.filter(s => s.savedDates);
          if (stations.length) snapshot.retained = { schema: data.schema, updated: data.updated, stations };
        }
        fs.writeFileSync(path, JSON.stringify(snapshot));
        saved.add(id);
      }
      if (saved.size === 52) break;
    } catch (e) { console.warn(host, e.message); }
  }
  console.log('Províncies amb preus vàlids:', saved.size);
  const ids = Array.from({ length: 52 }, (_, i) => String(i + 1).padStart(2, '0'));
  const missing = () => ids.filter(id => !fs.existsSync(dir + '/' + id + '.json'));
  if (missing().length && require.main === module) {
    try { await seedMissing(dir, missing()); } catch (e) { console.warn('::warning::' + e.message); }
    if (missing().length === 52) throw Error('Sense cap còpia de preus');
    if (missing().length) console.warn('::warning::Falten províncies: ' + missing().join(', '));
  }
  if (!saved.size) console.warn('::warning::Ministeri sense dades noves. S’utilitzen preus desats.');
}
module.exports = refresh;
if (require.main === module) refresh(process.argv[2]);
