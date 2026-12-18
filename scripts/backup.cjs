const fs = require('node:fs');
const { API_HOSTS, normalize, timestamp, mergePrices } = require('../js/data.js');

async function refresh(dir) {
  const saved = new Set();
  for (const host of API_HOSTS) {
    try {
      const res = await fetch(host + '/PreciosCarburantes/EstacionesTerrestres', {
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
  if (!saved.size) console.warn('::warning::Ministeri sense dades. Es conserva la còpia anterior.');
}
module.exports = refresh;
if (require.main === module) refresh(process.argv[2]);
