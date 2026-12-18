// Générique — suivi de séries et de films (TMDB + Supabase)
import { CONFIG } from './config.js';
import { aired, airedTotal, parseCSV, pickCol, toISO, paceEnd, importKind, starsFrom, traktItems, sharedTarget, matchFilters, ratingColor } from './lib.js';

/* ================================================================ outils */
const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const SE = (s, e) => `S${pad(s)} · É${pad(e)}`;
const localDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = s => new Date(s + 'T12:00:00');
const fmt = (iso, o = { day: 'numeric', month: 'short' }) => iso ? (iso.length === 10 ? parseDay(iso) : new Date(iso)).toLocaleDateString('fr-FR', o) : '';
const daysFrom = s => Math.round((parseDay(s) - parseDay(localDay())) / 864e5);
const hue = t => { let h = 0; for (const c of String(t)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const dur = m => { m = Math.round(m); const h = Math.floor(m / 60), r = m % 60; return h ? `${h} h${r ? ' ' + pad(r) : ''}` : `${r} min`; };
const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
const IMG = 'https://image.tmdb.org/t/p/';
const ic = {
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 4l14 8-14 8z"/></svg>',
  cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="10" rx="1.5"/><rect x="14" y="3" width="7" height="10" rx="1.5"/><path d="M3 17h18M3 21h12"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
  user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4.5-6 8-6s7 2 8 6"/></svg>',
  heart: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.8-8 11-8 11z"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M12 5v14M5 12h14"/></svg>',
  x: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  back: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M15 5l-7 7 7 7"/></svg>',
  film: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>',
};

/* ================================================================ état */
const S = {
  mode: 'local', user: null,
  shows: new Map(),       // 'tv:123' -> fiche
  eps: new Map(),         // tmdb_id -> Map('s:e' -> date ISO)
  epMeta: new Map(),      // 'id:s:e' -> {r, n} (note et commentaire d'épisode)
  shared: [],             // listes partagées
  settings: { tmdb_key: '', sync_token: '', providers: [] },
  ui: { seg: 'tv', filt: 'all', sort: 'recent', q: '', dq: '', open: null, back: [], openSeasons: new Set(), hist: 60, year: new Date().getFullYear(), epEdit: null, f: {}, grid: null, redate: null, inv: null, tvpick: null },
  seasonCache: new Map(), // 'id:n' -> épisodes TMDB
  extras: new Map(),      // 'tv:123' -> {cast, trailer, prov}
  avail: new Set(),       // 'tv:123' : titres trouvés dans le catalogue du lecteur IPTV
  devices: [],            // appareils du lecteur IPTV (gen-v5.sql)
  duo: new Map(), friends: new Map(), reports: null,
  v5: false, tmdbShared: false,
};
const noSpoil = () => localStorage.getItem('generique-sans-spoiler') === '1';
const ago = iso => { const m = Math.round((Date.now() - new Date(iso)) / 60e3); return m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : `le ${new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}`; };
const onIptv = r => S.avail.has(kShow(r.type, r.tmdb_id));
const kShow = (type, id) => type + ':' + id;
const kEp = (id, s, e) => `${id}:${s}:${e}`;
const epMap = id => { let m = S.eps.get(id); if (!m) S.eps.set(id, m = new Map()); return m; };
const isSeen = (id, s, e) => !!S.eps.get(id)?.has(s + ':' + e);
const allEps = () => { const o = []; for (const [id, m] of S.eps) for (const [k, w] of m) { const [s, e] = k.split(':').map(Number); const mt = S.epMeta.get(kEp(id, s, e)); o.push({ tmdb_id: id, season: s, episode: e, watched_at: w, rating: mt?.r || 0, note: mt?.n || '' }); } return o; };
const cloud = () => S.mode === 'cloud';

/* ================================================================ modèle */
const ended = d => ['Ended', 'Canceled'].includes(d.status);
function seenCount(r) { const m = S.eps.get(r.tmdb_id); if (!m) return 0; let n = 0; for (const [s, c] of aired(r.data)) for (let e = 1; e <= c; e++) if (m.has(s + ':' + e)) n++; return n; }
// « Revoir » : r.rewatch = {since, eps: ["s:e", …]} pendant un revisionnage ; r.views = visionnages en plus du premier
function rwNext(r) { const k = new Set(r.rewatch?.eps || []); for (const [s, c] of aired(r.data)) for (let e = 1; e <= c; e++) if (!k.has(s + ':' + e)) return { s, e }; return null; }
const rwSeen = r => { const k = new Set(r.rewatch?.eps || []); let n = 0; for (const [s, c] of aired(r.data)) for (let e = 1; e <= c; e++) if (k.has(s + ':' + e)) n++; return n; };
const fois = n => n > 1 ? ` · vue ${n} fois` : '';
function nextUp(r) { for (const [s, c] of aired(r.data)) for (let e = 1; e <= c; e++) if (!isSeen(r.tmdb_id, s, e)) return { s, e }; return null; }
function status(r) {
  if (r.type === 'movie') return r.watched_at ? 'done' : 'plan';
  if (r.dropped) return 'dropped';
  const n = seenCount(r), t = airedTotal(r.data);
  if (!n) return 'plan';
  if (n >= t) return ended(r.data) ? 'done' : 'uptodate';
  return 'watching';
}
const remaining = r => r.type === 'movie' ? (r.data.runtime || 0) : (airedTotal(r.data) - seenCount(r)) * (r.data.runtime || 40);
const isNew = r => r.type === 'tv' && !r.dropped && r.data.last_air?.date && daysFrom(r.data.last_air.date) >= -10 && seenCount(r) > 0 && !isSeen(r.tmdb_id, r.data.last_air.s, r.data.last_air.e);
const onMyServices = r => (r.data.prov?.s || []).some(p => S.settings.providers.includes(p.id));
const STL = { plan: 'À commencer', watching: 'En cours', uptodate: 'À jour', done: 'Terminée', dropped: 'Abandonnée' };
const TVST = { 'Returning Series': 'En production', Ended: 'Terminée', Canceled: 'Annulée', 'In Production': 'En production', Planned: 'Annoncée' };
const pct = r => r.type === 'movie' ? (r.watched_at ? 100 : 0) : Math.round(100 * seenCount(r) / (airedTotal(r.data) || 1));
const rows = () => [...S.shows.values()];

/* ================================================================ TMDB */
const tmCache = new Map();
const hasTmdb = () => !!(S.settings.tmdb_key || '').trim() || (S.tmdbShared && cloud());
function tm(path, params = {}) {
  const key = (S.settings.tmdb_key || '').trim();
  if (!key && !(S.tmdbShared && cloud())) return Promise.reject(new Error('nokey'));
  // sans clé : la clé partagée par un proche, via la fonction gen-tmdb
  const u = new URL(key ? 'https://api.themoviedb.org/3' + path : CONFIG.supabaseUrl + '/functions/v1/gen-tmdb');
  if (!key) u.searchParams.set('p', path);
  u.searchParams.set('language', 'fr-FR');
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const h = {};
  if (key.startsWith('eyJ')) h.Authorization = 'Bearer ' + key; else if (key) u.searchParams.set('api_key', key);
  const id = u.toString();
  const hdr = key ? Promise.resolve(h) : Cloud.sb.auth.getSession().then(({ data }) => ({ Authorization: 'Bearer ' + data.session?.access_token, apikey: CONFIG.supabaseAnonKey }));
  if (!tmCache.has(id)) tmCache.set(id, hdr.then(hh => fetch(u, { headers: hh })).then(r => { if (!r.ok) throw new Error('tmdb ' + r.status); return r.json(); }).catch(e => { tmCache.delete(id); throw e; }));
  return tmCache.get(id);
}
const provFR = w => {
  const fr = w?.results?.FR; if (!fr) return { s: [], r: [], b: [], link: '' };
  const m = l => (l || []).sort((a, b) => a.display_priority - b.display_priority).map(p => ({ id: p.provider_id, n: p.provider_name, l: p.logo_path }));
  return { s: m(fr.flatrate).concat(m(fr.free), m(fr.ads)), r: m(fr.rent), b: m(fr.buy), link: fr.link || '' };
};
function normTv(j) {
  const ep = x => x ? { s: x.season_number, e: x.episode_number, date: x.air_date || '', name: x.name || '' } : null;
  return {
    title: j.name || j.original_name || '', original: j.original_name || '', poster: j.poster_path || '', backdrop: j.backdrop_path || '',
    year: (j.first_air_date || '').slice(0, 4), genres: (j.genres || []).map(g => g.name), overview: j.overview || '',
    runtime: (j.episode_run_time || [])[0] || j.last_episode_to_air?.runtime || 0, network: j.networks?.[0]?.name || '', status: j.status || '',
    seasons: (j.seasons || []).filter(s => s.season_number > 0).map(s => ({ n: s.season_number, count: s.episode_count || 0, air: s.air_date || '' })),
    last_air: ep(j.last_episode_to_air), next: ep(j.next_episode_to_air), prov: provFR(j['watch/providers']), fetched: Date.now(),
  };
}
function normMovie(j) {
  return {
    title: j.title || j.original_title || '', original: j.original_title || '', poster: j.poster_path || '', backdrop: j.backdrop_path || '',
    year: (j.release_date || '').slice(0, 4), release: j.release_date || '', genres: (j.genres || []).map(g => g.name), overview: j.overview || '',
    runtime: j.runtime || 0, network: '', status: j.status || '', prov: provFR(j['watch/providers']), fetched: Date.now(),
  };
}
const fetchFull = (type, id) => tm(`/${type}/${id}`, { append_to_response: 'watch/providers' }).then(j => type === 'tv' ? normTv(j) : normMovie(j));
const fromSearch = x => ({ type: x.media_type || (x.first_air_date !== undefined ? 'tv' : 'movie'), tmdb_id: x.id, data: { title: x.name || x.title || '', poster: x.poster_path || '', backdrop: x.backdrop_path || '', year: (x.first_air_date || x.release_date || '').slice(0, 4), overview: x.overview || '' } });
async function loadExtras(type, id) { // bande-annonce, distribution, plateformes (pour la fiche)
  const k = kShow(type, id); if (S.extras.has(k)) return S.extras.get(k);
  const j = await tm(`/${type}/${id}`, { append_to_response: type === 'tv' ? 'videos,aggregate_credits,watch/providers' : 'videos,credits,watch/providers', include_video_language: 'fr,en,null' });
  const vids = (j.videos?.results || []).filter(v => v.site === 'YouTube' && /Trailer|Teaser/.test(v.type));
  const tr = vids.find(v => v.iso_639_1 === 'fr' && v.type === 'Trailer') || vids.find(v => v.iso_639_1 === 'fr') || vids.find(v => v.type === 'Trailer') || vids[0];
  const cast = (type === 'tv' ? j.aggregate_credits?.cast : j.credits?.cast) || [];
  const x = { trailer: tr ? { key: tr.key, name: tr.name, fr: tr.iso_639_1 === 'fr' } : null, cast: cast.slice(0, 18).map(c => ({ id: c.id, n: c.name, p: c.profile_path || '', ch: c.character || c.roles?.[0]?.character || '' })), prov: provFR(j['watch/providers']) };
  S.extras.set(k, x); return x;
}

/* ================================================================ stockage */
const COLS = ['type', 'tmdb_id', 'data', 'fav', 'lists', 'rating', 'note', 'dropped', 'watched_at', 'added_at', 'last_at'];
// views / rewatch (gen-v4.sql) : envoyés seulement si la base les connaît, sinon l'enregistrement échouerait
const rowOut = r => Object.fromEntries((S.rwOK ? [...COLS, 'views', 'rewatch'] : COLS).map(k => [k, r[k] ?? null]));
const rowIn = r => ({ type: r.type, tmdb_id: +r.tmdb_id, data: r.data || {}, fav: !!r.fav, lists: r.lists || [], rating: r.rating || 0, note: r.note || '', dropped: !!r.dropped, watched_at: r.watched_at || null, added_at: r.added_at || new Date().toISOString(), last_at: r.last_at || null, views: r.views || 0, rewatch: r.rewatch || null });

const Local = {
  key: 'generique2',
  async load() { let d = {}; try { d = JSON.parse(localStorage.getItem(this.key) || '{}'); } catch { } return { shows: d.shows || [], eps: d.eps || [], settings: d.settings || {}, shared: [], avail: d.avail || [] }; },
  dump() { try { localStorage.setItem(this.key, JSON.stringify({ shows: rows().map(rowOut), eps: allEps(), settings: S.settings })); } catch { toast('Stockage de l’appareil plein'); } },
  async saveShow() { this.dump(); }, async setEpDate() { this.dump(); }, async deleteShow() { this.dump(); }, async addEps() { this.dump(); }, async delEps() { this.dump(); }, async saveSettings() { this.dump(); }, async saveEpMeta() { this.dump(); },
};
const Cloud = {
  sb: null,
  async all(t, q = x => x) { const out = []; for (let i = 0; ; i += 1000) { const { data, error } = await q(this.sb.from(t).select('*')).range(i, i + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; } return out; },
  async load() {
    const [shows, eps, st, shared, avail, tmdbShared, devices] = await Promise.all([this.all('gen_shows'), this.all('gen_episodes', q => q.eq('user_id', S.user.id)), this.sb.from('gen_settings').select('*').maybeSingle(), this.loadShared().catch(() => []), this.all('gen_iptv_avail').catch(() => []),
      this.sb.rpc('gen_tmdb_shared').then(x => !!x.data, () => false), this.sb.from('gen_devices').select('*').order('last_seen', { ascending: false }).then(x => x.data || [], () => [])]);
    let settings = st.data;
    if (!settings) { const r = await this.sb.from('gen_settings').insert({ user_id: S.user.id }).select().single(); if (r.error) throw r.error; settings = r.data; }
    return { shows, eps, settings, shared, avail: avail.map(a => kShow(a.type, a.tmdb_id)), tmdbShared, devices };
  },
  async loadShared() {
    const [l, m, i] = await Promise.all([this.sb.from('gen_lists').select('*').order('created_at'), this.sb.from('gen_list_members').select('*'), this.all('gen_list_items')]);
    if (l.error) throw l.error;
    return (l.data || []).map(x => ({ ...x, members: (m.data || []).filter(y => y.list_id === x.id), items: i.filter(y => y.list_id === x.id).sort((a, b) => a.added_at < b.added_at ? 1 : -1) }));
  },
  async saveShow(r) { const { error } = await this.sb.from('gen_shows').upsert({ ...rowOut(r), user_id: S.user.id }); if (error) throw error; },
  async deleteShow(r) {
    if (r.type === 'tv') { const a = await this.sb.from('gen_episodes').delete().eq('user_id', S.user.id).eq('tmdb_id', r.tmdb_id); if (a.error) throw a.error; }
    const { error } = await this.sb.from('gen_shows').delete().match({ user_id: S.user.id, type: r.type, tmdb_id: r.tmdb_id }); if (error) throw error;
  },
  async addEps(list) { for (let i = 0; i < list.length; i += 500) { const { error } = await this.sb.from('gen_episodes').upsert(list.slice(i, i + 500).map(x => ({ ...x, user_id: S.user.id }))); if (error) throw error; } },
  async delEps(id, list) {
    const by = {}; for (const x of list) (by[x.season] ||= []).push(x.episode);
    for (const [s, e] of Object.entries(by)) { const { error } = await this.sb.from('gen_episodes').delete().eq('user_id', S.user.id).eq('tmdb_id', id).eq('season', +s).in('episode', e); if (error) throw error; }
  },
  async saveEpMeta(id, s, e, m) { const { error } = await this.sb.from('gen_episodes').update({ rating: m.r || 0, note: m.n || '' }).match({ user_id: S.user.id, tmdb_id: id, season: s, episode: e }); if (error) throw error; },
  async saveSettings(patch) { const { error } = await this.sb.from('gen_settings').update(patch).eq('user_id', S.user.id); if (error) throw error; },
  async setEpDate(id, s, e, w) { const { error } = await this.sb.from('gen_episodes').update({ watched_at: w }).match({ user_id: S.user.id, tmdb_id: id, season: s, episode: e }); if (error) throw error; },
};
/* hors connexion : les changements attendent le retour du réseau (dans l'ordre) */
const Q = {
  key: () => 'generique-attente-' + (S.user?.id || ''),
  list() { try { return JSON.parse(localStorage.getItem(this.key()) || '[]'); } catch { return []; } },
  save(l) { try { localStorage.setItem(this.key(), JSON.stringify(l)); } catch { } },
  offline: e => !navigator.onLine || /Failed to fetch|NetworkError|Load failed|network/i.test(String(e?.message || e)),
  push(op, args) { const l = this.list(); l.push({ op, args }); this.save(l); toast(`Hors connexion : ${plural(l.length, 'changement')} en attente, envoyé${l.length > 1 ? 's' : ''} au retour du réseau`); },
  async run(op, args) {
    if (this.list().length) { this.push(op, args); return; }
    try { return await Cloud[op](...args); } catch (e) { if (!this.offline(e)) throw e; this.push(op, args); }
  },
  async flush() {
    const l = this.list(); let n = 0;
    while (l.length) { const x = l[0]; try { await Cloud[x.op](...x.args); } catch (e) { if (this.offline(e)) break; console.error(e); } l.shift(); this.save(l); n++; }
    if (n && !l.length) toast(`${plural(n, 'changement')} hors connexion envoyé${n > 1 ? 's' : ''}`);
    return n;
  },
};
const CloudQ = Object.fromEntries(['saveShow', 'deleteShow', 'addEps', 'delEps', 'saveEpMeta', 'saveSettings', 'setEpDate'].map(k => [k, (...a) => Q.run(k, a)]));
CloudQ.load = (...a) => Cloud.load(...a);
let B = Local;
const fail = e => { console.error(e); toast(navigator.onLine ? 'Enregistrement impossible : réessaie dans un instant' : 'Hors connexion : changement non enregistré'); };
const timers = new Map();
function saveShowSoon(r, ms = 700) {
  const k = kShow(r.type, r.tmdb_id); clearTimeout(timers.get(k));
  timers.set(k, setTimeout(() => { timers.delete(k); if (S.shows.get(k) === r) B.saveShow(r).catch(fail); }, ms));
  if (B === Local) Local.dump();
}

function ingest({ shows, eps, settings, shared, avail, tmdbShared, devices }) {
  S.avail = new Set(avail || []);
  S.iptvSeen = settings.iptv_seen_at || null;
  S.rwOK = !cloud() || shows.some(x => 'views' in x); // colonnes de gen-v4.sql présentes
  S.shows = new Map(shows.map(rowIn).map(r => [kShow(r.type, r.tmdb_id), r]));
  S.eps = new Map(); S.epMeta = new Map();
  for (const x of eps) {
    epMap(+x.tmdb_id).set(x.season + ':' + x.episode, x.watched_at || new Date().toISOString());
    if (x.rating || x.note) S.epMeta.set(kEp(+x.tmdb_id, x.season, x.episode), { r: x.rating || 0, n: x.note || '' });
  }
  S.settings = { tmdb_key: settings.tmdb_key || '', sync_token: settings.sync_token || '', providers: settings.providers || [],
    goals: settings.goals || {}, ical_token: settings.ical_token || '', share_ratings: settings.share_ratings !== false, digest: settings.digest !== false,
    status_alerts: settings.status_alerts !== false, iptv_stats: settings.iptv_stats || {}, display_name: settings.display_name || '' };
  S.v5 = cloud() && 'digest' in settings; // colonnes de gen-v5.sql présentes
  S.tmdbShared = !!tmdbShared; S.devices = devices || [];
  S.shared = shared || [];
}
let lastLoad = 0;
async function reload() { ingest(await B.load()); lastLoad = Date.now(); render(); refreshStale(); }

/* fiches TMDB périmées (nouvelle saison, prochain épisode, plateformes) : mises à jour en arrière-plan */
let refreshing = false;
async function refreshStale() {
  if (refreshing || !hasTmdb()) return; refreshing = true;
  const todo = rows().filter(r => !r.data.fetched || !r.data.title || !r.data.prov || Date.now() - r.data.fetched > (r.type === 'tv' && !ended(r.data) ? 12 : 24 * 14) * 36e5);
  let i = 0, dirty = false, tick = null;
  const work = async () => {
    while (i < todo.length) {
      const r = todo[i++];
      try { r.data = await fetchFull(r.type, r.tmdb_id); dirty = true; await B.saveShow(r); } catch (e) { if (e.message === 'nokey' || /401/.test(e.message)) return; }
      if (!tick) tick = setTimeout(() => { tick = null; render(); }, 400);
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  refreshing = false; if (dirty) render();
}

/* ================================================================ actions sur la liste */
async function addToList(type, id, seen = false) {
  const k = kShow(type, id); if (S.shows.has(k)) return S.shows.get(k);
  let data;
  try { data = await fetchFull(type, id); } catch (e) { toast('TMDB ne répond pas : vérifie ta clé dans Profil'); return null; }
  const now = new Date().toISOString();
  const r = rowIn({ type, tmdb_id: id, data, added_at: now, watched_at: seen ? now : null, last_at: seen ? now : null });
  S.shows.set(k, r); render();
  B.saveShow(r).catch(fail);
  toast(`${data.title} ajouté${type === 'tv' ? 'e' : ''} à ta liste`);
  return r;
}
// Revisionnage : l'épisode suivant est revu ; le dernier termine le revisionnage (une fois de plus).
function rwMark(r) {
  const n = rwNext(r); if (!n) return;
  const old = r.rewatch, oldViews = r.views || 0;
  r.rewatch = { ...old, eps: [...(old.eps || []), n.s + ':' + n.e] }; r.last_at = new Date().toISOString();
  if (!rwNext(r)) { r.views = oldViews + 1; r.rewatch = null; }
  saveShowSoon(r, 0); render();
  toast(r.rewatch ? `${r.data.title} ${SE(n.s, n.e)} revu` : `${r.data.title} revue en entier : vue ${r.views + 1} fois`, () => { r.rewatch = old; r.views = oldViews; saveShowSoon(r, 0); render(); });
}
async function markEps(id, list, on, quiet) {
  const m = epMap(id), now = new Date().toISOString(), ch = [];
  for (const [s, e] of list) {
    const k = s + ':' + e;
    if (on && !m.has(k)) { m.set(k, now); ch.push({ tmdb_id: id, season: s, episode: e, watched_at: now }); }
    else if (!on && m.has(k)) { m.delete(k); S.epMeta.delete(kEp(id, s, e)); ch.push({ season: s, episode: e }); }
  }
  if (!ch.length) return [];
  const r = S.shows.get(kShow('tv', id));
  if (on && r) { r.last_at = now; saveShowSoon(r, 300); }
  if (!quiet) render();
  try { on ? await B.addEps(ch) : await B.delEps(id, ch); } catch (e) { fail(e); }
  return ch.map(x => [x.season, x.episode]);
}
function airedUpTo(r, s0, e0) { const o = []; for (const [s, c] of aired(r.data)) for (let e = 1; e <= c; e++) { if (s > s0 || (s === s0 && e > e0)) return o; o.push([s, e]); } return o; }
async function removeShow(r) {
  const k = kShow(r.type, r.tmdb_id), m = S.eps.get(r.tmdb_id), keep = r.type === 'tv' && m ? new Map(m) : null;
  S.shows.delete(k); if (r.type === 'tv') S.eps.delete(r.tmdb_id);
  closeSheet(); render();
  try { await B.deleteShow(r); } catch (e) { fail(e); }
  toast(`${r.data.title} retiré`, async () => {
    S.shows.set(k, r); if (keep) S.eps.set(r.tmdb_id, keep); render();
    try { await B.saveShow(r); if (keep) await B.addEps([...keep].map(([se, w]) => { const [s, e] = se.split(':').map(Number); return { tmdb_id: r.tmdb_id, season: s, episode: e, watched_at: w }; })); } catch (e) { fail(e); }
  });
}

/* ================================================================ listes partagées */
const Shared = {
  async refresh() { try { S.shared = await Cloud.loadShared(); } catch (e) { fail(e); } render(); },
  async create(name) { const { error } = await Cloud.sb.from('gen_lists').insert({ name, owner: S.user.id }); if (error) return fail(error); toast(`Liste « ${name} » créée`); await this.refresh(); },
  async invite(id, email) { const { error } = await Cloud.sb.rpc('gen_list_add_member', { p_list: id, p_email: email }); if (error) { toast(/Aucun compte/.test(error.message) ? 'Aucun compte avec cet email (voir l’aide sous la liste)' : error.message); return; } toast(`${email} ajouté à la liste`); await this.refresh(); },
  async leave(l) { const q = l.owner === S.user.id ? Cloud.sb.from('gen_lists').delete().eq('id', l.id) : Cloud.sb.from('gen_list_members').delete().match({ list_id: l.id, user_id: S.user.id }); const { error } = await q; if (error) return fail(error); await this.refresh(); },
  async toggle(l, r) {
    const has = l.items.some(i => i.type === r.type && i.tmdb_id === r.tmdb_id);
    const { error } = has ? await Cloud.sb.from('gen_list_items').delete().match({ list_id: l.id, type: r.type, tmdb_id: r.tmdb_id })
      : await Cloud.sb.from('gen_list_items').insert({ list_id: l.id, type: r.type, tmdb_id: r.tmdb_id, data: { title: r.data.title, poster: r.data.poster || '', year: r.data.year || '' } });
    if (error) return fail(error); toast(has ? `Retiré de « ${l.name} »` : `Ajouté à « ${l.name} »`); await this.refresh();
  },
};

/* ================================================================ notifications */
const Push = {
  supported: () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
  ios: () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1),
  standalone: () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true,
  async sub() { const reg = await navigator.serviceWorker.getRegistration(); return reg ? reg.pushManager.getSubscription() : null; },
  async state() {
    if (!cloud() || !CONFIG.vapidPublicKey) return 'off';
    if (!this.supported()) return this.ios() && !this.standalone() ? 'install' : 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    return (await this.sub()) ? 'on' : 'ready';
  },
  async enable() {
    if (await Notification.requestPermission() !== 'granted') { toast('Notifications refusées'); return render(); }
    const reg = await navigator.serviceWorker.ready;
    const k = CONFIG.vapidPublicKey.replace(/-/g, '+').replace(/_/g, '/'), raw = atob(k + '='.repeat((4 - k.length % 4) % 4));
    const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, c => c.charCodeAt(0)) });
    const j = s.toJSON();
    const { error } = await Cloud.sb.from('gen_push').upsert({ endpoint: j.endpoint, user_id: S.user.id, p256dh: j.keys.p256dh, auth: j.keys.auth });
    if (error) { fail(error); return; }
    toast('Notifications activées sur cet appareil'); render();
  },
  async disable() { const s = await this.sub(); if (s) { await Cloud.sb.from('gen_push').delete().eq('endpoint', s.endpoint); await s.unsubscribe(); } toast('Notifications désactivées sur cet appareil'); render(); },
  async test() { const { data, error } = await Cloud.sb.functions.invoke('gen-notify', { body: { test: true } }); toast(error ? 'Envoi impossible pour le moment' : data?.sent ? 'Notification envoyée' : 'Aucun appareil abonné'); },
};

/* ================================================================ lecteur IPTV : écrans, commandes (gen-v5.sql) */
const online = dv => Date.now() - new Date(dv.last_seen) < 90e3;
const devName = dv => dv.name || (dv.os === 'android' ? 'Appareil Android' : 'PC');
const Dev = {
  async refresh() { if (!cloud()) return; const { data } = await Cloud.sb.from('gen_devices').select('*').order('last_seen', { ascending: false }); S.devices = data || []; },
  async send(device, kind, args) {
    const { data, error } = await Cloud.sb.from('gen_commands').insert({ user_id: S.user.id, device_id: device, kind, args }).select('id').single();
    if (error) { toast(/relation|does not exist|schema/i.test(error.message) ? 'Générique doit être mis à jour (gen-v5.sql)' : 'Envoi impossible'); return null; }
    toast('Envoyé : réponse dans quelques secondes…');
    for (let i = 0; i < 20; i++) { // l'appareil passe toutes les 20 s environ
      await new Promise(ok => setTimeout(ok, 3000));
      const { data: c } = await Cloud.sb.from('gen_commands').select('done_at,result').eq('id', data.id).maybeSingle();
      if (c?.done_at) { toast(c.result || 'Fait'); return c.result; }
    }
    toast('Pas de réponse : l’appareil est-il allumé, l’appli ouverte ?'); return null;
  },
};
function playOn(device, r) {
  const n = r.type === 'tv' ? (r.rewatch ? rwNext(r) : nextUp(r)) : null;
  Dev.send(device, 'play', { type: r.type, tmdb_id: r.tmdb_id, title: r.data.title, original: r.data.original || '', year: r.data.year || '', season: n?.s || 0, episode: n?.e || 0 });
}
function resumeShelf() { // reprise des écrans du lecteur
  const seen = new Set(), items = [];
  for (const dv of S.devices) for (const x of dv.state?.resume || []) { const k = x.key || x.title; if (seen.has(k)) continue; seen.add(k); items.push({ ...x, dev: dv }); }
  if (!items.length) return '';
  return `<h3>En cours sur tes écrans <small>reprise du lecteur IPTV</small></h3><div class="resume">${items.slice(0, 12).map(x => `<div class="rs"><div class="fb" style="--h:${hue(x.title)}"></div><div><b>${esc(x.title)}</b><span class="mut">${esc(x.sub || '')}${x.sub ? ' · ' : ''}${esc(devName(x.dev))}</span><div class="bar"><i style="width:${Math.round(100 * (x.pct || 0))}%"></i></div>${online(x.dev) ? `<button class="sec" data-act="tvresume" data-d="${esc(x.dev.device_id)}" data-k="${esc(x.key || '')}" data-t="${esc(x.title)}">Reprendre sur ${esc(devName(x.dev))}</button>` : ''}</div></div>`).join('')}</div>`;
}
function screensHtml() {
  const devs = S.devices, on = devs.filter(online);
  const kids = new Map(); for (const dv of devs) for (const k of dv.state?.kids || []) if (!kids.has(k.id)) kids.set(k.id, { ...k, dev: dv });
  return `${devs.length ? devs.map(dv => { const p = dv.state?.playing; return `<div class="dev"><b>${esc(devName(dv))}</b> <span class="mut">${online(dv) ? '● en ligne' : 'vu ' + ago(dv.last_seen)}${dv.version ? ' · ' + esc(dv.version) : ''}</span>${p ? `<p>▶ ${esc(p.title)}${p.dur ? ` · ${Math.round(100 * (p.pos || 0) / p.dur)} %` : ''}</p>` : ''}${p && online(dv) ? `<button class="ghost" data-act="tvstop" data-d="${esc(dv.device_id)}">Arrêter la lecture</button>` : ''}<button class="ghost" data-act="devforget" data-d="${esc(dv.device_id)}">Oublier</button></div>`; }).join('') : '<p class="mut">Aucun appareil : relie le lecteur IPTV (Réglages › Générique), il apparaîtra ici.</p>'}
   ${on.length ? `<h4 style="margin-top:16px">Enregistrer un programme</h4><p class="mut">Le lecteur cherche le titre dans son guide TV et programme le prochain passage, même si tu n’es pas à la maison.</p><form class="row2" id="frec"><input class="field" id="recq" placeholder="Ex. : Koh-Lanta, PSG…" maxlength="60" required><select class="field" id="recd">${on.map(dv => `<option value="${esc(dv.device_id)}">${esc(devName(dv))}</option>`).join('')}</select><button class="pri">Programmer</button></form>` : ''}
   ${kids.size ? `<h4 style="margin-top:16px">Temps d’écran des enfants</h4>${[...kids.values()].map(k => `<div class="kid"><b>${esc(k.name)}</b> <span class="mut">${k.limit ? `${k.used || 0} min sur ${k.limit}` : `${k.used || 0} min aujourd’hui`}${k.blocked ? ' · bloqué' : ''}</span><div class="acts" style="margin:6px 0 0"><button class="sec" data-act="kids" data-k="${esc(k.id)}" data-m="15" data-d="${esc(k.dev.device_id)}">+15 min</button><button class="sec" data-act="kids" data-k="${esc(k.id)}" data-m="30" data-d="${esc(k.dev.device_id)}">+30 min</button><button class="ghost danger" data-act="kidstop" data-k="${esc(k.id)}" data-d="${esc(k.dev.device_id)}">Bloquer jusqu’à demain</button></div></div>`).join('')}` : ''}`;
}
async function screens() {
  const box = $('#screens'); if (!box) return;
  await Dev.refresh().catch(() => { });
  if (!$('#screens')) return;
  $('#screens').innerHTML = screensHtml();
  const f = $('#frec'); if (f) f.onsubmit = e => { e.preventDefault(); const q = $('#recq').value.trim(); if (q) Dev.send($('#recd').value, 'record', { q }); };
}
async function reportsPanel() {
  const box = $('#reps'); if (!box) return;
  if (!S.reports) { const { data, error } = await Cloud.sb.from('gen_reports').select('*').order('id', { ascending: false }).limit(20); S.reports = error ? [] : data || []; }
  if (!$('#reps')) return;
  $('#reps').innerHTML = S.reports.length ? S.reports.map(x => `<details class="rep"><summary>${esc(new Date(x.created_at).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))} · ${esc(x.device)} · ${esc(x.version)}${x.auto ? ' · envoyé tout seul' : ''}</summary><pre>${esc(x.text)}</pre><div class="acts"><button class="sec" data-act="copy" data-v="${esc(x.text)}">Copier</button><button class="ghost danger" data-act="repdel" data-id="${x.id}">Effacer</button></div></details>`).join('') : '<p class="mut">Aucun rapport : tout va bien.</p>';
}

/* ================================================================ fiche : à ce rythme, précédemment, notes, à deux, proches */
function paceText(r) { const m = S.eps.get(r.tmdb_id); const end = m && paceEnd([...m.values()], airedTotal(r.data) - seenCount(r)); return end ? `à ce rythme, à jour le ${end.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}` : ''; }
function prevBox(r) {
  const n = nextUp(r); if (!n || !seenCount(r)) return '';
  let p = null;
  outer: for (const [s, c] of aired(r.data)) for (let e = 1; e <= c; e++) { if (s === n.s && e === n.e) break outer; if (isSeen(r.tmdb_id, s, e)) p = { s, e }; }
  if (!p) return '';
  const eps = S.seasonCache.get(r.tmdb_id + ':' + p.s);
  if (!Array.isArray(eps)) { if (!eps && hasTmdb()) loadSeason(r.tmdb_id, p.s); return ''; }
  const ep = eps.find(x => x.episode_number === p.e); if (!ep?.overview) return '';
  return `<details class="prev"><summary><b>Précédemment</b> · ${SE(p.s, p.e)}${ep.name ? ' · ' + esc(ep.name) : ''}</summary><p>${esc(ep.overview)}</p></details>`;
}
function ratingsGrid(r) {
  const ss = (r.data.seasons || []).filter(s => s.count);
  return `<div class="rgrid">${ss.map(se => { const eps = S.seasonCache.get(r.tmdb_id + ':' + se.n); return `<div class="rgr"><b>S${se.n}</b>${Array.isArray(eps) ? eps.map(ep => { const v = ep.vote_average || 0, mine = S.epMeta.get(kEp(r.tmdb_id, se.n, ep.episode_number))?.r, hide = noSpoil() && !isSeen(r.tmdb_id, se.n, ep.episode_number); return `<span title="${esc(SE(se.n, ep.episode_number))}${ep.name && !hide ? ' · ' + esc(ep.name) : ''}" style="background:${ratingColor(v)}">${v ? v.toFixed(1) : '–'}${mine ? `<i>${'★'.repeat(mine)}</i>` : ''}</span>`; }).join('') : eps === 'err' ? '<span class="mut">indisponible</span>' : '<span class="spin"></span>'}</div>`; }).join('')}</div><p class="mut">Notes moyennes TMDB de chaque épisode (rouge : décevant, vert : excellent)${S.epMeta.size ? ' ; tes étoiles en petit' : ''}.</p>`;
}
const localInput = iso => { const d = iso ? new Date(iso) : new Date(); return `${localDay(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const redateForm = iso => `<form class="redate"><input class="field" type="datetime-local" value="${localInput(iso)}" required aria-label="Date du visionnage"><button class="pri">OK</button><button type="button" class="ghost" data-act="redatecancel">Annuler</button></form>`;
async function saveRedate(o, v) {
  const w = new Date(v); if (isNaN(w)) return; const iso = w.toISOString(), k = S.ui.redate; S.ui.redate = null;
  if (k === 'movie') { const r = S.shows.get(kShow(o.type, o.id)); r.watched_at = iso; if (!r.last_at || r.last_at < iso) r.last_at = iso; saveShowSoon(r, 0); render(); toast('Date changée'); return; }
  const [id, s, e] = k.split(':').map(Number); epMap(id).set(s + ':' + e, iso); render();
  try { await B.setEpDate(id, s, e, iso); toast('Date changée'); } catch (err) { fail(err); }
}
async function loadDuo(id) { S.duo.set(id, []); const { data } = await Cloud.sb.from('gen_duo').select('*').eq('tmdb_id', id); S.duo.set(id, data || []); if (S.ui.open?.id === id) renderSheet(); }
function duoBox(id) {
  const L = S.duo.get(id); if (!L) { loadDuo(id); return ''; }
  const me = S.user.id, mine = L.filter(x => x.user_id === me), theirs = L.filter(x => x.partner === me && x.user_id !== me);
  const both = x => theirs.some(y => y.user_id === x.partner), asks = theirs.filter(y => !mine.some(x => x.partner === y.user_id));
  return `<h3 style="margin-top:20px">Regarder à deux</h3><p class="mut">Quand vous l’avez choisie tous les deux, un épisode coché par l’un est coché pour l’autre.</p>
   ${mine.map(x => `<div class="kv"><span>${esc(x.partner_email)} · ${both(x) ? 'ensemble ✓' : 'en attente de sa réponse'}</span><button class="ghost" data-act="duostop" data-m="${esc(x.partner_email)}">Arrêter</button></div>`).join('')}
   ${asks.map(y => `<div class="kv"><span>${esc(y.owner_email || 'Un proche')} te propose de la regarder ensemble</span><button class="sec" data-act="duook" data-m="${esc(y.owner_email || '')}">Accepter</button></div>`).join('')}
   <form class="row2" id="fduo" style="margin-top:10px"><input class="field" id="duom" type="email" placeholder="Email de la personne" required><button class="sec">Proposer</button></form>`;
}
async function setDuo(id, email, on) {
  const { data, error } = await Cloud.sb.rpc('gen_duo_set', { p_tmdb_id: id, p_email: email, p_on: on });
  if (error) { toast(/Aucun compte/.test(error.message) ? 'Aucun compte avec cet email : invite la personne d’abord (Profil)' : error.message); return; }
  toast(on ? (data === 'ensemble' ? 'Vous regardez cette série ensemble' : 'Proposition envoyée : la personne doit accepter de son côté') : 'Duo arrêté');
  S.duo.delete(id); renderSheet();
}
function friendsBox(type, id) {
  const k = kShow(type, id), L = S.friends.get(k);
  if (!L) { S.friends.set(k, []); Cloud.sb.rpc('gen_friends_ratings', { p_type: type, p_tmdb_id: id }).then(({ data }) => { S.friends.set(k, data || []); if (S.ui.open?.id === id && (data || []).length) renderSheet(); }); return ''; }
  return L.length ? `<h3 style="margin-top:20px">Tes proches</h3>${L.map(f => `<p class="friend"><b>${esc(f.name)}</b> ${f.rating ? '<i class="gold">' + '★'.repeat(f.rating) + '</i>' : ''}${f.watched ? ' · vu' : ''}${f.note ? `<br><span class="mut">« ${esc(f.note.slice(0, 280))} »</span>` : ''}</p>`).join('')}` : '';
}

/* ================================================================ rendu : briques */
function poster(r, { size = 'w342', badges = true } = {}) {
  const d = r.data || {}, st = S.shows.has(kShow(r.type, r.tmdb_id)) ? status(r) : '';
  return `<div class="po">${d.poster ? `<img loading="lazy" src="${IMG}${size}${esc(d.poster)}" alt="">` : `<div class="fb" style="--h:${hue(d.title)}">${esc(d.title)}</div>`}
  ${badges && (st === 'done' || st === 'uptodate') ? `<span class="tick">${ic.check}</span>` : ''}${badges && st && isNew(r) ? '<span class="new">Nouveau</span>' : ''}${badges && r.fav ? `<span class="heart">${ic.heart}</span>` : ''}${badges && onIptv(r) ? '<span class="iptv" title="Dans ton lecteur IPTV">IPTV</span>' : ''}</div>`;
}
function card(r, meta) {
  const inList = S.shows.has(kShow(r.type, r.tmdb_id));
  const st = inList ? status(r) : '';
  const m = meta ?? (r.type === 'tv' ? (st === 'watching' ? `${seenCount(r)}/${airedTotal(r.data)} épisodes` : STL[st] || r.data.year) : (r.watched_at ? `Vu le ${fmt(r.watched_at)}` : (r.data.release && daysFrom(r.data.release) > 0 ? `Sortie le ${fmt(r.data.release)}` : r.data.year || 'Film')));
  return `<button class="card" data-act="open" data-type="${r.type}" data-id="${r.tmdb_id}">${poster(r)}${inList && r.type === 'tv' && st === 'watching' ? `<div class="bar"><i style="width:${pct(r)}%"></i></div>` : ''}<div class="nm">${esc(r.data.title)}</div><div class="meta">${esc(m)}</div></button>`;
}
const provLogos = (list, mine = true) => list.map(p => `<span class="prov ${mine && S.settings.providers.includes(p.id) ? 'mine' : ''}" title="${esc(p.n)}">${p.l ? `<img loading="lazy" src="${IMG}w92${esc(p.l)}" alt="${esc(p.n)}">` : esc(p.n)}</span>`).join('');
const empty = (msg, btn = '<a class="pri" href="#decouvrir" style="text-decoration:none;min-height:44px">Découvrir des titres</a>') => `<div class="empty"><p>${msg}</p>${btn}</div>`;
const needKey = () => empty('Ajoute ta clé TMDB (gratuite) pour chercher des titres et afficher les affiches.', '<a class="pri" href="#profil" style="text-decoration:none;min-height:44px">Ajouter ma clé</a>');

/* ================================================================ vues */
const VIEWS = [['a-voir', 'À voir', ic.play], ['calendrier', 'Calendrier', ic.cal], ['liste', 'Ma liste', ic.list], ['decouvrir', 'Découvrir', ic.search], ['profil', 'Profil', ic.user]];
const view = () => { const v = location.hash.slice(1); return VIEWS.some(x => x[0] === v) ? v : 'a-voir'; };
function nav() {
  const v = view(), nNew = rows().filter(isNew).length;
  $('#tabs').innerHTML = S.mode === 'auth' ? '' : VIEWS.map(([k, l, i]) => `<a href="#${k}" ${k === v ? 'aria-current="page"' : ''}>${i}${l}${k === 'a-voir' && nNew ? `<span class="badge">${nNew}</span>` : ''}</a>`).join('');
}
function render() {
  if (S.mode === 'auth') return;
  nav();
  const v = view(), out = $('#view');
  const keepScroll = out.dataset.v === v; out.dataset.v = v;
  ({ 'a-voir': vWatch, calendrier: vCal, liste: vList, decouvrir: vDisc, profil: vProfile })[v](out, keepScroll);
  if (S.ui.open) renderSheet();
}

function vWatch(out) {
  const L = rows(), tv = L.filter(r => r.type === 'tv');
  const up = tv.filter(r => r.rewatch ? !!rwNext(r) : status(r) === 'watching').sort((a, b) => (isNew(b) - isNew(a)) || ((b.last_at || '') > (a.last_at || '') ? 1 : -1));
  const soon = up.filter(r => remaining(r) <= 300).sort((a, b) => remaining(a) - remaining(b));
  const notStarted = tv.filter(r => status(r) === 'plan' && !r.dropped && airedTotal(r.data) > 0).sort((a, b) => b.added_at > a.added_at ? 1 : -1);
  const movies = L.filter(r => r.type === 'movie' && !r.watched_at).sort((a, b) => b.added_at > a.added_at ? 1 : -1);
  out.innerHTML = `<h2 class="v">À voir</h2><p class="sub">${up.length ? `${plural(up.length, 'série')} en cours. Touche le rond vert quand tu as fini un épisode.` : 'Aucune série en cours.'}</p>
  ${cloud() ? resumeShelf() : ''}
  ${!L.length ? (hasTmdb() ? empty('Ta liste est vide. Cherche une série ou un film pour commencer.') : needKey()) : ''}
  ${up.length ? `<div class="up">${up.map(r => {
    const rw = !!r.rewatch, n = rw ? rwNext(r) : nextUp(r), d = r.data, left = airedTotal(d) - (rw ? rwSeen(r) : seenCount(r)), img = d.backdrop ? `<img loading="lazy" src="${IMG}w780${esc(d.backdrop)}" alt="">` : `<div class="fb" style="--h:${hue(d.title)}"></div>`;
    return `<div class="uc">${img}${isNew(r) ? '<span class="flag">Nouvel épisode</span>' : ''}${onIptv(r) ? '<span class="iptv">IPTV</span>' : ''}<div class="in" data-act="open" data-type="tv" data-id="${r.tmdb_id}"><div class="t">${esc(d.title)}</div><div class="ep"><b>${SE(n.s, n.e)}</b></div><small>${rw ? 'Revisionnage · ' : ''}Reste ${plural(left, 'épisode')}${rw ? '' : ' · ' + dur(remaining(r))}</small>${!rw && paceText(r) ? `<small class="pace">${esc(paceText(r))}</small>` : ''}<div class="bar"><i style="width:${rw ? Math.round(100 * rwSeen(r) / (airedTotal(d) || 1)) : pct(r)}%"></i></div></div><button class="seen" data-act="next" data-id="${r.tmdb_id}" aria-label="J’ai vu ${esc(d.title)} ${SE(n.s, n.e)}">${ic.check}</button></div>`;
  }).join('')}</div>` : ''}
  ${soon.length ? `<h3>À finir ce week-end <small>moins de 5 h pour être à jour</small></h3><div class="shelf">${soon.map(r => card(r, `${dur(remaining(r))} restantes`)).join('')}</div>` : ''}
  ${notStarted.length ? `<h3>Pas encore commencées <small>${notStarted.length}</small></h3><div class="shelf">${notStarted.map(r => card(r)).join('')}</div>` : ''}
  ${movies.length ? `<h3>Films à voir <small>${movies.length}</small></h3><div class="shelf">${movies.map(r => card(r, r.data.runtime ? dur(r.data.runtime) : undefined)).join('')}</div>` : ''}`;
}

function vCal(out) {
  const t = localDay(), evs = [];
  for (const r of rows()) {
    if (r.type === 'tv' && !r.dropped) {
      const d = r.data;
      if (d.next?.date) evs.push({ date: d.next.date, r, label: `${SE(d.next.s, d.next.e)}${d.next.name && !noSpoil() ? ' · ' + d.next.name : ''}`, seen: false });
      if (d.last_air?.date && daysFrom(d.last_air.date) >= -7) evs.push({ date: d.last_air.date, r, label: `${SE(d.last_air.s, d.last_air.e)}${d.last_air.name ? ' · ' + d.last_air.name : ''}`, seen: isSeen(r.tmdb_id, d.last_air.s, d.last_air.e) });
    }
    if (r.type === 'movie' && r.data.release && daysFrom(r.data.release) >= -7) evs.push({ date: r.data.release, r, label: 'Sortie du film', seen: !!r.watched_at });
  }
  evs.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  const past = evs.filter(e => e.date < t), fut = evs.filter(e => e.date >= t);
  const group = list => { const g = new Map(); for (const e of list) (g.get(e.date) || g.set(e.date, []).get(e.date)).push(e); return [...g]; };
  const block = list => group(list).map(([d, es]) => `<div class="day"><div class="d ${d === t ? 'today' : ''}">${parseDay(d).getDate()}<small>${d === t ? 'Aujourd’hui' : `${fmt(d, { weekday: 'short' })} ${fmt(d, { month: 'short' })}`}</small></div><div>${es.map(e => `<button class="ev" data-act="open" data-type="${e.r.type}" data-id="${e.r.tmdb_id}">${poster(e.r, { size: 'w154', badges: false })}<div><b>${esc(e.r.data.title)}</b><span>${esc(e.label)}${e.seen ? ' · vu' : ''}</span></div></button>`).join('')}</div></div>`).join('');
  out.innerHTML = `<h2 class="v">Calendrier</h2><p class="sub">Les prochains épisodes des séries de ta liste, et ce qui est sorti cette semaine. Mis à jour depuis TMDB toutes les 12 heures.</p>
  ${fut.length ? `<h3>À venir</h3>${block(fut)}` : '<p class="mut">Aucune date de diffusion annoncée pour tes séries.</p>'}
  ${past.length ? `<h3>Sorti ces 7 derniers jours</h3>${block(past.reverse())}` : ''}
  ${cloud() && S.v5 && S.settings.ical_token ? (() => { const u = `${CONFIG.supabaseUrl}/functions/v1/gen-ical?t=${S.settings.ical_token}`; return `<div class="panel" style="margin-top:28px"><h4>Dans mon agenda</h4><p class="mut">Ajoute cette adresse à Google Agenda (Autres agendas › À partir de l’URL), Outlook ou le calendrier du téléphone : les sorties de tes séries et de tes films y apparaissent toutes seules. Garde-la pour toi.</p><div class="kv"><code>${esc(u)}</code><button class="sec" data-act="copy" data-v="${esc(u)}">Copier</button></div><div class="acts"><a class="sec" href="${esc(u.replace(/^https:/, 'webcal:'))}" style="text-decoration:none">S’abonner</a><button class="ghost" data-act="icalreset">Changer l’adresse</button></div></div>`; })() : ''}`;
}

function vList(out, keep) {
  const U = S.ui;
  if (U.seg === 'shared' && !cloud()) U.seg = 'tv';
  if (!keep || !$('#lgrid')) {
    out.innerHTML = `<h2 class="v">Ma liste</h2><p class="sub" id="lcount"></p>
    <div class="seg" role="group" aria-label="Type"><button data-act="seg" data-k="tv" aria-pressed="${U.seg === 'tv'}">Séries</button><button data-act="seg" data-k="movie" aria-pressed="${U.seg === 'movie'}">Films</button>${cloud() ? `<button data-act="seg" data-k="shared" aria-pressed="${U.seg === 'shared'}">Partagées</button>` : ''}</div>
    <div id="ltools"></div><div id="lgrid"></div>`;
    if (U.seg !== 'shared') {
      $('#ltools').innerHTML = `<div class="chips" id="lchips"></div>
      <div class="row2"><input class="field" id="lq" type="search" placeholder="Filtrer par titre" aria-label="Filtrer par titre" value="${esc(U.q)}"><select class="field" id="lsort" aria-label="Trier"><option value="recent">Récents</option><option value="az">A → Z</option><option value="rating">Ma note</option><option value="added">Date d’ajout</option><option value="left">Temps restant</option></select></div><div class="row2 filters" id="lfilt"></div>`;
      $('#lq').oninput = e => { U.q = e.target.value; render(); };
      $('#lsort').value = U.sort; $('#lsort').onchange = e => { U.sort = e.target.value; render(); };
    }
  }
  if (U.seg === 'shared') return vShared();
  const tv = U.seg === 'tv', all = rows().filter(r => r.type === U.seg);
  const custom = [...new Set(rows().flatMap(r => r.lists))].sort((a, b) => a.localeCompare(b, 'fr'));
  const opts = (tv ? [['all', 'Toutes'], ['watching', 'En cours'], ['plan', 'À commencer'], ['uptodate', 'À jour'], ['done', 'Terminées'], ['dropped', 'Abandonnées']].concat(rows().some(r => r.rewatch) ? [['rewatch', 'Revisionnage']] : []) : [['all', 'Tous'], ['plan', 'À voir'], ['done', 'Vus']])
    .concat([['fav', 'Favoris']], S.avail.size ? [['iptv', 'Sur mon IPTV']] : [], S.settings.providers.length ? [['mine', 'Sur mes abonnements']] : [], custom.map(c => ['l:' + c, c]));
  if (!opts.some(o => o[0] === U.filt)) U.filt = 'all';
  $('#lchips').innerHTML = opts.map(([k, l]) => `<button class="chip" data-act="filt" data-k="${esc(k)}" aria-pressed="${U.filt === k}">${esc(l)}</button>`).join('');
  const fl = U.f, genres = [...new Set(all.flatMap(r => r.data.genres || []))].sort((a, b) => a.localeCompare(b, 'fr'));
  const decades = [...new Set(all.map(r => Math.floor(parseInt(r.data.year, 10) / 10) * 10).filter(Boolean))].sort((a, b) => b - a);
  const provs = new Map(); for (const r of all) for (const p of r.data.prov?.s || []) provs.set(p.id, p.n);
  const sel = (k, label, o) => `<select class="field" data-f="${k}" aria-label="${label}"><option value="">${label}</option>${o.map(([v, l]) => `<option value="${esc(v)}" ${String(fl[k] || '') === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const lf = $('#lfilt'); if (lf) lf.innerHTML = sel('genre', 'Genre', genres.map(g => [g, g])) + sel('decade', 'Années', decades.map(d => [d, d < 2000 ? 'Années ' + String(d).slice(2) : 'Années ' + d]))
    + sel('len', 'Durée', tv ? [['court', 'Épisodes de moins de 30 min'], ['moyen', 'Épisodes de 30 à 50 min'], ['long', 'Épisodes de plus de 50 min']] : [['court', 'Moins de 1 h 35'], ['moyen', '1 h 35 à 2 h 10'], ['long', 'Plus de 2 h 10']])
    + sel('prov', 'Plateforme', [...provs].sort((a, b) => a[1].localeCompare(b[1], 'fr'))) + sel('rating', 'Ma note', [[5, '★★★★★'], [4, '★★★★ et plus'], [3, '★★★ et plus']])
    + (Object.values(fl).some(Boolean) ? '<button class="ghost" data-act="fclear">Effacer les filtres</button>' : '');
  let arr = all.filter(r => matchFilters(r, fl)).filter(r => U.filt === 'all' ? true : U.filt === 'fav' ? r.fav : U.filt === 'mine' ? onMyServices(r) : U.filt === 'iptv' ? onIptv(r) : U.filt.startsWith('l:') ? r.lists.includes(U.filt.slice(2)) : U.filt === 'rewatch' ? !!r.rewatch : status(r) === U.filt);
  if (U.q) { const q = U.q.toLowerCase(); arr = arr.filter(r => r.data.title.toLowerCase().includes(q) || (r.data.original || '').toLowerCase().includes(q)); }
  const sorters = { recent: (a, b) => (b.last_at || b.added_at) > (a.last_at || a.added_at) ? 1 : -1, az: (a, b) => a.data.title.localeCompare(b.data.title, 'fr'), rating: (a, b) => b.rating - a.rating, added: (a, b) => b.added_at > a.added_at ? 1 : -1, left: (a, b) => remaining(a) - remaining(b) };
  arr.sort(sorters[U.sort] || sorters.recent);
  $('#lcount').textContent = `${plural(all.length, tv ? 'série' : 'film')} dans ta liste`;
  $('#lgrid').innerHTML = arr.length ? `<div class="grid">${arr.map(r => card(r, U.sort === 'left' && status(r) !== 'done' ? `${dur(remaining(r))} restantes` : undefined)).join('')}</div>` : (all.length ? '<p class="mut">Aucun titre dans ce filtre.</p>' : empty(tv ? 'Aucune série pour l’instant.' : 'Aucun film pour l’instant.'));
}
function vShared() {
  $('#lcount').textContent = 'Des listes communes avec tes proches : chacun peut y ajouter des titres.';
  $('#lgrid').innerHTML = `<form class="row2" id="fnl"><input class="field" id="nlname" maxlength="60" placeholder="Nom de la liste (ex. : À voir avec Sarah)" aria-label="Nom de la nouvelle liste partagée"><button class="pri">Créer</button></form>
  ${S.shared.length ? S.shared.map(l => {
    const mine = l.owner === S.user.id, people = [l.owner_email, ...l.members.map(m => m.email)].filter(Boolean);
    return `<div class="panel"><h4>${esc(l.name)}</h4><p class="mut">${esc(people.join(' · '))}</p>
    ${l.items.length ? `<div class="grid" style="margin:12px 0">${l.items.map(i => card({ type: i.type, tmdb_id: i.tmdb_id, data: i.data, ...(S.shows.get(kShow(i.type, i.tmdb_id)) || {}) }, `Ajouté par ${(i.added_by_email || '').split('@')[0]}`)).join('')}</div>` : '<p class="mut">Vide pour l’instant : ajoute des titres depuis leur fiche.</p>'}
    <div class="acts">${mine ? `<form class="lists" data-invite="${esc(l.id)}"><input type="email" placeholder="Email à inviter" aria-label="Email à inviter" required><button class="sec">Inviter</button></form>` : ''}<button class="ghost danger" data-act="leave" data-l="${esc(l.id)}">${mine ? 'Supprimer la liste' : 'Quitter la liste'}</button></div>
    ${mine ? '<p class="mut" style="margin:0">La personne doit avoir un compte : sinon, invite-la d’abord (Profil › Inviter un proche).</p>' : ''}</div>`;
  }).join('') : '<p class="mut">Aucune liste partagée.</p>'}`;
  $('#fnl').onsubmit = e => { e.preventDefault(); const v = $('#nlname').value.trim(); if (v) Shared.create(v); };
  for (const f of document.querySelectorAll('form[data-invite]')) f.onsubmit = e => { e.preventDefault(); const v = f.querySelector('input').value.trim(); if (v) Shared.invite(f.dataset.invite, v); };
}

let dTimer, dSeq = 0;
function vDisc(out, keep) {
  if (!hasTmdb()) { out.innerHTML = `<h2 class="v">Découvrir</h2>${needKey()}`; return; }
  if (!keep || !$('#dres')) {
    out.innerHTML = `<h2 class="v">Découvrir</h2><p class="sub">Cherche une série ou un film, ou pioche dans les suggestions.</p>
    <input class="field" id="dq" type="search" placeholder="Ex. : The Bear, Dune, Lupin…" aria-label="Chercher un titre" autocomplete="off" value="${esc(S.ui.dq)}"><div id="dres"></div>`;
    $('#dq').oninput = e => { S.ui.dq = e.target.value; clearTimeout(dTimer); dTimer = setTimeout(discResults, 350); };
    discResults();
  } else discMarks();
}
function discMarks() {
  for (const b of document.querySelectorAll('#dres [data-act=quickadd]')) if (S.shows.has(kShow(b.dataset.type, +b.dataset.id))) b.outerHTML = '<span class="mut">Dans ta liste</span>';
}
async function discResults() {
  const box = $('#dres'); if (!box) return;
  const q = S.ui.dq.trim(), seq = ++dSeq;
  const tile = x => { const r = S.shows.get(kShow(x.type, x.tmdb_id)) || x; return `<div>${card(r, `${x.type === 'tv' ? 'Série' : 'Film'}${x.data.year ? ' · ' + x.data.year : ''}`)}${S.shows.has(kShow(x.type, x.tmdb_id)) ? '<span class="mut">Dans ta liste</span>' : `<button class="sec" style="width:100%;margin-top:6px;justify-content:center" data-act="quickadd" data-type="${x.type}" data-id="${x.tmdb_id}">${ic.plus} Ajouter</button>`}</div>`; };
  try {
    if (q) {
      box.innerHTML = '<p class="mut"><span class="spin"></span> Recherche…</p>';
      const j = await tm('/search/multi', { query: q, include_adult: 'false' });
      if (seq !== dSeq) return;
      const people = j.results.filter(x => x.media_type === 'person' && x.profile_path).slice(0, 6);
      const res = j.results.filter(x => x.media_type === 'tv' || x.media_type === 'movie').map(fromSearch);
      box.innerHTML = (people.length ? `<h3>Personnes</h3><div class="shelf cast">${people.map(p => castTile({ id: p.id, n: p.name, p: p.profile_path, ch: p.known_for_department === 'Acting' ? 'Acteur·rice' : p.known_for_department || '' })).join('')}</div>` : '')
        + (res.length ? `<h3>Résultats</h3><div class="grid">${res.map(tile).join('')}</div>` : people.length ? '' : '<p class="mut">Aucun résultat sur TMDB pour cette recherche.</p>');
      return;
    }
    box.innerHTML = '<p class="mut"><span class="spin"></span> Chargement des suggestions…</p>';
    const pv = S.settings.providers.join('|');
    // Goûts : ma note du titre, sinon la moyenne de mes notes d'épisodes ; favoris = 4,5
    const taste = rows().map(r => ({ r, t: tasteOf(r) })).filter(x => x.t);
    const liked = taste.filter(x => x.t >= 4).sort((a, b) => (b.t - a.t) || ((b.r.last_at || '') > (a.r.last_at || '') ? 1 : -1)).map(x => x.r);
    const disliked = taste.filter(x => x.t <= 2).map(x => x.r).slice(0, 3);
    const byNotes = liked.length > 0;
    const seeds = byNotes ? liked.slice(0, 6) : rows().filter(r => status(r) === 'watching').sort((a, b) => (b.last_at || '') > (a.last_at || '') ? 1 : -1).slice(0, 4);
    const [trend, svcTv, svcMv, ...recs] = await Promise.all([tm('/trending/all/week'),
      pv ? tm('/discover/tv', { with_watch_providers: pv, watch_region: 'FR', sort_by: 'popularity.desc' }) : { results: [] },
      pv ? tm('/discover/movie', { with_watch_providers: pv, watch_region: 'FR', sort_by: 'popularity.desc' }) : { results: [] },
      ...[...seeds, ...disliked].map(r => tm(`/${r.type}/${r.tmdb_id}/recommendations`).catch(() => ({ results: [] })))]);
    if (seq !== dSeq) return;
    const seen = new Set(), pick = (list, t) => list.map(x => fromSearch({ ...x, media_type: x.media_type || t || (x.first_air_date !== undefined ? 'tv' : 'movie') })).filter(x => (x.type === 'tv' || x.type === 'movie') && !S.shows.has(kShow(x.type, x.tmdb_id)) && !seen.has(x.type + x.tmdb_id) && seen.add(x.type + x.tmdb_id));
    // score : recommandé par plusieurs titres aimés, et bien placé, passe devant ; ce qui ressemble à ce que je n'ai pas aimé recule
    const sc = new Map(), why = new Map(), info = new Map();
    recs.slice(0, seeds.length).forEach((j, i) => j.results.slice(0, 20).forEach((x, pos) => {
      const t = x.media_type || seeds[i].type, k = t + ':' + x.id;
      sc.set(k, (sc.get(k) || 0) + (tasteOf(seeds[i]) || 3) * (1 - pos / 25) + (x.vote_average || 0) / 20);
      if (!why.has(k)) why.set(k, seeds[i].data.title); if (!info.has(k)) info.set(k, { ...x, media_type: t });
    }));
    recs.slice(seeds.length).forEach((j, i) => j.results.slice(0, 20).forEach(x => { const k = (x.media_type || disliked[i].type) + ':' + x.id; if (sc.has(k)) sc.set(k, sc.get(k) - 3); }));
    const rec = pick([...sc].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k]) => info.get(k)));
    const stv = pick(svcTv.results, 'tv').slice(0, 20), smv = pick(svcMv.results, 'movie').slice(0, 20);
    const tr = pick(trend.results);
    const recTile = x => { const w = why.get(kShow(x.type, x.tmdb_id)); return tile(x).replace('</button>', w ? `<span class="why">Car tu as aimé ${esc(w)}</span></button>` : '</button>'); };
    box.innerHTML = `${rec.length ? `<h3>Pour toi <small>${byNotes ? 'd’après tes notes' : `d’après ${esc(seeds.map(s => s.data.title).slice(0, 2).join(', '))}${seeds.length > 2 ? '…' : ''}`}</small></h3><div class="shelf">${rec.slice(0, 24).map(byNotes ? recTile : tile).join('')}</div>` : ''}
      ${!byNotes && rows().length ? '<p class="mut">Note des séries, des films ou des épisodes (4 ou 5 étoiles) pour des suggestions faites pour toi.</p>' : ''}
      ${stv.length ? `<h3>Séries sur tes plateformes</h3><div class="shelf">${stv.map(tile).join('')}</div>` : ''}
      ${smv.length ? `<h3>Films sur tes plateformes</h3><div class="shelf">${smv.map(tile).join('')}</div>` : ''}
      ${!pv ? '<p class="mut" style="margin-top:20px">Choisis tes abonnements dans Profil pour voir ce qui est disponible chez toi.</p>' : ''}
      <h3>Tendances de la semaine</h3><div class="grid">${tr.map(tile).join('')}</div>`;
  } catch (e) { if (seq === dSeq) box.innerHTML = `<p class="mut">${/401/.test(e.message) ? 'Ta clé TMDB est refusée : vérifie-la dans Profil.' : 'TMDB ne répond pas. Vérifie ta connexion.'}</p>`; }
}

/* goût pour un titre (1 à 5) : ma note, sinon la moyenne de mes notes d'épisodes (2 au moins), sinon favori = 4,5 */
function tasteOf(r) {
  if (r.rating) return r.rating;
  if (r.type === 'tv') { let n = 0, t = 0; for (const [k, m] of S.epMeta) if (m.r && k.startsWith(r.tmdb_id + ':')) { n++; t += m.r; } if (n >= 2) return t / n; }
  return r.fav ? 4.5 : 0;
}

/* ---------- profil : stats, bilan, historique, réglages */
function history() {
  const ev = [];
  for (const [id, m] of S.eps) { const r = S.shows.get(kShow('tv', id)); if (!r) continue; for (const [k, w] of m) { const [s, e] = k.split(':').map(Number); ev.push({ w, r, s, e, label: SE(s, e), meta: S.epMeta.get(kEp(id, s, e)) }); } }
  for (const r of rows()) if (r.type === 'movie' && r.watched_at) ev.push({ w: r.watched_at, r, label: 'Film' });
  return ev.sort((a, b) => a.w < b.w ? 1 : -1);
}
async function yearImage(y) { // bilan de l'année en image (à partager)
  const ye = history().filter(x => new Date(x.w).getFullYear() === y);
  const min = ye.reduce((a, x) => a + minutesOf(x), 0), eps = ye.filter(x => x.r.type === 'tv'), mv = ye.filter(x => x.r.type === 'movie');
  const byShow = new Map(); for (const x of eps) byShow.set(x.r.data.title, (byShow.get(x.r.data.title) || 0) + 1);
  const top = [...byShow].sort((a, b) => b[1] - a[1]).slice(0, 5), ip = S.settings.iptv_stats?.[y];
  const c = document.createElement('canvas'); c.width = 1080; c.height = 1350; const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 1080, 1350); gr.addColorStop(0, '#3a1530'); gr.addColorStop(1, '#121016'); g.fillStyle = gr; g.fillRect(0, 0, 1080, 1350);
  try { await document.fonts?.ready; } catch { }
  g.fillStyle = '#fff'; g.font = '64px Anton, Impact, sans-serif'; g.fillText(`MON ANNÉE ${y}`, 80, 160);
  g.fillStyle = '#ff4d5e'; g.font = '36px Anton, Impact, sans-serif'; g.fillText('GÉNÉRIQUE.', 80, 215);
  const big = (v, l, yy) => { g.fillStyle = '#fff'; g.font = '120px Anton, Impact, sans-serif'; g.fillText(v, 80, yy); g.fillStyle = '#c9c0d6'; g.font = '500 36px Archivo, sans-serif'; g.fillText(l, 80, yy + 50); };
  big(dur(min), 'devant l’écran', 390); big(String(eps.length), 'épisodes', 600); big(String(mv.length), 'films', 810);
  if (ip?.hours) { g.fillStyle = '#f5b301'; g.font = '600 38px Archivo, sans-serif'; g.fillText(`+ ${Math.round(ip.hours)} h de télé sur le lecteur IPTV`, 80, 920); }
  if (top.length) { g.fillStyle = '#fff'; g.font = '44px Anton, Impact, sans-serif'; g.fillText('MES SÉRIES DE L’ANNÉE', 80, 1010); }
  g.font = '500 38px Archivo, sans-serif';
  top.forEach(([t, n], i) => { g.fillStyle = '#eee8f4'; g.fillText(`${i + 1}. ${t.length > 32 ? t.slice(0, 31) + '…' : t}`, 80, 1075 + i * 52); g.fillStyle = '#a59eb0'; g.textAlign = 'right'; g.fillText(String(n), 1000, 1075 + i * 52); g.textAlign = 'left'; });
  const blob = await new Promise(ok => c.toBlob(ok, 'image/png'));
  const file = new File([blob], `generique-${y}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: `Mon année ${y}` }); return; } catch { } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function goalsPanel() {
  const y = new Date().getFullYear(), g = S.settings.goals?.[y] || {}, ye = history().filter(x => new Date(x.w).getFullYear() === y);
  const have = { films: ye.filter(x => x.r.type === 'movie').length, episodes: ye.filter(x => x.r.type === 'tv').length, series: rows().filter(r => r.type === 'tv' && ['done', 'uptodate'].includes(status(r)) && new Date(r.last_at || 0).getFullYear() === y).length };
  const L = [['films', 'films'], ['episodes', 'épisodes'], ['series', 'séries finies']];
  return `<div class="panel"><h4>Mes défis ${y}</h4>${L.some(([k]) => g[k]) ? L.filter(([k]) => g[k]).map(([k, l]) => `<div class="goal"><span>${have[k]} / ${g[k]} ${l}${have[k] >= g[k] ? ' · réussi ✓' : ''}</span><div class="bar"><i style="width:${Math.min(100, Math.round(100 * have[k] / g[k]))}%"></i></div></div>`).join('') : '<p class="mut">Fixe-toi un objectif pour l’année : un nombre de films, d’épisodes ou de séries à finir.</p>'}
   <form class="row2" id="fgoal" style="margin:12px 0 0">${L.map(([k, l]) => `<input class="field" type="number" min="0" max="9999" name="${k}" placeholder="${l}" value="${g[k] || ''}" aria-label="Objectif : ${l}">`).join('')}<button class="sec">Enregistrer</button></form></div>`;
}
const minutesOf = x => x.r.type === 'tv' ? (x.r.data.runtime || 40) : (x.r.data.runtime || 110);
function yearRecap(ev, y) {
  const ye = ev.filter(x => new Date(x.w).getFullYear() === y);
  if (!ye.length) return '<p class="mut">Rien de coché cette année-là.</p>';
  const min = ye.reduce((a, x) => a + minutesOf(x), 0), eps = ye.filter(x => x.r.type === 'tv'), mv = ye.filter(x => x.r.type === 'movie');
  const byShow = new Map(); for (const x of eps) byShow.set(x.r, (byShow.get(x.r) || 0) + 1);
  const top = [...byShow].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const byDay = new Map(); for (const x of ye) { const k = localDay(new Date(x.w)); byDay.set(k, (byDay.get(k) || 0) + 1); }
  const best = [...byDay].sort((a, b) => b[1] - a[1])[0];
  const days = [...byDay.keys()].sort(); let streak = 1, cur = 1;
  for (let i = 1; i < days.length; i++) { cur = daysFrom(days[i]) - daysFrom(days[i - 1]) === 1 ? cur + 1 : 1; streak = Math.max(streak, cur); }
  const byMonth = new Array(12).fill(0); for (const x of ye) byMonth[new Date(x.w).getMonth()]++;
  const bm = byMonth.indexOf(Math.max(...byMonth));
  const g = {}; for (const x of ye) for (const n of (x.r.data.genres || []).slice(0, 2)) g[n] = (g[n] || 0) + 1;
  const tg = Object.entries(g).sort((a, b) => b[1] - a[1])[0];
  return `<div class="recap">
   <div class="rc big"><b>${dur(min)}</b><span>devant l’écran en ${y}, soit ${(min / 1440).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} jour${min / 1440 >= 2 ? 's' : ''}</span></div>
   <div class="rc"><b>${eps.length}</b><span>épisodes</span></div><div class="rc"><b>${mv.length}</b><span>films</span></div>
   <div class="rc"><b>${best ? best[1] : 0}</b><span>record en un jour (${best ? fmt(best[0], { day: 'numeric', month: 'long' }) : ''})</span></div>
   <div class="rc"><b>${streak} j</b><span>plus longue série de jours d’affilée</span></div>
   <div class="rc"><b>${(m => m[0].toUpperCase() + m.slice(1))(new Date(y, bm, 1).toLocaleDateString('fr-FR', { month: 'long' }))}</b><span>ton mois le plus chargé</span></div>
   ${tg ? `<div class="rc"><b>${esc(tg[0])}</b><span>ton genre de l’année</span></div>` : ''}
   ${(ip => ip?.hours ? `<div class="rc"><b>${Math.round(ip.hours)} h</b><span>sur le lecteur IPTV${ip.channel ? ` (surtout ${esc(ip.channel)})` : ''}</span></div>` : '')(S.settings.iptv_stats?.[y])}
  </div>${top.length ? `<h4 style="margin:18px 0 10px">Tes séries de l’année</h4><div class="shelf">${top.map(([r, n], i) => card(r, `${i + 1}. ${plural(n, 'épisode')}`)).join('')}</div>` : ''}`;
}
let provList = null;
async function providerChooser() {
  const box = $('#provs'); if (!box) return;
  try {
    if (!provList) { const [a, b] = await Promise.all([tm('/watch/providers/tv', { watch_region: 'FR' }), tm('/watch/providers/movie', { watch_region: 'FR' })]); const m = new Map(); for (const p of [...a.results, ...b.results]) if (!m.has(p.provider_id)) m.set(p.provider_id, p); provList = [...m.values()].sort((x, y) => (x.display_priorities?.FR ?? 99) - (y.display_priorities?.FR ?? 99)).slice(0, 40); }
    box.innerHTML = provList.map(p => `<button class="pchip" data-act="prov" data-id="${p.provider_id}" aria-pressed="${S.settings.providers.includes(p.provider_id)}">${p.logo_path ? `<img src="${IMG}w92${esc(p.logo_path)}" alt="">` : ''}${esc(p.provider_name)}</button>`).join('');
  } catch { box.innerHTML = '<p class="mut">Liste indisponible (clé TMDB ?)</p>'; }
}
async function pushPanel() {
  const box = $('#pushp'); if (!box) return;
  const st = await Push.state();
  const msg = { off: '', install: 'Sur iPhone et iPad, ajoute d’abord l’app à l’écran d’accueil (Safari › Partager › Sur l’écran d’accueil), puis ouvre-la depuis l’icône et reviens ici.', unsupported: 'Ce navigateur ne gère pas les notifications.', denied: 'Les notifications sont bloquées pour ce site dans les réglages de l’appareil.', ready: 'Reçois une notification quand un nouvel épisode d’une série de ta liste sort (vérifié 4 fois par jour). À activer sur chaque appareil.', on: 'Activées sur cet appareil.' }[st];
  box.innerHTML = `<p class="mut">${msg}</p><div class="acts" style="margin-bottom:0">${st === 'ready' ? '<button class="pri" data-act="pushon">Activer sur cet appareil</button>' : ''}${st === 'on' ? '<button class="sec" data-act="pushtest">Envoyer un test</button><button class="ghost" data-act="pushoff">Désactiver ici</button>' : ''}</div>
  ${S.v5 ? `<label class="chk2"><input type="checkbox" data-set="status_alerts" ${S.settings.status_alerts ? 'checked' : ''}> Série annulée, terminée, ou nouvelle saison annoncée</label><label class="chk2"><input type="checkbox" data-set="digest" ${S.settings.digest ? 'checked' : ''}> Résumé de ma semaine le dimanche</label><p class="mut" style="margin-top:8px">Le lecteur IPTV peut aussi te prévenir ici : enregistrement raté, disque plein, match qui commence, temps d’écran des enfants écoulé.</p>` : ''}`;
}
function vProfile(out) {
  const L = rows(), tv = L.filter(r => r.type === 'tv'), mv = L.filter(r => r.type === 'movie' && r.watched_at);
  const ev = history(), epsN = ev.length - mv.length;
  const min = ev.reduce((a, x) => a + minutesOf(x), 0);
  const d = Math.floor(min / 1440), h = Math.floor(min % 1440 / 60);
  const now = new Date(), months = [];
  for (let i = 11; i >= 0; i--) { const dt = new Date(now.getFullYear(), now.getMonth() - i, 1); months.push({ k: `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}`, l: dt.toLocaleDateString('fr-FR', { month: 'narrow' }), n: 0 }); }
  const mi = new Map(months.map(m => [m.k, m]));
  for (const x of ev) { const dt = new Date(x.w); const m = mi.get(`${dt.getFullYear()}-${pad(dt.getMonth() + 1)}`); if (m) m.n++; }
  const mmax = Math.max(1, ...months.map(m => m.n)), cur = months[11];
  const g = {}; for (const r of L) { if (r.type === 'tv' ? !seenCount(r) : !r.watched_at) continue; for (const x of (r.data.genres || []).slice(0, 2)) g[x] = (g[x] || 0) + 1; }
  const gs = Object.entries(g).sort((a, b) => b[1] - a[1]).slice(0, 8), gm = gs[0]?.[1] || 1;
  const years = [...new Set(ev.map(x => new Date(x.w).getFullYear()))].sort((a, b) => b - a); if (!years.includes(S.ui.year) && years.length) S.ui.year = years[0];
  const byDay = new Map(); for (const x of ev.slice(0, S.ui.hist)) { const k = localDay(new Date(x.w)); (byDay.get(k) || byDay.set(k, []).get(k)).push(x); }
  const left = tv.filter(r => status(r) === 'watching').reduce((a, r) => a + remaining(r), 0);
  out.innerHTML = `<h2 class="v">Profil</h2><p class="sub">${cloud() ? `Connecté : ${esc(S.user.email)} · synchronisé sur tous tes appareils` : 'Mode sans compte : ta liste reste sur cet appareil'}</p>
  <div class="stats"><div class="stat big"><b>${d ? d + ' j ' : ''}${h} h</b><span>passées devant l’écran</span></div>
   <div class="stat"><b>${epsN}</b><span>épisodes vus</span></div><div class="stat"><b>${mv.length}</b><span>films vus</span></div>
   <div class="stat"><b>${cur.n}</b><span>vus en ${new Date().toLocaleDateString('fr-FR', { month: 'long' })}</span></div>
   <div class="stat"><b>${dur(left)}</b><span>pour rattraper tes séries en cours</span></div></div>
  ${cloud() && S.v5 ? '<h3>Mes écrans <small>lecteur IPTV</small></h3><div class="panel" id="screens"><span class="spin"></span></div>' : ''}
  ${years.length ? `<h3>Mon année <select class="field" id="yr" aria-label="Année" style="min-height:40px;font:500 16px Archivo,sans-serif">${years.map(y => `<option ${y === S.ui.year ? 'selected' : ''}>${y}</option>`).join('')}</select><button class="sec" data-act="yearimg" style="margin-left:auto">Créer l’image</button></h3>${yearRecap(ev, S.ui.year)}` : ''}
  ${!cloud() || S.v5 ? goalsPanel() : ''}
  <h3>12 derniers mois <small>épisodes et films</small></h3>
  <div class="months">${months.map(m => `<div><s style="height:${100 * m.n / mmax}%">${m.n ? `<em>${m.n}</em>` : ''}</s>${esc(m.l)}</div>`).join('')}</div>
  <h3>Genres préférés</h3>${gs.length ? `<div class="gen">${gs.map(([k, n]) => `<div><span>${esc(k)}</span><s style="width:${Math.max(4, 100 * n / gm)}%"></s><em>${n}</em></div>`).join('')}</div>` : '<p class="mut">Coche des épisodes ou des films pour voir tes genres.</p>'}
  <h3>Historique</h3>${ev.length ? `<div class="hist">${[...byDay].map(([k, xs]) => `<h4>${k === localDay() ? 'Aujourd’hui' : fmt(k, { weekday: 'long', day: 'numeric', month: 'long' })}</h4>${xs.map(x => `<button class="ev" data-act="open" data-type="${x.r.type}" data-id="${x.r.tmdb_id}">${poster(x.r, { size: 'w92', badges: false })}<div><b>${esc(x.r.data.title)}</b><span>${esc(x.label)}${x.meta?.r ? ' · ' + '★'.repeat(x.meta.r) : ''}${x.meta?.n ? ' · « ' + esc(x.meta.n.slice(0, 80)) + (x.meta.n.length > 80 ? '…' : '') + ' »' : ''}</span></div><time>${new Date(x.w).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</time></button>`).join('')}`).join('')}</div>${ev.length > S.ui.hist ? '<div class="acts"><button class="sec" data-act="morehist">Voir plus</button></div>' : ''}` : '<p class="mut">Rien pour l’instant.</p>'}
  <h3>Réglages</h3>
  <div class="panel"><h4>Clé TMDB</h4><p class="mut">Gratuite : crée un compte sur themoviedb.org, puis Paramètres › API. Colle la « clé API » ou le « jeton d’accès en lecture ».${cloud() ? ' Elle est enregistrée avec ton compte : à faire une seule fois.' : ''}</p>
   <form id="fkey" class="row2" style="margin:0"><input class="field" id="key" type="password" autocomplete="off" placeholder="${S.settings.tmdb_key ? 'Clé enregistrée (colle une nouvelle clé pour la remplacer)' : 'Clé API TMDB'}"><button class="pri">Enregistrer</button></form>
   <p class="mut" style="margin:8px 0 0"><a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener">Ouvrir la page des clés TMDB</a></p>
   ${!S.settings.tmdb_key && S.tmdbShared ? '<p class="mut" style="margin:8px 0 0">Tu utilises la clé partagée par un proche : rien à faire.</p>' : ''}
   ${cloud() && S.v5 && S.settings.tmdb_key ? `<label class="chk2"><input type="checkbox" data-act2="tshare" ${S.tmdbShared ? 'checked' : ''}> Partager ma clé avec les proches que j’invite (ils n’ont pas à en créer une)</label>` : ''}</div>
  ${hasTmdb() ? '<div class="panel"><h4>Mes abonnements</h4><p class="mut">Coche tes plateformes : elles ressortent sur les fiches, dans le filtre « Sur mes abonnements » et dans Découvrir.</p><div class="pchips" id="provs"><span class="spin"></span></div></div>' : ''}
  ${cloud() ? '<div class="panel"><h4>Notifications</h4><div id="pushp"><span class="spin"></span></div></div>' : ''}
  <div class="panel"><h4>Confort</h4><label class="chk2"><input type="checkbox" data-local="nospoil" ${noSpoil() ? 'checked' : ''}> Sans spoiler : titres et images des épisodes pas encore vus cachés</label>
   ${S.v5 ? `<label class="chk2"><input type="checkbox" data-set="share_ratings" ${S.settings.share_ratings ? 'checked' : ''}> Mes notes et avis visibles des proches avec qui je partage une liste</label><form class="row2" id="fname" style="margin:10px 0 0"><input class="field" id="dname" maxlength="30" placeholder="Mon prénom (vu par mes proches)" value="${esc(S.settings.display_name)}"><button class="sec">Enregistrer</button></form>` : ''}</div>
  ${cloud() && S.v5 ? `<div class="panel"><h4>Inviter un proche</h4><p class="mut">Crée son compte et un lien de connexion à lui envoyer (SMS, WhatsApp…). Il pourra ensuite rejoindre tes listes partagées.</p><form class="row2" id="finv" style="margin:0"><input class="field" id="invm" type="email" placeholder="Son email" required><button class="pri">Créer le lien</button></form>${S.ui.inv ? `<div class="kv"><code>${esc(S.ui.inv)}</code><button class="sec" data-act="copy" data-v="${esc(S.ui.inv)}">Copier</button></div>${navigator.share ? '<div class="acts"><button class="sec" data-act="invshare">Partager le lien</button></div>' : ''}<p class="mut" style="margin:6px 0 0">Le lien ne sert qu’une fois.</p>` : ''}</div>
  <div class="panel"><h4>Rapports du lecteur IPTV</h4><p class="mut">Ce que le lecteur envoie quand quelque chose se passe mal (ou quand tu le demandes dans ses Diagnostics).</p><div id="reps"><span class="spin"></span></div></div>` : ''}
  ${cloud() ? `<div class="panel"><h4>Lecteur IPTV</h4><p class="mut">Pour que le lecteur IPTV coche tout seul les épisodes que tu regardes, colle ces trois valeurs dans ses réglages (Réglages › Avancé › Suivi des séries), sur un seul appareil : les autres les reçoivent par la synchro. Garde le jeton pour toi : il permet de lire ta liste et d’y cocher des épisodes.</p>
   <p class="mut">${S.iptvSeen ? `Dernier passage du lecteur : ${esc(new Date(S.iptvSeen).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }))} · ${plural(S.avail.size, 'titre')} de ta liste trouvé${S.avail.size > 1 ? 's' : ''} dans son catalogue.` : 'Le lecteur ne s’est pas encore connecté.'}</p>
   ${[['Adresse', CONFIG.supabaseUrl], ['Clé publique', CONFIG.supabaseAnonKey], ['Jeton', S.settings.sync_token]].map(([l, v]) => `<div class="mut" style="margin-top:10px">${l}</div><div class="kv"><code>${esc(v)}</code><button class="sec" data-act="copy" data-v="${esc(v)}">Copier</button></div>`).join('')}
   <div class="acts"><button class="ghost danger" data-act="regen">Changer le jeton</button></div></div>` : ''}
  <div class="panel"><h4>Importer</h4><p class="mut">Accepte : TV Time (CSV de ta demande de données, celui des épisodes vus), Letterboxd (watched, ratings, diary ou watchlist en CSV), IMDb (export de tes notes ou de ta liste en CSV), Trakt (JSON : watched-movies, watched-shows, history), une sauvegarde de Générique, ou celle de la première version sur Claude. Les titres sont retrouvés sur TMDB.</p>
   <label class="sec" style="cursor:pointer;min-height:44px">Choisir des fichiers<input id="imp" type="file" accept=".csv,.json,.txt,text/csv,application/json" multiple hidden></label>
   <details style="margin-top:12px"><summary class="mut" style="cursor:pointer">Coller une sauvegarde de la première version</summary><textarea class="field" id="impt" style="margin-top:8px"></textarea><div class="acts"><button class="sec" data-act="importtext">Importer le texte</button></div></details>
   <p class="mut" id="impst" style="margin-top:10px" role="status">${esc(S.ui.imp || '')}</p></div>
  <div class="panel"><h4>Sauvegarde</h4><p class="mut">Télécharge toute ta liste (séries, épisodes vus, notes) dans un fichier.</p><button class="sec" data-act="export">Télécharger ma sauvegarde</button></div>
  <div class="acts">${cloud() ? '<button class="ghost" data-act="logout">Se déconnecter</button>' : (CONFIG.supabaseUrl ? '<button class="sec" data-act="login">Se connecter pour synchroniser</button>' : '<span class="mut">Synchronisation entre appareils : renseigne Supabase dans config.js (voir le guide).</span>')}</div>
  <p class="mut" style="margin-top:28px">Données et images : <a href="https://www.themoviedb.org" target="_blank" rel="noopener">TMDB</a>. Disponibilités des plateformes : JustWatch, via TMDB. Ce produit utilise l’API TMDB mais n’est ni approuvé ni certifié par TMDB.</p>`;
  $('#fkey').onsubmit = async e => {
    e.preventDefault(); const v = $('#key').value.trim(); if (!v) return;
    S.settings.tmdb_key = v; tmCache.clear();
    try { await tm('/configuration'); } catch (err) { toast(/401/.test(err.message) ? 'TMDB refuse cette clé' : 'Impossible de vérifier la clé'); return; }
    try { await B.saveSettings({ tmdb_key: v }); } catch (err) { fail(err); }
    toast('Clé TMDB enregistrée'); render(); refreshStale();
  };
  $('#imp').onchange = e => importFiles([...e.target.files]);
  const yr = $('#yr'); if (yr) yr.onchange = () => { S.ui.year = +yr.value; render(); };
  const fg = $('#fgoal'); if (fg) fg.onsubmit = async e => {
    e.preventDefault(); const y = new Date().getFullYear(), v = Object.fromEntries([...new FormData(fg)].map(([k, x]) => [k, Math.max(0, Math.round(+x) || 0)]).filter(([, x]) => x));
    S.settings.goals = { ...(S.settings.goals || {}), [y]: v };
    try { await B.saveSettings({ goals: S.settings.goals }); toast('Défis enregistrés'); } catch (err) { fail(err); } render();
  };
  const fn = $('#fname'); if (fn) fn.onsubmit = async e => { e.preventDefault(); S.settings.display_name = $('#dname').value.trim(); try { await B.saveSettings({ display_name: S.settings.display_name }); toast('Prénom enregistré'); } catch (err) { fail(err); } };
  const fi = $('#finv'); if (fi) fi.onsubmit = async e => {
    e.preventDefault(); const email = $('#invm').value.trim(); if (!email) return;
    const { data, error } = await Cloud.sb.functions.invoke('gen-invite', { body: { email, redirect: location.origin + location.pathname } });
    if (error || !data?.link) { let m = ''; try { m = (await error?.context?.json())?.error || ''; } catch { } toast(m || (error?.context?.status === 404 ? 'Invitations pas encore activées (fonction gen-invite à déployer)' : 'Lien impossible à créer')); return; }
    S.ui.inv = data.link; render();
  };
  providerChooser(); pushPanel(); screens(); if (cloud() && S.v5) reportsPanel();
}

/* ================================================================ fiche (titre ou personne) */
function pushOpen(o) { if (S.ui.open) S.ui.back.push({ ...S.ui.open, y: $('#sheet').scrollTop }); S.ui.open = o; }
async function openDetail(type, id, fromSheet) {
  id = +id;
  if (!fromSheet) S.ui.back = [];
  pushOpen({ kind: 'title', type, id, tmp: null }); if (!fromSheet) S.ui.back = [];
  S.ui.openSeasons = new Set(); S.ui.confirmDel = false; S.ui.epEdit = null; S.ui.trailer = false; S.ui.redate = null; S.ui.tvpick = null;
  const r = S.shows.get(kShow(type, id));
  if (!r) {
    S.ui.open.tmp = rowIn({ type, tmdb_id: id, data: { title: '' } });
    renderSheet(true);
    try { S.ui.open.tmp.data = await fetchFull(type, id); } catch { toast('TMDB ne répond pas'); }
  } else if (type === 'tv') { const n = nextUp(r); if (n) S.ui.openSeasons.add(n.s); }
  if (S.ui.open?.id === id) renderSheet(true);
  for (const s of S.ui.openSeasons) loadSeason(id, s);
  loadExtras(type, id).then(() => { if (S.ui.open?.id === id && S.ui.open.kind === 'title') renderSheet(); }).catch(() => { });
}
async function openPerson(id) {
  pushOpen({ kind: 'person', id: +id, p: null }); renderSheet(true);
  try {
    const j = await tm(`/person/${id}`, { append_to_response: 'combined_credits' });
    let bio = j.biography; if (!bio) { try { bio = (await tm(`/person/${id}`, { language: 'en-US' })).biography; } catch { } }
    const seen = new Set();
    const credits = (j.combined_credits?.cast || []).filter(c => (c.media_type === 'tv' || c.media_type === 'movie') && !seen.has(c.media_type + c.id) && seen.add(c.media_type + c.id) && !(c.genre_ids || []).includes(10767))
      .sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0)).slice(0, 36);
    const seen2 = new Set(), mine = (j.combined_credits?.cast || []).concat(j.combined_credits?.crew || []).filter(c => (c.media_type === 'tv' || c.media_type === 'movie') && !seen2.has(c.media_type + c.id) && seen2.add(c.media_type + c.id))
      .map(c => S.shows.get(kShow(c.media_type, c.id))).filter(r => r && (r.type === 'movie' ? r.watched_at : seenCount(r) > 0));
    if (S.ui.open?.kind === 'person' && S.ui.open.id === +id) { S.ui.open.p = { name: j.name, photo: j.profile_path, born: j.birthday, place: j.place_of_birth, died: j.deathday, bio: bio || '', credits, mine }; renderSheet(); }
  } catch { toast('TMDB ne répond pas'); }
}
function goBack() { const o = S.ui.back.pop(); if (!o) return closeSheet(); S.ui.open = o; S.ui.openSeasons = new Set(); S.ui.epEdit = null; S.ui.trailer = false; renderSheet(); $('#sheet').scrollTop = o.y || 0; }
function closeSheet() { S.ui.open = null; S.ui.back = []; $('#ov').classList.remove('open'); document.documentElement.style.overflow = ''; }
async function loadSeason(id, n) {
  const k = id + ':' + n; if (S.seasonCache.has(k)) return;
  S.seasonCache.set(k, 'loading');
  try { const j = await tm(`/tv/${id}/season/${n}`); S.seasonCache.set(k, j.episodes || []); } catch { S.seasonCache.set(k, 'err'); setTimeout(() => S.seasonCache.get(k) === 'err' && S.seasonCache.delete(k), 30e3); } // pas de nouvel essai tout de suite (sinon boucle)
  if (S.ui.open?.id === id) renderSheet();
}
const castTile = c => `<button class="ct" data-act="person" data-id="${c.id}"><span class="ph">${c.p ? `<img loading="lazy" src="${IMG}w185${esc(c.p)}" alt="">` : esc((c.n || '?')[0])}</span><b>${esc(c.n)}</b><small>${esc(c.ch)}</small></button>`;
function sheetTop(title) { return `<div class="sbar">${S.ui.back.length ? `<button class="close" style="right:auto;left:12px" data-act="back" aria-label="Retour">${ic.back}</button>` : ''}<button class="close" data-act="close" aria-label="Fermer">${ic.x}</button></div>`; }
function renderSheet(first) {
  const o = S.ui.open; if (!o) return;
  const sh = $('#sheet'), y = sh.scrollTop;
  if (o.kind === 'person') renderPerson(sh, o); else renderTitle(sh, o);
  $('#ov').classList.add('open'); document.documentElement.style.overflow = 'hidden';
  sh.scrollTop = first ? 0 : y;
}
function renderPerson(sh, o) {
  const p = o.p;
  sh.innerHTML = `${sheetTop()}<div class="db" style="padding-top:calc(70px + env(safe-area-inset-top))">${!p ? '<p class="mut"><span class="spin"></span> Chargement…</p>' : `
   <div class="pers"><span class="ph big">${p.photo ? `<img src="${IMG}w342${esc(p.photo)}" alt="">` : ''}</span><div><h2>${esc(p.name)}</h2><p class="mut">${[p.born ? `Né·e le ${fmt(p.born, { day: 'numeric', month: 'long', year: 'numeric' })}` : '', p.place, p.died ? `mort·e le ${fmt(p.died, { day: 'numeric', month: 'long', year: 'numeric' })}` : ''].filter(Boolean).map(esc).join(' · ')}</p></div></div>
   ${p.bio ? `<details class="bio"><summary>${esc(p.bio.slice(0, 260))}${p.bio.length > 260 ? '… <u>Lire plus</u>' : ''}</summary>${p.bio.length > 260 ? `<p>${esc(p.bio)}</p>` : ''}</details>` : ''}
   ${p.mine?.length ? `<h3>Déjà vu${p.mine.length > 1 ? 's' : ''} <small>${p.mine.length} titre${p.mine.length > 1 ? 's' : ''} de ta liste</small></h3><div class="shelf">${p.mine.map(r => card(r)).join('')}</div>` : ''}
   <h3>Filmographie <small>les plus connus</small></h3><div class="grid">${p.credits.map(c => { const x = fromSearch(c); const r = S.shows.get(kShow(x.type, x.tmdb_id)) || x; return card(r, [x.type === 'tv' ? 'Série' : 'Film', x.data.year, c.character].filter(Boolean).join(' · ')); }).join('')}</div>`}</div>`;
}
function renderTitle(sh, o) {
  const r = S.shows.get(kShow(o.type, o.id)) || o.tmp, inList = S.shows.has(kShow(o.type, o.id)), d = r.data, tv = o.type === 'tv';
  const st = inList ? status(r) : '', rw = inList && tv && !!r.rewatch, n = tv && inList ? (rw ? rwNext(r) : nextUp(r)) : null, x = S.extras.get(kShow(o.type, o.id));
  const meta = [tv ? 'Série' : 'Film', d.year, (d.genres || []).slice(0, 2).join(', '), d.network, d.runtime ? (tv ? `${d.runtime} min / ép.` : dur(d.runtime)) : '', tv ? TVST[d.status] : ''].filter(Boolean);
  const lists = [...new Set(rows().flatMap(z => z.lists))].sort((a, b) => a.localeCompare(b, 'fr'));
  const prov = x?.prov || d.prov;
  const seasonsHtml = !tv ? '' : (d.seasons || []).map(se => {
    const airedN = (aired(d).find(a => a[0] === se.n) || [0, 0])[1];
    let c = 0; for (let e = 1; e <= airedN; e++) if (isSeen(o.id, se.n, e)) c++;
    const open = S.ui.openSeasons.has(se.n), eps = S.seasonCache.get(o.id + ':' + se.n);
    const list = Array.isArray(eps) ? eps : Array.from({ length: se.count }, (_, i) => ({ episode_number: i + 1 }));
    return `<details class="season" data-s="${se.n}" ${open ? 'open' : ''}><summary><b>Saison ${se.n}</b><span class="mut">${c}/${airedN}${se.count > airedN ? ` · ${se.count - airedN} à venir` : ''}</span>${inList && airedN ? `<button class="sec" data-act="season" data-s="${se.n}">${c >= airedN ? 'Tout décocher' : 'Saison vue'}</button>` : ''}</summary>
    ${open ? `<div class="eps">${eps === 'loading' ? '<p class="mut"><span class="spin"></span></p>' : ''}${list.map(ep => {
      const e = ep.episode_number, ok = e <= airedN, on = isSeen(o.id, se.n, e), k = kEp(o.id, se.n, e), mt = S.epMeta.get(k) || {}, edit = S.ui.epEdit === k, hide = noSpoil() && !on, w = S.eps.get(o.id)?.get(se.n + ':' + e);
      return `<div class="epr"><div class="st ${hide ? 'spoil' : ''}">${ep.still_path ? `<img loading="lazy" src="${IMG}w300${esc(ep.still_path)}" alt="">` : ''}</div><div><b>${e}. ${esc(hide ? 'Épisode ' + e : (ep.name || 'Épisode ' + e))}</b><span>${ep.air_date ? (ok ? fmt(ep.air_date, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Sortie le ' + fmt(ep.air_date, { day: 'numeric', month: 'long' })) : ''}${ep.runtime ? ` · ${ep.runtime} min` : ''}</span>
        ${on && (mt.r || mt.n) && !edit ? `<span class="epn">${mt.r ? '<i>' + '★'.repeat(mt.r) + '</i> ' : ''}${esc(mt.n || '')}</span>` : ''}
        ${inList && ok && !on ? `<br><button class="upto" data-act="upto" data-s="${se.n}" data-e="${e}">Vu jusqu’ici</button>` : ''}${on && !edit ? `<br><button class="upto" data-act="epedit" data-k="${k}">${mt.r || mt.n ? 'Modifier ma note' : 'Noter cet épisode'}</button> <button class="upto" data-act="redate" data-k="${k}">Vu le ${esc(fmt(w, { day: 'numeric', month: 'short', year: 'numeric' }))}</button>` : ''}${S.ui.redate === k ? redateForm(w) : ''}</div>
      ${inList ? `<button class="chk ${on ? 'on' : ''}" data-act="ep" data-s="${se.n}" data-e="${e}" aria-pressed="${on}" aria-label="Épisode ${e} vu" ${ok ? '' : 'disabled'}>${ic.check}</button>` : '<span></span>'}</div>
      ${edit ? `<form class="epform" data-k="${k}"><div class="stars" role="group" aria-label="Note de l’épisode">${[1, 2, 3, 4, 5].map(i => `<button type="button" data-act="eprate" data-n="${i}" class="${(mt.r || 0) >= i ? 'on' : ''}" aria-label="${i} sur 5">★</button>`).join('')}</div><textarea class="field" placeholder="Ton avis sur cet épisode…" maxlength="1000">${esc(mt.n || '')}</textarea><div class="acts" style="margin:8px 0 0"><button class="pri">Enregistrer</button><button type="button" class="ghost" data-act="epcancel">Annuler</button></div></form>` : ''}`;
    }).join('')}</div>` : ''}</details>`;
  }).join('');
  const sharedChips = cloud() && S.shared.length ? `<h3 style="margin-top:20px">Listes partagées</h3><div class="lists">${S.shared.map(l => `<button class="chip" data-act="tshared" data-l="${esc(l.id)}" aria-pressed="${l.items.some(i => i.type === o.type && i.tmdb_id === o.id)}">${esc(l.name)}</button>`).join('')}</div>` : '';
  sh.innerHTML = `${sheetTop()}
  <div class="hero">${S.ui.trailer && x?.trailer ? `<iframe src="https://www.youtube-nocookie.com/embed/${esc(x.trailer.key)}?autoplay=1&rel=0&playsinline=1" title="Bande-annonce" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>` : d.backdrop ? `<img src="${IMG}w1280${esc(d.backdrop)}" alt="">` : ''}</div>
  <div class="dh ${S.ui.trailer ? 'tr' : ''}">${poster(r, { size: 'w342' })}<div><h2>${esc(d.title || '…')}</h2><p class="mut" style="margin:6px 0 0">${esc(meta.join(' · '))}</p></div></div>
  <div class="db">
   <div class="acts">${cloud() && onIptv(r) && S.devices.some(online) ? `<button class="sec" data-act="tvplay">${ic.play} Regarder sur la TV</button>` : ''}${!inList ? `<button class="pri" data-act="add">${ic.plus} Ajouter à ma liste</button>${!tv ? '<button class="sec" data-act="addseen">Déjà vu</button>' : ''}` :
      tv ? `${n ? `<button class="pri" data-act="nextd">${ic.check} ${rw ? 'Revu' : 'Vu'} ${SE(n.s, n.e)}</button>` : `<span class="sec" style="cursor:default">${esc(STL[st])}</span>`}${rw ? '<button class="sec" data-act="rwstop">Arrêter de revoir</button>' : S.rwOK && !n && seenCount(r) ? '<button class="sec" data-act="rewatch">Revoir</button>' : ''}<button class="sec ${r.fav ? 'on' : ''}" data-act="fav" aria-pressed="${r.fav}">${ic.heart} Favori</button><button class="sec" data-act="drop">${r.dropped ? 'Reprendre' : 'Abandonner'}</button>` :
        `<button class="pri" data-act="movie">${r.watched_at ? 'Marquer comme non vu' : `${ic.check} Marquer comme vu`}</button>${r.watched_at && S.rwOK ? `<button class="sec" data-act="rewatched">${ic.check} Revu aujourd’hui</button>` : ''}<button class="sec ${r.fav ? 'on' : ''}" data-act="fav" aria-pressed="${r.fav}">${ic.heart} Favori</button>`}
    ${x?.trailer ? `<button class="sec" data-act="trailer">${ic.film} ${S.ui.trailer ? 'Fermer la bande-annonce' : 'Bande-annonce' + (x.trailer.fr ? '' : ' (VO)')}</button>` : ''}
    ${inList ? `<button class="ghost danger" data-act="del">${S.ui.confirmDel ? 'Confirmer le retrait' : 'Retirer'}</button>` : ''}</div>
   ${S.ui.tvpick === o.id ? `<div class="acts">${S.devices.filter(online).map(dv => `<button class="sec" data-act="tvgo" data-d="${esc(dv.device_id)}">Sur ${esc(devName(dv))}</button>`).join('')}</div>` : ''}
   ${rw ? `<p><b>Revisionnage</b> · ${rwSeen(r)}/${airedTotal(d)} épisodes revus${r.views ? ` · ${r.views + 2}e fois` : ''}</p>` : ''}
   ${inList && tv ? `<p><b>${esc(STL[st])}</b>${fois((r.views || 0) + 1)} · ${seenCount(r)}/${airedTotal(d)} épisodes vus${st === 'watching' || (st === 'plan' && airedTotal(d)) ? ` · encore ${dur(remaining(r))} pour être à jour` : ''}${st === 'watching' && paceText(r) ? ' · ' + paceText(r) : ''}${d.next?.date ? ` · prochain épisode le ${fmt(d.next.date, { day: 'numeric', month: 'long' })}` : ''}</p>` : ''}
   ${inList && !tv && r.watched_at ? `<p>Vu le ${fmt(r.watched_at, { day: 'numeric', month: 'long', year: 'numeric' })}${r.views ? ` · vu ${r.views + 1} fois (dernière fois le ${fmt(r.last_at || r.watched_at, { day: 'numeric', month: 'long', year: 'numeric' })})` : ''} <button class="upto" data-act="redate" data-k="movie">Changer la date</button></p>${S.ui.redate === 'movie' ? redateForm(r.watched_at) : ''}` : ''}
   ${inList && tv && st === 'watching' ? prevBox(r) : ''}
   ${!tv && d.release && daysFrom(d.release) > 0 ? `<p>Sortie le ${fmt(d.release, { day: 'numeric', month: 'long', year: 'numeric' })}</p>` : ''}
   ${d.overview ? `<p>${esc(d.overview)}</p>` : ''}
   ${onIptv(r) ? `<p class="iptvline"><span class="iptv">IPTV</span> Disponible dans ton lecteur IPTV</p>` : ''}
   ${prov && (prov.s.length || prov.r.length || prov.b.length) ? `<div class="where"><h3 style="margin-top:18px">Où regarder <small>en France</small></h3>
     ${prov.s.length ? `<div class="wrow"><span class="mut">Streaming</span><div>${provLogos(prov.s)}</div></div>` : ''}
     ${prov.r.length ? `<div class="wrow"><span class="mut">Location</span><div>${provLogos(prov.r, false)}</div></div>` : ''}
     ${prov.b.length ? `<div class="wrow"><span class="mut">Achat</span><div>${provLogos(prov.b, false)}</div></div>` : ''}
     ${prov.link ? `<p class="mut" style="margin-top:6px"><a href="${esc(prov.link)}" target="_blank" rel="noopener">Voir les liens</a> · données JustWatch</p>` : ''}</div>` : (d.title ? '<p class="mut">Pas de plateforme connue en France pour ce titre.</p>' : '')}
   ${x?.cast?.length ? `<h3>Distribution</h3><div class="shelf cast">${x.cast.map(castTile).join('')}</div>` : ''}
   ${inList ? `<h3 style="margin-top:20px">Ma note</h3><div class="stars" role="group" aria-label="Ma note">${[1, 2, 3, 4, 5].map(i => `<button data-act="rate" data-n="${i}" class="${r.rating >= i ? 'on' : ''}" aria-label="${i} sur 5">★</button>`).join('')}</div>
   <h3 style="margin-top:20px">Mes listes</h3><div class="lists">${lists.map(l => `<button class="chip" data-act="tlist" data-l="${esc(l)}" aria-pressed="${r.lists.includes(l)}">${esc(l)}</button>`).join('')}<form id="nlist"><input id="nl" placeholder="Nouvelle liste" maxlength="40" aria-label="Nom de la nouvelle liste"><button class="sec">Créer</button></form></div>
   ${sharedChips}
   ${cloud() && S.v5 && tv ? duoBox(o.id) : ''}
   <h3 style="margin-top:20px">Ma note perso</h3><textarea class="field" id="note" placeholder="Ce que tu en as pensé, où tu l’as vu, avec qui…">${esc(r.note)}</textarea>` : sharedChips}
   ${cloud() && S.v5 && d.title ? friendsBox(o.type, o.id) : ''}
   ${tv ? `<h3>Épisodes ${(d.seasons || []).length ? `<button class="sec" data-act="ratings" style="margin-left:auto;font:500 14px Archivo,sans-serif">${S.ui.grid === o.id ? 'Masquer les notes' : 'Tableau des notes'}</button>` : ''}</h3>${S.ui.grid === o.id ? ratingsGrid(r) : ''}${seasonsHtml || '<p class="mut">Pas d’épisodes connus.</p>'}` : ''}
   <div id="similar"></div>
  </div>`;
  for (const det of sh.querySelectorAll('details.season')) det.addEventListener('toggle', () => { const s = +det.dataset.s; if (det.open) { if (S.ui.openSeasons.has(s)) return; S.ui.openSeasons.add(s); loadSeason(o.id, s); renderSheet(); } else S.ui.openSeasons.delete(s); });
  const nf = $('#nlist'); if (nf) nf.onsubmit = e => { e.preventDefault(); const v = $('#nl').value.trim(); if (!v) return; if (!r.lists.includes(v)) r.lists = [...r.lists, v]; saveShowSoon(r, 0); render(); };
  const nt = $('#note'); if (nt) nt.oninput = () => { r.note = nt.value; saveShowSoon(r, 1000); };
  const rf = sh.querySelector('form.redate'); if (rf) rf.onsubmit = e => { e.preventDefault(); saveRedate(o, rf.querySelector('input').value); };
  const fd = $('#fduo'); if (fd) fd.onsubmit = e => { e.preventDefault(); const m = $('#duom').value.trim(); if (m) setDuo(o.id, m, true); };
  const ef = sh.querySelector('form.epform'); if (ef) { ef.querySelector('textarea').focus(); ef.onsubmit = e => { e.preventDefault(); saveEpNote(ef); }; }
  similar(o);
}
async function saveEpNote(f) {
  const k = f.dataset.k, [id, s, e] = k.split(':').map(Number), m = { ...(S.epMeta.get(k) || {}), n: f.querySelector('textarea').value.trim() };
  if (!m.r && !m.n) S.epMeta.delete(k); else S.epMeta.set(k, m);
  S.ui.epEdit = null; renderSheet();
  try { await B.saveEpMeta(id, s, e, m); toast('Note de l’épisode enregistrée'); } catch (err) { fail(err); }
}
const simCache = new Map();
async function similar(o) {
  const k = o.type + o.id, box = $('#similar'); if (!box || !hasTmdb()) return;
  try {
    if (!simCache.has(k)) simCache.set(k, (await tm(`/${o.type}/${o.id}/recommendations`)).results.slice(0, 16).map(x => fromSearch({ ...x, media_type: x.media_type || o.type })));
    const L = simCache.get(k); if (!L.length || S.ui.open?.id !== o.id) return;
    $('#similar').innerHTML = `<h3>Dans le même genre</h3><div class="shelf">${L.map(x => card(S.shows.get(kShow(x.type, x.tmdb_id)) || x, x.data.year)).join('')}</div>`;
  } catch { }
}

/* ================================================================ import / export */
const status$ = m => { S.ui.imp = m; const el = $('#impst'); if (el) el.textContent = m; };

async function resolveTv(name, tvdb) {
  if (tvdb && /^\d+$/.test(tvdb)) { try { const j = await tm(`/find/${tvdb}`, { external_source: 'tvdb_id' }); if (j.tv_results?.[0]) return j.tv_results[0].id; } catch { } }
  if (!name) return null;
  const j = await tm('/search/tv', { query: name }).catch(() => ({ results: [] }));
  return j.results?.[0]?.id || null;
}
async function resolveMovie(name, year) {
  if (!name) return null;
  const j = await tm('/search/movie', year ? { query: name, year } : { query: name }).catch(() => ({ results: [] }));
  return j.results?.[0]?.id || null;
}
async function ensure(type, id) {
  const k = kShow(type, id); if (S.shows.has(k)) return S.shows.get(k);
  const data = await fetchFull(type, id);
  const r = rowIn({ type, tmdb_id: id, data, added_at: new Date().toISOString() });
  S.shows.set(k, r); return r;
}
async function importFiles(files) {
  if (!hasTmdb()) { toast('Ajoute d’abord ta clé TMDB'); return; }
  for (const f of files) {
    const txt = await f.text();
    if (/^\s*[{[]/.test(txt)) await importJSON(txt); else await importCSV(txt, f.name);
  }
  render();
}
async function importCSV(txt, name) {
  const data = parseCSV(txt); if (!data.length) { status$(`${name} : fichier vide`); return; }
  const kind = importKind(data[0]);
  if (kind === 'letterboxd') return importLetterboxd(data, name);
  if (kind === 'imdb') return importImdb(data, name);
  const showGroups = new Map(), movies = [];
  for (const r of data) {
    const s = +pickCol(r, ['episode_season_number', 'season_number', 'season', 'saison']), e = +pickCol(r, ['episode_number', 'number', 'episode', 'épisode']);
    const show = pickCol(r, ['tv_show_name', 'series_name', 'show_name', 'tv_show', 'show', 'serie', 'série']);
    const tvdb = pickCol(r, ['tv_show_id', 'tvdb_id', 'show_id', 'series_id']);
    const date = pickCol(r, ['updated_at', 'created_at', 'watched_at', 'seen_at', 'date']);
    if ((show || tvdb) && s > 0 && e > 0) { const k = tvdb || show.toLowerCase(); (showGroups.get(k) || showGroups.set(k, { show, tvdb, eps: [] }).get(k)).eps.push([s, e, toISO(date)]); continue; }
    const movie = pickCol(r, ['movie_name', 'movie_title', 'film', 'title']);
    if (movie && !s) movies.push({ movie, year: pickCol(r, ['release_year', 'year']).slice(0, 4), date: toISO(date) });
  }
  let i = 0; const miss = [], total = showGroups.size + movies.length;
  if (!total) { status$(`${name} : aucune colonne reconnue (série, saison, épisode).`); return; }
  for (const g of showGroups.values()) {
    status$(`Import : ${++i}/${total} — ${g.show || g.tvdb}`);
    try {
      const id = await resolveTv(g.show, g.tvdb); if (!id) { miss.push(g.show || g.tvdb); continue; }
      const r = await ensure('tv', id); await B.saveShow(r);
      const m = epMap(id), add = [];
      for (const [s, e, w] of g.eps) if (!m.has(s + ':' + e)) { m.set(s + ':' + e, w); add.push({ tmdb_id: id, season: s, episode: e, watched_at: w, ...(cloud() ? { source: 'import' } : {}) }); }
      const last = g.eps.map(x => x[2]).sort().pop(); if (last && (!r.last_at || last > r.last_at)) { r.last_at = last; await B.saveShow(r); }
      if (add.length) await B.addEps(add);
    } catch (e) { miss.push(g.show || g.tvdb); }
  }
  for (const mv of movies) {
    status$(`Import : ${++i}/${total} — ${mv.movie}`);
    try { const id = await resolveMovie(mv.movie, mv.year); if (!id) { miss.push(mv.movie); continue; } const r = await ensure('movie', id); r.watched_at ||= mv.date; r.last_at ||= mv.date; await B.saveShow(r); } catch { miss.push(mv.movie); }
  }
  status$(`Import terminé : ${total - miss.length}/${total} titres.${miss.length ? ' Non trouvés : ' + miss.slice(0, 12).join(', ') + (miss.length > 12 ? '…' : '') : ''}`);
  render();
}
const findImdb = async tt => { const j = await tm(`/find/${tt}`, { external_source: 'imdb_id' }); return j.movie_results?.[0] ? ['movie', j.movie_results[0].id] : j.tv_results?.[0] ? ['tv', j.tv_results[0].id] : null; };
async function importLetterboxd(data, name) {
  const wl = /watchlist/i.test(name); let i = 0; const miss = [];
  for (const row of data) {
    const title = row.name || row.title, year = (row.year || '').slice(0, 4);
    status$(`Letterboxd : ${++i}/${data.length} — ${title}`);
    try {
      const id = await resolveMovie(title, year); if (!id) { miss.push(title); continue; }
      const r = await ensure('movie', id);
      if (!wl) { r.watched_at ||= toISO(row['watched date'] || row.date); r.last_at ||= r.watched_at; }
      const st = starsFrom(row.rating); if (st) r.rating ||= st;
      if (row.review) r.note ||= row.review;
      await B.saveShow(r);
    } catch { miss.push(title); }
  }
  status$(`Letterboxd : ${data.length - miss.length}/${data.length} films.${miss.length ? ' Non trouvés : ' + miss.slice(0, 12).join(', ') : ''}`); render();
}
async function importImdb(data, name) {
  const wl = /watchlist|liste/i.test(name); let i = 0; const miss = [];
  for (const row of data) {
    const title = row.title || row.const;
    status$(`IMDb : ${++i}/${data.length} — ${title}`);
    try {
      const x = await findImdb(row.const); if (!x) { miss.push(title); continue; }
      const r = await ensure(x[0], x[1]); const st = starsFrom(row['your rating'], 10); if (st) r.rating ||= st;
      if (x[0] === 'movie' && !wl) { r.watched_at ||= toISO(row['date rated'] || row.created); r.last_at ||= r.watched_at; }
      await B.saveShow(r);
    } catch { miss.push(title); }
  }
  status$(`IMDb : ${data.length - miss.length}/${data.length} titres.${miss.length ? ' Non trouvés : ' + miss.slice(0, 12).join(', ') : ''}`); render();
}
async function importTrakt(v) {
  const { movies, shows } = traktItems(v); let i = 0; const total = movies.length + shows.length, miss = [];
  for (const m of movies) {
    status$(`Trakt : ${++i}/${total} — ${m.title}`);
    try { const id = m.tmdb || await resolveMovie(m.title, m.year); if (!id) { miss.push(m.title); continue; } const r = await ensure('movie', id); if (m.date) { r.watched_at ||= toISO(m.date); r.last_at ||= r.watched_at; } if (m.rating) r.rating ||= m.rating; await B.saveShow(r); } catch { miss.push(m.title); }
  }
  for (const s of shows) {
    status$(`Trakt : ${++i}/${total} — ${s.title}`);
    try {
      const id = s.tmdb || await resolveTv(s.title); if (!id) { miss.push(s.title); continue; }
      const r = await ensure('tv', id); await B.saveShow(r);
      const mm = epMap(id), add = [];
      for (const [se, e, w] of s.eps) if (se > 0 && !mm.has(se + ':' + e)) { const iso = toISO(w); mm.set(se + ':' + e, iso); add.push({ tmdb_id: id, season: se, episode: e, watched_at: iso, ...(cloud() ? { source: 'import' } : {}) }); }
      if (add.length) await B.addEps(add);
    } catch { miss.push(s.title); }
  }
  status$(`Trakt : ${total - miss.length}/${total} titres.${miss.length ? ' Non trouvés : ' + miss.slice(0, 12).join(', ') : ''}`); render();
}
async function importJSON(txt) {
  let v; try { v = JSON.parse(txt); } catch { status$('Fichier illisible'); return; }
  if (Array.isArray(v) && v.some(x => x?.movie?.ids || x?.show?.ids)) return importTrakt(v);
  if (v.app === 'generique' && v.version === 2) {
    for (const r of v.shows || []) { const x = rowIn(r); S.shows.set(kShow(x.type, x.tmdb_id), x); await B.saveShow(x); }
    const add = []; for (const x of v.episodes || []) if (!isSeen(x.tmdb_id, x.season, x.episode)) { epMap(x.tmdb_id).set(x.season + ':' + x.episode, x.watched_at); if (x.rating || x.note) S.epMeta.set(kEp(x.tmdb_id, x.season, x.episode), { r: x.rating || 0, n: x.note || '' }); add.push(x); }
    if (add.length) await B.addEps(add);
    status$(`Sauvegarde restaurée : ${(v.shows || []).length} titres.`); render(); return;
  }
  const items = Array.isArray(v) ? v : v.items; if (!Array.isArray(items)) { status$('Format non reconnu'); return; }
  let i = 0; const miss = [];
  for (const it of items) {
    status$(`Import : ${++i}/${items.length} — ${it.title}`);
    try {
      if (it.type === 'movie') { const id = await resolveMovie(it.title, it.year); if (!id) { miss.push(it.title); continue; } const r = await ensure('movie', id); if (it.seen) r.watched_at ||= toISO(it.seenAt); r.rating ||= it.rating || 0; await B.saveShow(r); continue; }
      const id = await resolveTv(it.title); if (!id) { miss.push(it.title); continue; }
      const r = await ensure('tv', id); r.rating ||= it.rating || 0; r.dropped = !!it.drop; await B.saveShow(r);
      const add = [], w = toISO(it.last), m = epMap(id);
      for (const [s, bits] of Object.entries(it.w || {})) [...bits].forEach((b, j) => { if (b === '1' && !m.has(s + ':' + (j + 1))) { m.set(s + ':' + (j + 1), w); add.push({ tmdb_id: id, season: +s, episode: j + 1, watched_at: w }); } });
      if (add.length) await B.addEps(add);
    } catch { miss.push(it.title); }
  }
  status$(`Import terminé.${miss.length ? ' Non trouvés : ' + miss.join(', ') : ''}`); render();
}
function exportBackup() {
  const blob = new Blob([JSON.stringify({ app: 'generique', version: 2, date: new Date().toISOString(), shows: rows().map(rowOut), episodes: allEps() })], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `generique-${localDay()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* ================================================================ toast */
let tt, undoFn = null;
function toast(msg, undo) { const t = $('#toast'); t.querySelector('span').textContent = msg; undoFn = undo || null; t.querySelector('button').style.display = undo ? '' : 'none'; t.classList.add('show'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('show'), undo ? 5000 : 2800); }
$('#toast button').onclick = () => { const f = undoFn; undoFn = null; $('#toast').classList.remove('show'); if (f) f(); };

/* ================================================================ clics */
document.addEventListener('click', async e => {
  if (e.target === $('#ov')) { closeSheet(); return; }
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act, o = S.ui.open;
  const cur = o?.kind === 'title' ? S.shows.get(kShow(o.type, o.id)) : null;
  const curRow = o?.kind === 'title' ? (cur || o.tmp) : null;
  switch (a) {
    case 'open': openDetail(b.dataset.type, b.dataset.id, !!b.closest('#sheet')); break;
    case 'person': openPerson(b.dataset.id); break;
    case 'back': goBack(); break;
    case 'close': closeSheet(); break;
    case 'next': case 'nextd': {
      const id = a === 'next' ? +b.dataset.id : o.id, r = S.shows.get(kShow('tv', id));
      if (r?.rewatch) { rwMark(r); break; }
      const n = r && nextUp(r); if (!n) return;
      await markEps(id, [[n.s, n.e]], true);
      toast(`${r.data.title} ${SE(n.s, n.e)} vu`, () => markEps(id, [[n.s, n.e]], false));
      break;
    }
    case 'ep': { const s = +b.dataset.s, ep = +b.dataset.e; markEps(o.id, [[s, ep]], !isSeen(o.id, s, ep)); break; }
    case 'upto': { const list = airedUpTo(cur, +b.dataset.s, +b.dataset.e); const done = await markEps(o.id, list, true); if (done.length) toast(`${plural(done.length, 'épisode')} marqué${done.length > 1 ? 's' : ''} comme vu${done.length > 1 ? 's' : ''}`, () => markEps(o.id, done, false)); break; }
    case 'season': {
      e.preventDefault(); const s = +b.dataset.s, c = (aired(cur.data).find(x => x[0] === s) || [0, 0])[1], list = Array.from({ length: c }, (_, i) => [s, i + 1]);
      const all = list.every(([x, y]) => isSeen(o.id, x, y)); const done = await markEps(o.id, list, !all);
      toast(all ? `Saison ${s} décochée` : `Saison ${s} marquée comme vue`, () => markEps(o.id, done, all)); break;
    }
    case 'epedit': S.ui.epEdit = b.dataset.k; renderSheet(); break;
    case 'epcancel': S.ui.epEdit = null; renderSheet(); break;
    case 'eprate': { const f = b.closest('form.epform'), k = f.dataset.k, m = { ...(S.epMeta.get(k) || {}) }; m.r = m.r === +b.dataset.n ? 0 : +b.dataset.n; m.n = f.querySelector('textarea').value; S.epMeta.set(k, m); f.querySelectorAll('[data-act=eprate]').forEach(x => x.classList.toggle('on', +x.dataset.n <= m.r)); break; }
    case 'trailer': S.ui.trailer = !S.ui.trailer; renderSheet(); if (S.ui.trailer) $('#sheet').scrollTop = 0; break;
    case 'movie': cur.watched_at = cur.watched_at ? null : new Date().toISOString(); if (cur.watched_at) cur.last_at = cur.watched_at; saveShowSoon(cur, 0); render(); break;
    case 'rewatch': cur.rewatch = { since: new Date().toISOString(), eps: [] }; saveShowSoon(cur, 0); render(); toast(`Revisionnage de ${cur.data.title} : on repart de ${SE(1, 1)}`); break;
    case 'rwstop': { const old = cur.rewatch; cur.rewatch = null; saveShowSoon(cur, 0); render(); toast('Revisionnage arrêté', () => { cur.rewatch = old; saveShowSoon(cur, 0); render(); }); break; }
    case 'rewatched': { const before = cur.last_at; cur.views = (cur.views || 0) + 1; cur.last_at = new Date().toISOString(); saveShowSoon(cur, 0); render(); toast(`${cur.data.title} : vu ${cur.views + 1} fois`, () => { cur.views = Math.max(0, cur.views - 1); cur.last_at = before; saveShowSoon(cur, 0); render(); }); break; }
    case 'fav': cur.fav = !cur.fav; saveShowSoon(cur, 0); render(); break;
    case 'drop': cur.dropped = !cur.dropped; saveShowSoon(cur, 0); render(); break;
    case 'rate': { const n = +b.dataset.n; cur.rating = cur.rating === n ? 0 : n; saveShowSoon(cur, 0); render(); break; }
    case 'tlist': { const l = b.dataset.l; cur.lists = cur.lists.includes(l) ? cur.lists.filter(x => x !== l) : [...cur.lists, l]; saveShowSoon(cur, 0); render(); break; }
    case 'tshared': { const l = S.shared.find(x => x.id === b.dataset.l); if (l && curRow) await Shared.toggle(l, curRow); break; }
    case 'leave': { const l = S.shared.find(x => x.id === b.dataset.l); if (!l) return; if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Confirmer'; return; } await Shared.leave(l); break; }
    case 'del': if (S.ui.confirmDel) { S.ui.confirmDel = false; removeShow(cur); } else { S.ui.confirmDel = true; renderSheet(); } break;
    case 'add': await addToList(o.type, o.id); break;
    case 'addseen': await addToList(o.type, o.id, true); break;
    case 'quickadd': b.disabled = true; await addToList(b.dataset.type, +b.dataset.id); break;
    case 'fclear': S.ui.f = {}; render(); break;
    case 'ratings': S.ui.grid = S.ui.grid === o.id ? null : o.id; renderSheet(); if (S.ui.grid) for (const se of curRow.data.seasons || []) loadSeason(o.id, se.n); break;
    case 'redate': S.ui.redate = S.ui.redate === b.dataset.k ? null : b.dataset.k; renderSheet(); break;
    case 'redatecancel': S.ui.redate = null; renderSheet(); break;
    case 'duostop': await setDuo(o.id, b.dataset.m, false); break;
    case 'duook': if (b.dataset.m) await setDuo(o.id, b.dataset.m, true); break;
    case 'tvplay': { const on = S.devices.filter(online); if (on.length === 1) playOn(on[0].device_id, curRow); else { S.ui.tvpick = o.id; renderSheet(); } break; }
    case 'tvgo': S.ui.tvpick = null; renderSheet(); playOn(b.dataset.d, curRow); break;
    case 'tvresume': Dev.send(b.dataset.d, 'play', { key: b.dataset.k, title: b.dataset.t, resume: true }); break;
    case 'tvstop': await Dev.send(b.dataset.d, 'stop', {}); screens(); break;
    case 'devforget': await Cloud.sb.from('gen_devices').delete().match({ user_id: S.user.id, device_id: b.dataset.d }); screens(); break;
    case 'kids': await Dev.send(b.dataset.d, 'kids_extra', { profile: b.dataset.k, minutes: +b.dataset.m }); screens(); break;
    case 'kidstop': await Dev.send(b.dataset.d, 'kids_stop', { profile: b.dataset.k }); screens(); break;
    case 'repdel': await Cloud.sb.from('gen_reports').delete().eq('id', +b.dataset.id); S.reports = null; reportsPanel(); break;
    case 'yearimg': b.disabled = true; try { await yearImage(S.ui.year); } finally { b.disabled = false; } break;
    case 'invshare': navigator.share?.({ title: 'Générique', text: 'Je t’invite sur Générique, mon suivi de séries et de films :', url: S.ui.inv }).catch(() => { }); break;
    case 'icalreset': { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Confirmer : l’ancienne adresse ne marchera plus'; return; } const { data, error } = await Cloud.sb.rpc('gen_ical_reset'); if (error) return fail(error); S.settings.ical_token = data; render(); toast('Nouvelle adresse : abonne-toi de nouveau dans ton agenda'); break; }
    case 'seg': S.ui.seg = b.dataset.k; S.ui.filt = 'all'; S.ui.f = {}; $('#view').dataset.v = ''; render(); break;
    case 'filt': S.ui.filt = b.dataset.k; render(); break;
    case 'prov': {
      const id = +b.dataset.id, p = S.settings.providers; S.settings.providers = p.includes(id) ? p.filter(x => x !== id) : [...p, id];
      b.setAttribute('aria-pressed', S.settings.providers.includes(id));
      try { await B.saveSettings({ providers: S.settings.providers }); } catch (err) { fail(err); } break;
    }
    case 'pushon': b.disabled = true; try { await Push.enable(); } catch (err) { console.error(err); toast('Activation impossible sur cet appareil'); pushPanel(); } break;
    case 'pushoff': await Push.disable(); break;
    case 'pushtest': await Push.test(); break;
    case 'morehist': S.ui.hist += 100; render(); break;
    case 'copy': navigator.clipboard.writeText(b.dataset.v).then(() => toast('Copié'), () => toast('Copie impossible : sélectionne le texte')); break;
    case 'regen': {
      if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Confirmer : l’ancien jeton ne marchera plus'; return; }
      const t = crypto.randomUUID(); try { await B.saveSettings({ sync_token: t }); S.settings.sync_token = t; toast('Nouveau jeton : recopie-le dans le lecteur IPTV'); render(); } catch (err) { fail(err); } break;
    }
    case 'export': exportBackup(); break;
    case 'importtext': await importJSON($('#impt').value); break;
    case 'logout': await Cloud.sb.auth.signOut(); localStorage.removeItem('generique-sans-compte'); location.reload(); break;
    case 'login': localStorage.removeItem('generique-sans-compte'); location.reload(); break;
  }
});
document.addEventListener('change', async e => {
  const el = e.target;
  if (el.dataset.f) { S.ui.f[el.dataset.f] = el.value; render(); return; }
  if (el.dataset.local === 'nospoil') { localStorage.setItem('generique-sans-spoiler', el.checked ? '1' : '0'); render(); return; }
  if (el.dataset.set) { const k = el.dataset.set; S.settings[k] = el.checked; try { await B.saveSettings({ [k]: el.checked }); } catch (err) { fail(err); } return; }
  if (el.dataset.act2 === 'tshare') {
    const { error } = await Cloud.sb.rpc('gen_tmdb_share', { p_on: el.checked });
    if (error) { el.checked = !el.checked; toast(error.message); return; }
    S.tmdbShared = el.checked; toast(el.checked ? 'Clé partagée avec tes proches' : 'Clé plus partagée');
  }
});
addEventListener('online', () => { if (cloud()) Q.flush().then(n => n && reload()).catch(() => { }); });
addEventListener('keydown', e => { if (e.key === 'Escape' && S.ui.open) closeSheet(); });
addEventListener('hashchange', () => { closeSheet(); render(); scrollTo(0, 0); });
document.addEventListener('visibilitychange', () => { // revenir sur l'app = récupérer ce qui a changé ailleurs (autre appareil, lecteur IPTV, listes partagées)
  if (document.visibilityState === 'visible' && cloud() && !timers.size && Date.now() - lastLoad > 30000) reload().catch(() => { });
});

/* ================================================================ connexion + démarrage */
function authView(msg = '') {
  S.mode = 'auth'; $('#tabs').innerHTML = '';
  $('#view').innerHTML = `<form class="auth" id="fauth"><h2>Connexion</h2><p class="mut">Un compte sert à retrouver ta liste sur ton PC, ton iPhone et ta tablette.</p>
  <input class="field" id="em" type="email" autocomplete="email" placeholder="Email" required>
  <input class="field" id="pw" type="password" autocomplete="current-password" placeholder="Mot de passe (6 caractères minimum)" minlength="6" required>
  <button class="pri" name="in">Se connecter</button><button class="sec" type="button" id="signup" style="justify-content:center">Créer un compte</button>
  <p class="mut" id="amsg" role="alert">${esc(msg)}</p>
  <button class="ghost" type="button" id="nolog">Continuer sans compte (sur cet appareil seulement)</button></form>`;
  const go = async up => {
    const email = $('#em').value.trim(), password = $('#pw').value; if (!email || password.length < 6) { $('#amsg').textContent = 'Email et mot de passe de 6 caractères minimum.'; return; }
    $('#amsg').textContent = up ? 'Création du compte…' : 'Connexion…';
    const { data, error } = up ? await Cloud.sb.auth.signUp({ email, password }) : await Cloud.sb.auth.signInWithPassword({ email, password });
    if (error) { $('#amsg').textContent = /Invalid login/i.test(error.message) ? 'Email ou mot de passe incorrect.' : /registered/i.test(error.message) ? 'Ce compte existe déjà : connecte-toi.' : /not allowed|disabled/i.test(error.message) ? 'Les inscriptions sont fermées : utilise un compte existant.' : /confirm/i.test(error.message) ? 'Confirme d’abord ton email (lien reçu par mail).' : error.message; return; }
    if (up && !data.session) { $('#amsg').textContent = 'Compte créé. Ouvre le lien reçu par email, puis connecte-toi ici.'; return; }
    location.reload();
  };
  $('#fauth').onsubmit = e => { e.preventDefault(); go(false); };
  $('#signup').onclick = () => go(true);
  $('#nolog').onclick = () => { localStorage.setItem('generique-sans-compte', '1'); location.reload(); };
}
async function start() {
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { });
  const cloudOn = CONFIG.supabaseUrl && CONFIG.supabaseAnonKey && !localStorage.getItem('generique-sans-compte');
  if (cloudOn) {
    try {
      const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm');
      Cloud.sb = createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true } });
      const { data: { session } } = await Cloud.sb.auth.getSession();
      if (!session) { authView(); return; }
      S.user = session.user; S.mode = 'cloud'; B = CloudQ;
      try { const c = JSON.parse(localStorage.getItem('generique-cache-' + S.user.id) || 'null'); if (c) { ingest(c); render(); } } catch { }
      await Q.flush().catch(() => { });
      await reload();
      shareIn();
      const cacheSave = () => { try { localStorage.setItem('generique-cache-' + S.user.id, JSON.stringify({ shows: rows().map(rowOut), eps: allEps(), settings: { ...S.settings, iptv_seen_at: S.iptvSeen }, shared: S.shared, avail: [...S.avail] })); } catch { } };
      cacheSave(); addEventListener('pagehide', cacheSave); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') cacheSave(); });
      return;
    } catch (e) {
      console.error(e);
      const c = S.user && localStorage.getItem('generique-cache-' + S.user.id);
      if (c) { ingest(JSON.parse(c)); S.mode = 'cloud'; B = CloudQ; render(); toast('Hors connexion : affichage de la dernière copie'); return; }
      authView('Connexion au serveur impossible. Vérifie ta connexion ou la configuration Supabase.'); return;
    }
  }
  S.mode = 'local'; B = Local; await reload();
  shareIn();
}
/* « Ajouter à Générique » depuis une autre appli (share_target du manifeste) : fiche TMDB, lien IMDb ou titre */
async function shareIn() {
  const sp = new URLSearchParams(location.search); if (!sp.has('partage')) return;
  window.history.replaceState(null, '', location.pathname + '#decouvrir');
  const t = sharedTarget(sp); if (!t) return;
  if (t.type) return openDetail(t.type, t.id);
  if (t.imdb) { try { const x = await findImdb(t.imdb); if (x) return openDetail(x[0], x[1]); } catch { } }
  S.ui.dq = t.q || ''; $('#view').dataset.v = ''; render();
}
start();
