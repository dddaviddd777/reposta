const assert = require('node:assert/strict');
const fs = require('node:fs');
let { getProvince, normalize } = require('../js/data.js');
const refresh = require('./backup.cjs');
const empty = { ResultadoConsulta: 'OK', ListaEESSPrecio: [] };
const row = { IDEESS:'1', IDProvincia:'17', Latitud:'41,9', 'Longitud (WGS84)':'3,0', 'Precio Gasolina 95 E5':'1,429' };
const valid = { ResultadoConsulta:'OK', Fecha:'18/12/2026 9:20:00', ListaEESSPrecio:[row] };
let saved;
const request = result => {
  const req = { result };
  queueMicrotask(() => req.onsuccess());
  return req;
};
global.indexedDB = { open: () => request({ transaction: () => { const tx = { objectStore: () => ({
  get: () => request(saved), put: value => { saved = value; queueMicrotask(() => tx.oncomplete()); }
}) }; return tx; } }) };
async function test() {
  assert.throws(() => normalize(empty,'17'));
  assert.throws(() => normalize({...valid,ListaEESSPrecio:[{...row,'Precio Gasolina 95 E5':''}]},'17'));
  saved = { schema:3, stations:[], fetchedAt:Date.now() };
  let replies = [empty,valid];
  global.fetch = async () => Response.json(replies.shift());
  assert.equal((await getProvince('17')).stations[0].prices.g95,1.429);
  global.fetch = async () => Response.json(empty);
  assert.equal((await getProvince('17',{force:true})).stale,true);
  assert.equal(saved.stations.length,1);
  const partial = { ...valid, Fecha:'18/12/2026 10:40:00', ListaEESSPrecio:[
    {...row,'Precio Gasolina 95 E5':'','Precio Gasoleo A':'1,30'}, {...row,IDEESS:'2'}] };
  global.fetch = async () => Response.json(partial);
  const updated = await getProvince('17',{force:true});
  assert.equal(updated.stations[0].savedDates.g95,valid.Fecha);
  assert.equal(updated.stations[0].prices.ga,1.3);
  assert.equal(updated.stations[0].prices.g95,1.429);
  global.fetch = async () => { throw Error('offline'); };
  delete require.cache[require.resolve('../js/data.js')];
  getProvince = require('../js/data.js').getProvince;
  let preview;
  const old = await getProvince('17',{force:true,onCached:data=>preview=data});
  assert.equal(preview.stations.length,2);
  assert.equal(old.stale,true);
  assert.equal(old.stations[0].prices.g95,1.429);
  saved = null;
  delete require.cache[require.resolve('../js/data.js')];
  getProvince = require('../js/data.js').getProvince;
  global.fetch = async () => Response.json(empty);
  await assert.rejects(getProvince('17'));
  global.fetch = async url => Response.json(url.includes('raw.githubusercontent') ? valid : empty);
  assert.equal((await getProvince('17')).stale,true);
  global.fetch = async () => Response.json(valid);
  assert.equal((await getProvince('17')).stale,false);
  global.fetch = async url => Response.json(url.includes('raw.githubusercontent') ? partial : valid);
  assert.equal((await getProvince('17',{force:true})).updated,partial.Fecha);
  global.fetch = async url => Response.json(url.includes('energia.serviciosmin') ?
    {...valid,Fecha:'18/12/2026 11:00:00'} : valid);
  assert.equal((await getProvince('17',{force:true})).updated,'18/12/2026 11:00:00');
  const dir = fs.mkdtempSync(require('node:os').tmpdir() + '/reposta-');
  try {
    global.fetch = async url => Response.json(url.endsWith('/FiltroProvincia/17') ? valid : empty);
    await refresh(dir);
    assert.equal(JSON.parse(fs.readFileSync(dir+'/17.json')).Fecha,valid.Fecha);
    global.fetch = async () => Response.json(empty);
    await refresh(dir);
    assert.deepEqual(JSON.parse(fs.readFileSync(dir+'/17.json')).ListaEESSPrecio,[row]);
    global.fetch = async () => Response.json({...partial,ListaEESSPrecio:[partial.ListaEESSPrecio[1]]});
    await refresh(dir);
    const restored = normalize(JSON.parse(fs.readFileSync(dir+'/17.json')), '17');
    assert.equal(restored.stations.length,2);
    assert.equal(restored.stations[1].savedDates.g95,valid.Fecha);
    global.fetch = async (url, opts) => {
      if (opts.method !== 'POST') return Response.json(empty);
      const product = JSON.parse(opts.body).idProducto;
      return Response.json({estaciones:[{estacion:{id:1,codPostal:'17100',
        coordenadaY_dec:'41,9',coordenadaX_dec:3,rotulo:'Prova'},precio:product === 4 ? '1,549' : null}]});
    };
    await refresh(dir);
    const geo = normalize(JSON.parse(fs.readFileSync(dir+'/17.json')), '17');
    assert.equal(geo.stations[0].prices.ga,1.549);
    assert.equal(geo.stations[0].prices.g95,1.429);
    assert.equal(geo.stations[0].savedDates.g95,valid.Fecha);
  } finally { fs.rmSync(dir,{recursive:true}); }
  console.log('OK');
}
test();

const { priceStatus, summarizePrices } = require('../js/data.js');
const now = new Date('2026-12-18T09:45:00Z');
const status = (data, missing=false, loading=false) =>
  priceStatus(new Map([['17', summarizePrices(data)]]), missing, loading, now);
const snapshot = normalize(valid, '17');
assert.equal(status(snapshot).warning, true);
assert.equal(status({...snapshot, stale:true}, true, true).text,
  'Preus de les 09:20');
const recent = {...snapshot, updated:'18/12/2026 10:40:00'};
assert.equal(status(recent).warning, false);
assert.equal(status({...recent, stale:true}).text, 'Preus de les 10:40');
assert.equal(status({...recent, stations:[{savedDates:{g95:valid.Fecha}}]}).text,
  'Preus de les 10:40');

const mixed = status({...recent, stations:[{savedDates:{g95:valid.Fecha}}]});
assert.equal(mixed.warning,false);
assert.equal(mixed.retained,true);
