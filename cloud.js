/* Connects the app to the shop's own Supabase project: sign-in, data, photos, print, sharing.
   The key below is the public one. Database rules let only the listed members read or change anything. */
(() => {
  const URL_ = 'https://sxndlbwvpqadmcgwzvvy.supabase.co';
  const KEY = 'sb_publishable_7UgP4kLq0Yj-36xJLiVWWg_XkT_0KgV';
  const STORE = 'chamunda-session', POLL = 20000;
  const el = id => document.getElementById(id);
  let ses = null, rows = {}, subs = [], writes = 0, timer = null, refreshing = null, entered;
  const ready = new Promise(r => { entered = r; });

  const err = (code, message) => Object.assign(new Error(message || code), { code });
  const readStore = () => { try { return JSON.parse(localStorage.getItem(STORE)); } catch { return null; } };
  const keep = s => { ses = s; try { s ? localStorage.setItem(STORE, JSON.stringify(s)) : localStorage.removeItem(STORE); } catch {} };

  async function auth(grant, body) {
    const r = await fetch(`${URL_}/auth/v1/token?grant_type=${grant}`, { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw err(r.status === 400 || r.status === 401 || r.status === 403 ? 'auth' : r.status === 429 ? 'slow' : 'server');
    keep({ at: j.access_token, rt: j.refresh_token, exp: Date.now() + (j.expires_in - 60) * 1000 });
  }
  const renew = () => refreshing ??= (async () => {
    const other = readStore();                      // another tab may have renewed already
    if (other && other.rt !== ses?.rt && other.exp > Date.now()) { ses = other; return; }
    try { await auth('refresh_token', { refresh_token: ses.rt }); }
    catch (x) { if (x.code === 'auth') { keep(null); login('ફરી સાઇન ઇન કરો.'); } throw x; }
  })().finally(() => { refreshing = null; });

  async function api(path, opt = {}, again = true) {
    if (!ses) throw err('auth');
    if (ses.exp < Date.now()) await renew();
    const r = await fetch(URL_ + path, { ...opt, headers: { apikey: KEY, Authorization: 'Bearer ' + ses.at, ...opt.headers } });
    if (r.status === 401 && again) { await renew(); return api(path, opt, false); }
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      throw err(j.code === '23505' ? 'dup' : r.status === 401 || r.status === 403 ? 'invalid_argument' : r.status === 413 ? 'too_large' : 'unavailable', j.message);
    }
    return r;
  }
  const json = body => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  /* ---- data ---- */
  const snap = c => ({ docs: Object.entries(rows[c] || {}).map(([id, d]) => ({ id, exists: true, data: () => d })), metadata: { fromCache: false } });
  const tell = c => subs.forEach(s => s.c === c && s.f(snap(c)));
  async function pull() {
    const mark = writes, all = [];
    for (let from = 0; ; from += 1000) {
      const part = await (await api(`/rest/v1/shop_docs?select=collection,id,data&order=collection.asc,id.asc&limit=1000&offset=${from}`)).json();
      all.push(...part);
      if (part.length < 1000) break;
    }
    if (mark !== writes) return;                    // something was saved meanwhile: the next pull has it
    const next = {};
    for (const x of all) (next[x.collection] ??= {})[x.id] = x.data;
    const old = rows; rows = next;
    for (const c of new Set(subs.map(s => s.c))) if (!old.loaded || JSON.stringify(old[c] || {}) !== JSON.stringify(next[c] || {})) tell(c);
    Object.defineProperty(rows, 'loaded', { value: true });
  }
  const loop = () => { clearTimeout(timer); timer = setTimeout(async () => { if (!document.hidden && ses) await pull().catch(() => {}); loop(); }, rows.loaded ? POLL : 4000); };
  const wake = () => { if (!document.hidden && ses && subs.length) pull().catch(() => {}).finally(loop); };
  document.addEventListener('visibilitychange', wake); addEventListener('online', wake);

  const db = {
    collection: c => ({ onSnapshot(f) { subs.push({ c, f }); if (rows.loaded) f(snap(c)); else if (subs.length === 1) setTimeout(wake); return () => { subs = subs.filter(s => s.f !== f); }; } }),
    doc(path) {
      const [collection, id] = path.split('/');
      return {
        async set(data) {
          writes++;
          const o = json({ collection, id, data }); o.headers.Prefer = 'resolution=merge-duplicates,return=minimal';
          await api('/rest/v1/shop_docs?on_conflict=collection,id', o);
          writes++; (rows[collection] ??= {})[id] = data; tell(collection);
        },
        async delete() {
          writes++;
          await api(`/rest/v1/shop_docs?collection=eq.${encodeURIComponent(collection)}&id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
          writes++; if (rows[collection]) delete rows[collection][id]; tell(collection);
        }
      };
    }
  };
  const assets = {
    async upload(blob) { const id = crypto.randomUUID() + '.jpg'; await api('/storage/v1/object/samples/' + id, { method: 'POST', headers: { 'Content-Type': blob.type, 'Cache-Control': 'max-age=31536000' }, body: blob }); return { id }; },
    delete: id => api('/storage/v1/object/samples/' + encodeURIComponent(id), { method: 'DELETE' })
  };
  const downloads = { async save({ filename, data }) { const u = URL.createObjectURL(data), a = document.createElement('a'); a.href = u; a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); } };
  const desktop = { window: { print: async () => window.print() } };

  window.photoUrl = id => `${URL_}/storage/v1/object/public/samples/${encodeURIComponent(id)}`;
  window.signOut = async () => { try { await api('/auth/v1/logout?scope=local', { method: 'POST' }); } catch {} keep(null); location.reload(); };
  window.claude = { use: async n => { await ready; return { db, assets, downloads, desktop }[n] ?? null; } };

  /* ---- sign-in ---- */
  function login(msg) { el('login').hidden = false; el('lerr').textContent = msg || ''; }
  async function enter() {
    const ok = await (await api('/rest/v1/rpc/am_i_member', json({}))).json();
    if (ok !== true) { keep(null); login('આ એકાઉન્ટને આ દુકાનની પરવાનગી નથી.'); return; }
    el('login').hidden = true; entered(); wake();
  }
  const why = x => x.code === 'auth' ? 'ઇમેઇલ અથવા પાસવર્ડ ખોટો છે.' : x.code === 'slow' ? 'ઘણા પ્રયત્ન થયા. થોડી વાર પછી ફરી કરો.' : 'જોડાણ થયું નહીં. ઇન્ટરનેટ તપાસીને ફરી પ્રયત્ન કરો.';
  addEventListener('DOMContentLoaded', () => {
    el('lform').addEventListener('submit', async v => {
      v.preventDefault(); const b = el('lbtn'); if (b.disabled) return;
      b.disabled = true; el('lerr').textContent = '';
      try { await auth('password', { email: el('lemail').value.trim().toLowerCase(), password: el('lpass').value }); el('lpass').value = ''; await enter(); }
      catch (x) { login(why(x)); }
      b.disabled = false;
    });
    const show = on => { el('lpass').type = on ? 'text' : 'password'; el('leye').setAttribute('aria-pressed', on); el('leye').setAttribute('aria-label', on ? 'પાસવર્ડ છુપાવો' : 'પાસવર્ડ બતાવો'); };
    el('leye').addEventListener('click', () => { show(el('lpass').type === 'password'); el('lpass').focus(); });
    el('lform').addEventListener('submit', () => show(false));
    ses = readStore();
    if (ses) enter().catch(x => { if (ses) { login(why(x)); } }); else login();
  });
  /* ---- install card: opens with the link, "Not now" hides it until the link is opened again ---- */
  const nav = navigator, ios = /iphone|ipad|ipod/i.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  const isApp = matchMedia('(display-mode: standalone)').matches || nav.standalone === true;
  let offer = null, dom = false, later = false;
  try { later = sessionStorage.getItem('install-later') === '1'; } catch {}
  const card = () => { if (dom && !isApp && !later && (offer || ios)) el('inst').hidden = false; };
  addEventListener('beforeinstallprompt', v => { v.preventDefault(); offer = v; card(); });
  addEventListener('appinstalled', () => { offer = null; el('inst').hidden = true; });
  addEventListener('DOMContentLoaded', () => {
    dom = true;
    el('ilater').addEventListener('click', () => { later = true; try { sessionStorage.setItem('install-later', '1'); } catch {} el('inst').hidden = true; });
    el('igo').addEventListener('click', async () => {
      if (!offer) { el('ihint').textContent = 'નીચે Share નું બટન દબાવો, પછી "Add to Home Screen" પસંદ કરો અને Add દબાવો.'; el('igo').hidden = true; return; }
      const o = offer; offer = null; el('inst').hidden = true;
      try { await o.prompt(); } catch {}
    });
    card();
  });
  /* The host shows its own badge at the bottom of the screen: move the tab bar above it so every tab can be pressed. */
  addEventListener('DOMContentLoaded', () => {
    const look = () => document.documentElement.classList.toggle('badge', !!document.querySelector('iframe'));
    new MutationObserver(look).observe(document.documentElement, { childList: true, subtree: true }); look();
  });
  if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
})();
