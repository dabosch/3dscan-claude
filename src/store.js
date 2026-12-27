// Keeps captured photos in this browser (IndexedDB), so a reload or a closed tab doesn't lose them. Works silently without it.
const open = () => new Promise((ok, no) => { const r = indexedDB.open('photo-scanner', 1); r.onupgradeneeded = () => r.result.createObjectStore('shots', { autoIncrement: true }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function run(mode, f) { try { const db = await open(); return await new Promise((ok, no) => { const t = db.transaction('shots', mode), q = f(t.objectStore('shots')); t.oncomplete = () => { ok(q.result); db.close(); }; t.onerror = t.onabort = () => no(t.error); }); } catch { return undefined; } }
export const keep = (file, info) => run('readwrite', s => s.add({ file, name: file.name, info }));
export const drop = key => run('readwrite', s => s.delete(key));
export const wipe = () => run('readwrite', s => s.clear());
export const all = async () => (await run('readonly', s => s.getAll())) || [];
