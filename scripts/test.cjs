const assert = require('node:assert/strict');
const fs = require('node:fs');
const { getProvince, normalize } = require('../js/data.js');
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
global.indexedDB = { open: () => request({ transaction: () => ({ objectStore: () => ({
  get: () => request(saved), put: value => { saved = value; }
}) }) }) };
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
  saved = null;
  await assert.rejects(getProvince('17'));
  global.fetch = async url => Response.json(url.includes('raw.githubusercontent') ? valid : empty);
  assert.equal((await getProvince('17')).stale,true);
  global.fetch = async () => Response.json(valid);
  assert.equal((await getProvince('17')).stale,false);
  const dir = fs.mkdtempSync(require('node:os').tmpdir() + '/reposta-');
  try {
    await refresh(dir);
    global.fetch = async () => Response.json(empty);
    await refresh(dir);
    assert.deepEqual(JSON.parse(fs.readFileSync(dir+'/17.json')).ListaEESSPrecio,[row]);
  } finally { fs.rmSync(dir,{recursive:true}); }
  console.log('OK');
}
test();
