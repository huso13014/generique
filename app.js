// Générique — suivi de séries et de films (TMDB + Supabase)
import { CONFIG } from './config.js';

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
};

/* ================================================================ état */
const S = {
  mode: 'local', user: null,
  shows: new Map(),       // 'tv:123' -> fiche
  eps: new Map(),         // tmdb_id -> Map('s:e' -> date ISO)
  settings: { tmdb_key: '', sync_token: '' },
  ui: { seg: 'tv', filt: 'all', sort: 'recent', q: '', dq: '', open: null, openSeasons: new Set(), hist: 60 },
  seasonCache: new Map(), // 'id:n' -> épisodes TMDB
};
const kShow = (type, id) => type + ':' + id;
const epMap = id => { let m = S.eps.get(id); if (!m) S.eps.set(id, m = new Map()); return m; };
const isSeen = (id, s, e) => !!S.eps.get(id)?.has(s + ':' + e);
const allEps = () => { const o = []; for (const [id, m] of S.eps) for (const [k, w] of m) { const [s, e] = k.split(':').map(Number); o.push({ tmdb_id: id, season: s, episode: e, watched_at: w }); } return o; };

/* ================================================================ modèle */
const ended = d => ['Ended', 'Canceled'].includes(d.status);
function aired(d) { // [[saison, épisodes déjà diffusés]]
  const L = d.last_air;
  return (d.seasons || []).filter(x => x.n > 0).map(x => [x.n, !L ? 0 : x.n < L.s ? x.count : x.n === L.s ? Math.min(x.count, L.e) : 0]);
}
const airedTotal = d => aired(d).reduce((a, [, c]) => a + c, 0);
function seenCount(r) { const m = S.eps.get(r.tmdb_id); if (!m) return 0; let n = 0; for (const [s, c] of aired(r.data)) for (let e = 1; e <= c; e++) if (m.has(s + ':' + e)) n++; return n; }
function nextUp(r) { for (const [s, c] of aired(r.data)) for (let e = 1; e <= c; e++) if (!isSeen(r.tmdb_id, s, e)) return { s, e }; return null; }
function status(r) {
  if (r.type === 'movie') return r.watched_at ? 'done' : 'plan';
  if (r.dropped) return 'dropped';
  const n = seenCount(r), t = airedTotal(r.data);
  if (!n) return 'plan';
  if (n >= t) return ended(r.data) ? 'done' : 'uptodate';
  return 'watching';
}
const isNew = r => r.type === 'tv' && !r.dropped && r.data.last_air?.date && daysFrom(r.data.last_air.date) >= -10 && seenCount(r) > 0 && !isSeen(r.tmdb_id, r.data.last_air.s, r.data.last_air.e);
const STL = { plan: 'À commencer', watching: 'En cours', uptodate: 'À jour', done: 'Terminée', dropped: 'Abandonnée' };
const TVST = { 'Returning Series': 'En production', Ended: 'Terminée', Canceled: 'Annulée', 'In Production': 'En production', Planned: 'Annoncée' };
const pct = r => r.type === 'movie' ? (r.watched_at ? 100 : 0) : Math.round(100 * seenCount(r) / (airedTotal(r.data) || 1));
const rows = () => [...S.shows.values()];

/* ================================================================ TMDB */
const tmCache = new Map();
function tm(path, params = {}) {
  const key = (S.settings.tmdb_key || '').trim();
  if (!key) return Promise.reject(new Error('nokey'));
  const u = new URL('https://api.themoviedb.org/3' + path);
  u.searchParams.set('language', 'fr-FR');
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const h = {};
  if (key.startsWith('eyJ')) h.Authorization = 'Bearer ' + key; else u.searchParams.set('api_key', key);
  const id = u.toString();
  if (!tmCache.has(id)) tmCache.set(id, fetch(u, { headers: h }).then(r => { if (!r.ok) throw new Error('tmdb ' + r.status); return r.json(); }).catch(e => { tmCache.delete(id); throw e; }));
  return tmCache.get(id);
}
function normTv(j) {
  const ep = x => x ? { s: x.season_number, e: x.episode_number, date: x.air_date || '', name: x.name || '' } : null;
  return {
    title: j.name || j.original_name || '', original: j.original_name || '', poster: j.poster_path || '', backdrop: j.backdrop_path || '',
    year: (j.first_air_date || '').slice(0, 4), genres: (j.genres || []).map(g => g.name), overview: j.overview || '',
    runtime: (j.episode_run_time || [])[0] || j.last_episode_to_air?.runtime || 0, network: j.networks?.[0]?.name || '', status: j.status || '',
    seasons: (j.seasons || []).filter(s => s.season_number > 0).map(s => ({ n: s.season_number, count: s.episode_count || 0, air: s.air_date || '' })),
    last_air: ep(j.last_episode_to_air), next: ep(j.next_episode_to_air), fetched: Date.now(),
  };
}
function normMovie(j) {
  return {
    title: j.title || j.original_title || '', original: j.original_title || '', poster: j.poster_path || '', backdrop: j.backdrop_path || '',
    year: (j.release_date || '').slice(0, 4), release: j.release_date || '', genres: (j.genres || []).map(g => g.name), overview: j.overview || '',
    runtime: j.runtime || 0, network: '', status: j.status || '', fetched: Date.now(),
  };
}
const fetchFull = (type, id) => tm(`/${type}/${id}`).then(j => type === 'tv' ? normTv(j) : normMovie(j));
const fromSearch = x => ({ type: x.media_type || (x.first_air_date !== undefined ? 'tv' : 'movie'), tmdb_id: x.id, data: { title: x.name || x.title || '', poster: x.poster_path || '', backdrop: x.backdrop_path || '', year: (x.first_air_date || x.release_date || '').slice(0, 4), overview: x.overview || '' } });

/* ================================================================ stockage */
const COLS = ['type', 'tmdb_id', 'data', 'fav', 'lists', 'rating', 'note', 'dropped', 'watched_at', 'added_at', 'last_at'];
const rowOut = r => Object.fromEntries(COLS.map(k => [k, r[k] ?? null]));
const rowIn = r => ({ type: r.type, tmdb_id: +r.tmdb_id, data: r.data || {}, fav: !!r.fav, lists: r.lists || [], rating: r.rating || 0, note: r.note || '', dropped: !!r.dropped, watched_at: r.watched_at || null, added_at: r.added_at || new Date().toISOString(), last_at: r.last_at || null });

const Local = {
  key: 'generique2',
  async load() { let d = {}; try { d = JSON.parse(localStorage.getItem(this.key) || '{}'); } catch { } return { shows: d.shows || [], eps: d.eps || [], settings: d.settings || {} }; },
  dump() { try { localStorage.setItem(this.key, JSON.stringify({ shows: rows().map(rowOut), eps: allEps(), settings: S.settings })); } catch { toast('Stockage de l’appareil plein'); } },
  async saveShow() { this.dump(); }, async deleteShow() { this.dump(); }, async addEps() { this.dump(); }, async delEps() { this.dump(); }, async saveSettings() { this.dump(); },
};
const Cloud = {
  sb: null,
  async all(t) { const out = []; for (let i = 0; ; i += 1000) { const { data, error } = await this.sb.from(t).select('*').range(i, i + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; } return out; },
  async load() {
    const [shows, eps, st] = await Promise.all([this.all('gen_shows'), this.all('gen_episodes'), this.sb.from('gen_settings').select('*').maybeSingle()]);
    let settings = st.data;
    if (!settings) { const r = await this.sb.from('gen_settings').insert({ user_id: S.user.id }).select().single(); if (r.error) throw r.error; settings = r.data; }
    return { shows, eps, settings };
  },
  async saveShow(r) { const { error } = await this.sb.from('gen_shows').upsert({ ...rowOut(r), user_id: S.user.id }); if (error) throw error; },
  async deleteShow(r) {
    if (r.type === 'tv') { const a = await this.sb.from('gen_episodes').delete().eq('tmdb_id', r.tmdb_id); if (a.error) throw a.error; }
    const { error } = await this.sb.from('gen_shows').delete().match({ type: r.type, tmdb_id: r.tmdb_id }); if (error) throw error;
  },
  async addEps(list) { for (let i = 0; i < list.length; i += 500) { const { error } = await this.sb.from('gen_episodes').upsert(list.slice(i, i + 500).map(x => ({ ...x, user_id: S.user.id }))); if (error) throw error; } },
  async delEps(id, list) {
    const by = {}; for (const x of list) (by[x.season] ||= []).push(x.episode);
    for (const [s, e] of Object.entries(by)) { const { error } = await this.sb.from('gen_episodes').delete().eq('tmdb_id', id).eq('season', +s).in('episode', e); if (error) throw error; }
  },
  async saveSettings(patch) { const { error } = await this.sb.from('gen_settings').update(patch).eq('user_id', S.user.id); if (error) throw error; },
};
let B = Local;
const fail = e => { console.error(e); toast(navigator.onLine ? 'Enregistrement impossible : réessaie dans un instant' : 'Hors connexion : changement non enregistré'); };
const timers = new Map();
function saveShowSoon(r, ms = 700) {
  const k = kShow(r.type, r.tmdb_id); clearTimeout(timers.get(k));
  timers.set(k, setTimeout(() => { timers.delete(k); if (S.shows.get(k) === r) B.saveShow(r).catch(fail); }, ms));
  if (B === Local) Local.dump();
}

function ingest({ shows, eps, settings }) {
  S.shows = new Map(shows.map(rowIn).map(r => [kShow(r.type, r.tmdb_id), r]));
  S.eps = new Map();
  for (const x of eps) epMap(+x.tmdb_id).set(x.season + ':' + x.episode, x.watched_at || new Date().toISOString());
  S.settings = { tmdb_key: settings.tmdb_key || '', sync_token: settings.sync_token || '' };
}
let lastLoad = 0;
async function reload() { ingest(await B.load()); lastLoad = Date.now(); render(); refreshStale(); }

/* fiches TMDB périmées (nouvelle saison, prochain épisode) : mises à jour en arrière-plan */
let refreshing = false;
async function refreshStale() {
  if (refreshing || !S.settings.tmdb_key) return; refreshing = true;
  const todo = rows().filter(r => !r.data.fetched || !r.data.title || (r.type === 'tv' && !ended(r.data) && Date.now() - r.data.fetched > 12 * 36e5));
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
async function markEps(id, list, on, quiet) {
  const m = epMap(id), now = new Date().toISOString(), ch = [];
  for (const [s, e] of list) {
    const k = s + ':' + e;
    if (on && !m.has(k)) { m.set(k, now); ch.push({ tmdb_id: id, season: s, episode: e, watched_at: now }); }
    else if (!on && m.has(k)) { m.delete(k); ch.push({ season: s, episode: e }); }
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

/* ================================================================ rendu : briques */
function poster(r, { size = 'w342', badges = true } = {}) {
  const d = r.data || {}, st = S.shows.has(kShow(r.type, r.tmdb_id)) ? status(r) : '';
  return `<div class="po">${d.poster ? `<img loading="lazy" src="${IMG}${size}${esc(d.poster)}" alt="">` : `<div class="fb" style="--h:${hue(d.title)}">${esc(d.title)}</div>`}
  ${badges && (st === 'done' || st === 'uptodate') ? `<span class="tick">${ic.check}</span>` : ''}${badges && st && isNew(r) ? '<span class="new">Nouveau</span>' : ''}${badges && r.fav ? `<span class="heart">${ic.heart}</span>` : ''}</div>`;
}
function card(r, meta) {
  const inList = S.shows.has(kShow(r.type, r.tmdb_id));
  const st = inList ? status(r) : '';
  const m = meta ?? (r.type === 'tv' ? (st === 'watching' ? `${seenCount(r)}/${airedTotal(r.data)} épisodes` : STL[st] || r.data.year) : (r.watched_at ? `Vu le ${fmt(r.watched_at)}` : (r.data.release && daysFrom(r.data.release) > 0 ? `Sortie le ${fmt(r.data.release)}` : r.data.year || 'Film')));
  return `<button class="card" data-act="open" data-type="${r.type}" data-id="${r.tmdb_id}">${poster(r)}${inList && r.type === 'tv' && st === 'watching' ? `<div class="bar"><i style="width:${pct(r)}%"></i></div>` : ''}<div class="nm">${esc(r.data.title)}</div><div class="meta">${esc(m)}</div></button>`;
}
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
  if (S.ui.open) renderDetail();
}

function vWatch(out) {
  const L = rows(), tv = L.filter(r => r.type === 'tv');
  const up = tv.filter(r => status(r) === 'watching').sort((a, b) => (isNew(b) - isNew(a)) || ((b.last_at || '') > (a.last_at || '') ? 1 : -1));
  const notStarted = tv.filter(r => status(r) === 'plan' && !r.dropped && airedTotal(r.data) > 0).sort((a, b) => b.added_at > a.added_at ? 1 : -1);
  const movies = L.filter(r => r.type === 'movie' && !r.watched_at).sort((a, b) => b.added_at > a.added_at ? 1 : -1);
  out.innerHTML = `<h2 class="v">À voir</h2><p class="sub">${up.length ? `${up.length} série${up.length > 1 ? 's' : ''} en cours. Touche le rond vert quand tu as fini un épisode.` : 'Aucune série en cours.'}</p>
  ${!L.length ? (S.settings.tmdb_key ? empty('Ta liste est vide. Cherche une série ou un film pour commencer.') : needKey()) : ''}
  ${up.length ? `<div class="up">${up.map(r => {
    const n = nextUp(r), d = r.data, img = d.backdrop ? `<img loading="lazy" src="${IMG}w780${esc(d.backdrop)}" alt="">` : `<div class="fb" style="--h:${hue(d.title)}"></div>`;
    return `<div class="uc">${img}${isNew(r) ? '<span class="flag">Nouvel épisode</span>' : ''}<div class="in" data-act="open" data-type="tv" data-id="${r.tmdb_id}"><div class="t">${esc(d.title)}</div><div class="ep"><b>${SE(n.s, n.e)}</b></div><small>Reste ${airedTotal(d) - seenCount(r)} épisode${airedTotal(d) - seenCount(r) > 1 ? 's' : ''}</small><div class="bar"><i style="width:${pct(r)}%"></i></div></div><button class="seen" data-act="next" data-id="${r.tmdb_id}" aria-label="J’ai vu ${esc(d.title)} ${SE(n.s, n.e)}">${ic.check}</button></div>`;
  }).join('')}</div>` : ''}
  ${notStarted.length ? `<h3>Pas encore commencées <small>${notStarted.length}</small></h3><div class="shelf">${notStarted.map(r => card(r)).join('')}</div>` : ''}
  ${movies.length ? `<h3>Films à voir <small>${movies.length}</small></h3><div class="shelf">${movies.map(r => card(r)).join('')}</div>` : ''}`;
}

function vCal(out) {
  const t = localDay(), evs = [];
  for (const r of rows()) {
    if (r.type === 'tv' && !r.dropped) {
      const d = r.data;
      if (d.next?.date) evs.push({ date: d.next.date, r, label: `${SE(d.next.s, d.next.e)}${d.next.name ? ' · ' + d.next.name : ''}`, seen: false });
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
  ${past.length ? `<h3>Sorti ces 7 derniers jours</h3>${block(past.reverse())}` : ''}`;
}

function vList(out, keep) {
  const U = S.ui, tv = U.seg === 'tv', all = rows().filter(r => r.type === U.seg);
  const custom = [...new Set(rows().flatMap(r => r.lists))].sort((a, b) => a.localeCompare(b, 'fr'));
  const opts = (tv ? [['all', 'Toutes'], ['watching', 'En cours'], ['plan', 'À commencer'], ['uptodate', 'À jour'], ['done', 'Terminées'], ['dropped', 'Abandonnées']] : [['all', 'Tous'], ['plan', 'À voir'], ['done', 'Vus']])
    .concat([['fav', 'Favoris']], custom.map(c => ['l:' + c, c]));
  if (!opts.some(o => o[0] === U.filt)) U.filt = 'all';
  if (!keep || !$('#lgrid')) {
    out.innerHTML = `<h2 class="v">Ma liste</h2><p class="sub" id="lcount"></p>
    <div class="seg" role="group" aria-label="Type"><button data-act="seg" data-k="tv" aria-pressed="${tv}">Séries</button><button data-act="seg" data-k="movie" aria-pressed="${!tv}">Films</button></div>
    <div class="chips" id="lchips"></div>
    <div class="row2"><input class="field" id="lq" type="search" placeholder="Filtrer par titre" aria-label="Filtrer par titre" value="${esc(U.q)}"><select class="field" id="lsort" aria-label="Trier"><option value="recent">Récents</option><option value="az">A → Z</option><option value="rating">Ma note</option><option value="added">Date d’ajout</option></select></div>
    <div id="lgrid"></div>`;
    $('#lq').oninput = e => { U.q = e.target.value; render(); };
    $('#lsort').value = U.sort; $('#lsort').onchange = e => { U.sort = e.target.value; render(); };
  }
  $('#lchips').innerHTML = opts.map(([k, l]) => `<button class="chip" data-act="filt" data-k="${esc(k)}" aria-pressed="${U.filt === k}">${esc(l)}</button>`).join('');
  let arr = all.filter(r => U.filt === 'all' ? true : U.filt === 'fav' ? r.fav : U.filt.startsWith('l:') ? r.lists.includes(U.filt.slice(2)) : status(r) === U.filt);
  if (U.q) { const q = U.q.toLowerCase(); arr = arr.filter(r => r.data.title.toLowerCase().includes(q) || (r.data.original || '').toLowerCase().includes(q)); }
  const sorters = { recent: (a, b) => (b.last_at || b.added_at) > (a.last_at || a.added_at) ? 1 : -1, az: (a, b) => a.data.title.localeCompare(b.data.title, 'fr'), rating: (a, b) => b.rating - a.rating, added: (a, b) => b.added_at > a.added_at ? 1 : -1 };
  arr.sort(sorters[U.sort]);
  $('#lcount').textContent = `${all.length} ${tv ? 'série' : 'film'}${all.length > 1 ? 's' : ''} dans ta liste`;
  $('#lgrid').innerHTML = arr.length ? `<div class="grid">${arr.map(r => card(r)).join('')}</div>` : (all.length ? '<p class="mut">Aucun titre dans ce filtre.</p>' : empty(tv ? 'Aucune série pour l’instant.' : 'Aucun film pour l’instant.'));
}

let dTimer, dSeq = 0;
function vDisc(out, keep) {
  if (!S.settings.tmdb_key) { out.innerHTML = `<h2 class="v">Découvrir</h2>${needKey()}`; return; }
  if (!keep || !$('#dres')) {
    out.innerHTML = `<h2 class="v">Découvrir</h2><p class="sub">Cherche une série ou un film, ou pioche dans les suggestions.</p>
    <input class="field" id="dq" type="search" placeholder="Ex. : The Bear, Dune, Lupin…" aria-label="Chercher un titre" autocomplete="off" value="${esc(S.ui.dq)}"><div id="dres"></div>`;
    $('#dq').oninput = e => { S.ui.dq = e.target.value; clearTimeout(dTimer); dTimer = setTimeout(discResults, 350); };
    discResults();
  } else discMarks();
}
function discMarks() { // rafraîchit les badges sans refaire les requêtes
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
      const res = j.results.filter(x => x.media_type === 'tv' || x.media_type === 'movie').map(fromSearch);
      box.innerHTML = res.length ? `<h3>Résultats</h3><div class="grid">${res.map(tile).join('')}</div>` : '<p class="mut">Aucun résultat sur TMDB pour cette recherche.</p>';
      return;
    }
    box.innerHTML = '<p class="mut"><span class="spin"></span> Chargement des suggestions…</p>';
    const seeds = rows().filter(r => r.fav || r.rating >= 4 || status(r) === 'watching').sort((a, b) => (b.rating + b.fav * 3) - (a.rating + a.fav * 3)).slice(0, 4);
    const [trend, ...recs] = await Promise.all([tm('/trending/all/week'), ...seeds.map(r => tm(`/${r.type}/${r.tmdb_id}/recommendations`).catch(() => ({ results: [] })))]);
    if (seq !== dSeq) return;
    const seen = new Set(), pick = list => list.map(x => fromSearch({ ...x, media_type: x.media_type || (x.first_air_date !== undefined ? 'tv' : 'movie') })).filter(x => (x.type === 'tv' || x.type === 'movie') && !S.shows.has(kShow(x.type, x.tmdb_id)) && !seen.has(x.type + x.tmdb_id) && seen.add(x.type + x.tmdb_id));
    const rec = pick(recs.flatMap((j, i) => j.results.slice(0, 8).map(x => ({ ...x, media_type: x.media_type || seeds[i].type }))));
    const tr = pick(trend.results);
    box.innerHTML = `${rec.length ? `<h3>Pour toi <small>d’après ${esc(seeds.map(s => s.data.title).slice(0, 2).join(', '))}${seeds.length > 2 ? '…' : ''}</small></h3><div class="shelf">${rec.slice(0, 20).map(tile).join('')}</div>` : ''}
      <h3>Tendances de la semaine</h3><div class="grid">${tr.map(tile).join('')}</div>`;
  } catch (e) { if (seq === dSeq) box.innerHTML = `<p class="mut">${/401/.test(e.message) ? 'Ta clé TMDB est refusée : vérifie-la dans Profil.' : 'TMDB ne répond pas. Vérifie ta connexion.'}</p>`; }
}

function vProfile(out) {
  const L = rows(), tv = L.filter(r => r.type === 'tv'), mv = L.filter(r => r.type === 'movie' && r.watched_at);
  const rt = new Map(tv.map(r => [r.tmdb_id, r.data.runtime || 40]));
  const ev = []; // historique
  for (const [id, m] of S.eps) { const r = S.shows.get(kShow('tv', id)); if (!r) continue; for (const [k, w] of m) { const [s, e] = k.split(':').map(Number); ev.push({ w, r, label: SE(s, e) }); } }
  for (const r of mv) ev.push({ w: r.watched_at, r, label: 'Film' });
  ev.sort((a, b) => a.w < b.w ? 1 : -1);
  const epsN = ev.length - mv.length;
  const min = ev.reduce((a, x) => a + (x.r.type === 'tv' ? rt.get(x.r.tmdb_id) : (x.r.data.runtime || 110)), 0);
  const d = Math.floor(min / 1440), h = Math.floor(min % 1440 / 60);
  const now = new Date(), months = [];
  for (let i = 11; i >= 0; i--) { const dt = new Date(now.getFullYear(), now.getMonth() - i, 1); months.push({ k: `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}`, l: dt.toLocaleDateString('fr-FR', { month: 'narrow' }), n: 0 }); }
  const mi = new Map(months.map(m => [m.k, m]));
  for (const x of ev) { const dt = new Date(x.w); const m = mi.get(`${dt.getFullYear()}-${pad(dt.getMonth() + 1)}`); if (m) m.n++; }
  const mmax = Math.max(1, ...months.map(m => m.n)), cur = months[11];
  const g = {}; for (const r of L) { if (r.type === 'tv' ? !seenCount(r) : !r.watched_at) continue; for (const x of (r.data.genres || []).slice(0, 2)) g[x] = (g[x] || 0) + 1; }
  const gs = Object.entries(g).sort((a, b) => b[1] - a[1]).slice(0, 8), gm = gs[0]?.[1] || 1;
  const byDay = new Map(); for (const x of ev.slice(0, S.ui.hist)) { const k = localDay(new Date(x.w)); (byDay.get(k) || byDay.set(k, []).get(k)).push(x); }
  const cloud = S.mode === 'cloud';
  out.innerHTML = `<h2 class="v">Profil</h2><p class="sub">${cloud ? `Connecté : ${esc(S.user.email)} · synchronisé sur tous tes appareils` : 'Mode sans compte : ta liste reste sur cet appareil'}</p>
  <div class="stats"><div class="stat big"><b>${d ? d + ' j ' : ''}${h} h</b><span>passées devant l’écran</span></div>
   <div class="stat"><b>${epsN}</b><span>épisodes vus</span></div><div class="stat"><b>${mv.length}</b><span>films vus</span></div>
   <div class="stat"><b>${cur.n}</b><span>vus en ${new Date().toLocaleDateString('fr-FR', { month: 'long' })}</span></div>
   <div class="stat"><b>${tv.filter(r => ['done', 'uptodate'].includes(status(r))).length}</b><span>séries terminées ou à jour</span></div></div>
  <h3>12 derniers mois <small>épisodes et films</small></h3>
  <div class="months">${months.map(m => `<div><s style="height:${100 * m.n / mmax}%">${m.n ? `<em>${m.n}</em>` : ''}</s>${esc(m.l)}</div>`).join('')}</div>
  <h3>Genres préférés</h3>${gs.length ? `<div class="gen">${gs.map(([k, n]) => `<div><span>${esc(k)}</span><s style="width:${Math.max(4, 100 * n / gm)}%"></s><em>${n}</em></div>`).join('')}</div>` : '<p class="mut">Coche des épisodes ou des films pour voir tes genres.</p>'}
  <h3>Historique</h3>${ev.length ? `<div class="hist">${[...byDay].map(([k, xs]) => `<h4>${k === localDay() ? 'Aujourd’hui' : fmt(k, { weekday: 'long', day: 'numeric', month: 'long' })}</h4>${xs.map(x => `<button class="ev" data-act="open" data-type="${x.r.type}" data-id="${x.r.tmdb_id}">${poster(x.r, { size: 'w92', badges: false })}<div><b>${esc(x.r.data.title)}</b><span>${esc(x.label)}</span></div><time>${new Date(x.w).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</time></button>`).join('')}`).join('')}</div>${ev.length > S.ui.hist ? '<div class="acts"><button class="sec" data-act="morehist">Voir plus</button></div>' : ''}` : '<p class="mut">Rien pour l’instant.</p>'}
  <h3>Réglages</h3>
  <div class="panel"><h4>Clé TMDB</h4><p class="mut">Gratuite : crée un compte sur themoviedb.org, puis Paramètres › API. Colle la « clé API » ou le « jeton d’accès en lecture ».${cloud ? ' Elle est enregistrée avec ton compte : à faire une seule fois.' : ''}</p>
   <form id="fkey" class="row2" style="margin:0"><input class="field" id="key" type="password" autocomplete="off" placeholder="${S.settings.tmdb_key ? 'Clé enregistrée (colle une nouvelle clé pour la remplacer)' : 'Clé API TMDB'}"><button class="pri">Enregistrer</button></form>
   <p class="mut" style="margin:8px 0 0"><a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener">Ouvrir la page des clés TMDB</a></p></div>
  ${cloud ? `<div class="panel"><h4>Lecteur IPTV</h4><p class="mut">Pour que le lecteur IPTV coche tout seul les épisodes que tu regardes, colle ces trois valeurs dans ses réglages. Garde le jeton pour toi : il permet d’ajouter des épisodes vus à ta liste.</p>
   ${[['Adresse', CONFIG.supabaseUrl], ['Clé publique', CONFIG.supabaseAnonKey], ['Jeton', S.settings.sync_token]].map(([l, v]) => `<div class="mut" style="margin-top:10px">${l}</div><div class="kv"><code>${esc(v)}</code><button class="sec" data-act="copy" data-v="${esc(v)}">Copier</button></div>`).join('')}
   <div class="acts"><button class="ghost danger" data-act="regen">Changer le jeton</button></div></div>` : ''}
  <div class="panel"><h4>Importer</h4><p class="mut">Accepte : l’export de TV Time (fichiers CSV de ta demande de données, celui des épisodes vus), une sauvegarde de Générique, ou celle de la première version sur Claude. Les titres sont retrouvés sur TMDB.</p>
   <label class="sec" style="cursor:pointer;min-height:44px">Choisir des fichiers<input id="imp" type="file" accept=".csv,.json,.txt,text/csv,application/json" multiple hidden></label>
   <details style="margin-top:12px"><summary class="mut" style="cursor:pointer">Coller une sauvegarde de la première version</summary><textarea class="field" id="impt" style="margin-top:8px"></textarea><div class="acts"><button class="sec" data-act="importtext">Importer le texte</button></div></details>
   <p class="mut" id="impst" style="margin-top:10px" role="status">${esc(S.ui.imp || '')}</p></div>
  <div class="panel"><h4>Sauvegarde</h4><p class="mut">Télécharge toute ta liste (séries, épisodes vus, notes) dans un fichier.</p><button class="sec" data-act="export">Télécharger ma sauvegarde</button></div>
  <div class="acts">${cloud ? '<button class="ghost" data-act="logout">Se déconnecter</button>' : (CONFIG.supabaseUrl ? '<button class="sec" data-act="login">Se connecter pour synchroniser</button>' : '<span class="mut">Synchronisation entre appareils : renseigne Supabase dans config.js (voir le guide).</span>')}</div>
  <p class="mut" style="margin-top:28px">Données et images : <a href="https://www.themoviedb.org" target="_blank" rel="noopener">TMDB</a>. Ce produit utilise l’API TMDB mais n’est ni approuvé ni certifié par TMDB.</p>`;
  $('#fkey').onsubmit = async e => {
    e.preventDefault(); const v = $('#key').value.trim(); if (!v) return;
    S.settings.tmdb_key = v; tmCache.clear();
    try { await tm('/configuration'); } catch (err) { toast(/401/.test(err.message) ? 'TMDB refuse cette clé' : 'Impossible de vérifier la clé'); return; }
    try { await B.saveSettings({ tmdb_key: v }); } catch (err) { fail(err); }
    toast('Clé TMDB enregistrée'); render(); refreshStale();
  };
  $('#imp').onchange = e => importFiles([...e.target.files]);
}

/* ================================================================ fiche détaillée */
async function openDetail(type, id) {
  id = +id;
  S.ui.open = { type, id, tmp: null }; S.ui.openSeasons = new Set(); S.ui.confirmDel = false;
  const r = S.shows.get(kShow(type, id));
  if (!r) {
    S.ui.open.tmp = rowIn({ type, tmdb_id: id, data: { title: '' } });
    renderDetail();
    try { S.ui.open.tmp.data = await fetchFull(type, id); } catch { toast('TMDB ne répond pas'); }
  } else if (type === 'tv') { const n = nextUp(r); if (n) S.ui.openSeasons.add(n.s); }
  if (S.ui.open?.id === id) { renderDetail(true); }
  for (const s of S.ui.openSeasons) loadSeason(id, s);
}
function closeSheet() { S.ui.open = null; $('#ov').classList.remove('open'); document.documentElement.style.overflow = ''; }
async function loadSeason(id, n) {
  const k = id + ':' + n; if (S.seasonCache.has(k)) return;
  S.seasonCache.set(k, 'loading');
  try { const j = await tm(`/tv/${id}/season/${n}`); S.seasonCache.set(k, j.episodes || []); } catch { S.seasonCache.delete(k); }
  if (S.ui.open?.id === id) renderDetail();
}
function renderDetail(first) {
  const o = S.ui.open; if (!o) return;
  const r = S.shows.get(kShow(o.type, o.id)) || o.tmp, inList = S.shows.has(kShow(o.type, o.id)), d = r.data, sh = $('#sheet');
  const y = sh.scrollTop, tv = o.type === 'tv';
  const st = inList ? status(r) : '', n = tv && inList ? nextUp(r) : null;
  const meta = [tv ? 'Série' : 'Film', d.year, (d.genres || []).slice(0, 2).join(', '), d.network, d.runtime ? `${d.runtime} min${tv ? ' / ép.' : ''}` : '', tv ? TVST[d.status] : ''].filter(Boolean);
  const lists = [...new Set(rows().flatMap(x => x.lists))].sort((a, b) => a.localeCompare(b, 'fr'));
  const seasonsHtml = !tv ? '' : (d.seasons || []).map(se => {
    const airedN = (aired(d).find(a => a[0] === se.n) || [0, 0])[1];
    let c = 0; for (let e = 1; e <= airedN; e++) if (isSeen(o.id, se.n, e)) c++;
    const open = S.ui.openSeasons.has(se.n), eps = S.seasonCache.get(o.id + ':' + se.n);
    const list = Array.isArray(eps) ? eps : Array.from({ length: se.count }, (_, i) => ({ episode_number: i + 1 }));
    return `<details class="season" data-s="${se.n}" ${open ? 'open' : ''}><summary><b>Saison ${se.n}</b><span class="mut">${c}/${airedN}${se.count > airedN ? ` · ${se.count - airedN} à venir` : ''}</span>${inList && airedN ? `<button class="sec" data-act="season" data-s="${se.n}">${c >= airedN ? 'Tout décocher' : 'Saison vue'}</button>` : ''}</summary>
    ${open ? `<div class="eps">${eps === 'loading' ? '<p class="mut"><span class="spin"></span></p>' : ''}${list.map(ep => {
      const e = ep.episode_number, ok = e <= airedN, on = isSeen(o.id, se.n, e);
      return `<div class="epr"><div class="st">${ep.still_path ? `<img loading="lazy" src="${IMG}w300${esc(ep.still_path)}" alt="">` : ''}</div><div><b>${e}. ${esc(ep.name || 'Épisode ' + e)}</b><span>${ep.air_date ? (ok ? fmt(ep.air_date, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Sortie le ' + fmt(ep.air_date, { day: 'numeric', month: 'long' })) : ''}${ep.runtime ? ` · ${ep.runtime} min` : ''}</span>${inList && ok && !on ? `<br><button class="upto" data-act="upto" data-s="${se.n}" data-e="${e}">Vu jusqu’ici</button>` : ''}</div>
      ${inList ? `<button class="chk ${on ? 'on' : ''}" data-act="ep" data-s="${se.n}" data-e="${e}" aria-pressed="${on}" aria-label="Épisode ${e} vu" ${ok ? '' : 'disabled'}>${ic.check}</button>` : '<span></span>'}</div>`;
    }).join('')}</div>` : ''}</details>`;
  }).join('');
  sh.innerHTML = `<button class="close" data-act="close" aria-label="Fermer">${ic.x}</button>
  <div class="hero">${d.backdrop ? `<img src="${IMG}w1280${esc(d.backdrop)}" alt="">` : ''}</div>
  <div class="dh">${poster(r, { size: 'w342' })}<div><h2>${esc(d.title || '…')}</h2><p class="mut" style="margin:6px 0 0">${esc(meta.join(' · '))}</p></div></div>
  <div class="db">
   <div class="acts">${!inList ? `<button class="pri" data-act="add">${ic.plus} Ajouter à ma liste</button>${!tv ? '<button class="sec" data-act="addseen">Déjà vu</button>' : ''}` :
      tv ? `${n ? `<button class="pri" data-act="nextd">${ic.check} Vu ${SE(n.s, n.e)}</button>` : `<span class="sec" style="cursor:default">${esc(STL[st])}</span>`}<button class="sec ${r.fav ? 'on' : ''}" data-act="fav" aria-pressed="${r.fav}">${ic.heart} Favori</button><button class="sec" data-act="drop">${r.dropped ? 'Reprendre' : 'Abandonner'}</button>` :
        `<button class="pri" data-act="movie">${r.watched_at ? 'Marquer comme non vu' : `${ic.check} Marquer comme vu`}</button><button class="sec ${r.fav ? 'on' : ''}" data-act="fav" aria-pressed="${r.fav}">${ic.heart} Favori</button>`}
    ${inList ? `<button class="ghost danger" data-act="del">${S.ui.confirmDel ? 'Confirmer le retrait' : 'Retirer'}</button>` : ''}</div>
   ${inList && tv ? `<p><b>${esc(STL[st])}</b> · ${seenCount(r)}/${airedTotal(d)} épisodes vus${d.next?.date ? ` · prochain épisode le ${fmt(d.next.date, { day: 'numeric', month: 'long' })}` : ''}</p>` : ''}
   ${inList && !tv && r.watched_at ? `<p>Vu le ${fmt(r.watched_at, { day: 'numeric', month: 'long', year: 'numeric' })}</p>` : ''}
   ${!tv && d.release && daysFrom(d.release) > 0 ? `<p>Sortie le ${fmt(d.release, { day: 'numeric', month: 'long', year: 'numeric' })}</p>` : ''}
   ${d.overview ? `<p>${esc(d.overview)}</p>` : ''}
   ${inList ? `<div class="stars" role="group" aria-label="Ma note">${[1, 2, 3, 4, 5].map(i => `<button data-act="rate" data-n="${i}" class="${r.rating >= i ? 'on' : ''}" aria-label="${i} sur 5">★</button>`).join('')}</div>
   <h3 style="margin-top:20px">Mes listes</h3><div class="lists">${lists.map(l => `<button class="chip" data-act="tlist" data-l="${esc(l)}" aria-pressed="${r.lists.includes(l)}">${esc(l)}</button>`).join('')}<form id="nlist"><input id="nl" placeholder="Nouvelle liste" maxlength="40" aria-label="Nom de la nouvelle liste"><button class="sec">Créer</button></form></div>
   <h3 style="margin-top:20px">Ma note perso</h3><textarea class="field" id="note" placeholder="Ce que tu en as pensé, où tu l’as vu, avec qui…">${esc(r.note)}</textarea>` : ''}
   ${tv ? `<h3>Épisodes</h3>${seasonsHtml || '<p class="mut">Pas d’épisodes connus.</p>'}` : ''}
   <div id="similar"></div>
  </div>`;
  $('#ov').classList.add('open'); document.documentElement.style.overflow = 'hidden';
  sh.scrollTop = first ? 0 : y;
  for (const det of sh.querySelectorAll('details.season')) det.addEventListener('toggle', () => { const s = +det.dataset.s; if (det.open) { if (S.ui.openSeasons.has(s)) return; S.ui.openSeasons.add(s); loadSeason(o.id, s); renderDetail(); } else S.ui.openSeasons.delete(s); });
  const nf = $('#nlist'); if (nf) nf.onsubmit = e => { e.preventDefault(); const v = $('#nl').value.trim(); if (!v) return; if (!r.lists.includes(v)) r.lists = [...r.lists, v]; saveShowSoon(r, 0); render(); };
  const nt = $('#note'); if (nt) nt.oninput = () => { r.note = nt.value; saveShowSoon(r, 1000); };
  similar(o);
}
const simCache = new Map();
async function similar(o) {
  const k = o.type + o.id, box = $('#similar'); if (!box || !S.settings.tmdb_key) return;
  try {
    if (!simCache.has(k)) simCache.set(k, (await tm(`/${o.type}/${o.id}/recommendations`)).results.slice(0, 16).map(x => fromSearch({ ...x, media_type: x.media_type || o.type })));
    const L = simCache.get(k); if (!L.length || S.ui.open?.id !== o.id) return;
    $('#similar').innerHTML = `<h3>Dans le même genre</h3><div class="shelf">${L.map(x => card(S.shows.get(kShow(x.type, x.tmdb_id)) || x, x.data.year)).join('')}</div>`;
  } catch { }
}

/* ================================================================ import / export */
function parseCSV(t) {
  t = t.replace(/^﻿/, '');
  const first = t.split('\n')[0], dl = (first.split(';').length > first.split(',').length) ? ';' : ',';
  const out = []; let row = [], f = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === dl) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(f); f = ''; if (row.some(x => x !== '')) out.push(row); row = []; }
    else f += c;
  }
  row.push(f); if (row.some(x => x !== '')) out.push(row);
  const head = (out.shift() || []).map(h => h.trim().toLowerCase());
  return out.map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] || '').trim()])));
}
const pickCol = (row, names) => { for (const n of names) if (row[n] !== undefined && row[n] !== '') return row[n]; return ''; };
const toISO = v => { if (!v) return new Date().toISOString(); const d = new Date(/^\d+$/.test(v) ? +v * (v.length <= 10 ? 1000 : 1) : v.replace(' ', 'T')); return isNaN(d) ? new Date().toISOString() : d.toISOString(); };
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
  if (!S.settings.tmdb_key) { toast('Ajoute d’abord ta clé TMDB'); return; }
  for (const f of files) {
    const txt = await f.text();
    if (/^\s*[{[]/.test(txt)) await importJSON(txt); else await importCSV(txt, f.name);
  }
  render();
}
async function importCSV(txt, name) {
  const data = parseCSV(txt); if (!data.length) { status$(`${name} : fichier vide`); return; }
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
      for (const [s, e, w] of g.eps) if (!m.has(s + ':' + e)) { m.set(s + ':' + e, w); add.push({ tmdb_id: id, season: s, episode: e, watched_at: w, ...(S.mode === 'cloud' ? { source: 'import' } : {}) }); }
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
async function importJSON(txt) {
  let v; try { v = JSON.parse(txt); } catch { status$('Fichier illisible'); return; }
  if (v.app === 'generique' && v.version === 2) { // sauvegarde de cette app
    for (const r of v.shows || []) { const x = rowIn(r); S.shows.set(kShow(x.type, x.tmdb_id), x); await B.saveShow(x); }
    const add = []; for (const x of v.episodes || []) if (!isSeen(x.tmdb_id, x.season, x.episode)) { epMap(x.tmdb_id).set(x.season + ':' + x.episode, x.watched_at); add.push(x); }
    if (add.length) await B.addEps(add);
    status$(`Sauvegarde restaurée : ${(v.shows || []).length} titres.`); render(); return;
  }
  const items = Array.isArray(v) ? v : v.items; if (!Array.isArray(items)) { status$('Format non reconnu'); return; }
  let i = 0; const miss = [];
  for (const it of items) { // première version (Claude) : titres + épisodes cochés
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
  const cur = o ? S.shows.get(kShow(o.type, o.id)) : null;
  switch (a) {
    case 'open': openDetail(b.dataset.type, b.dataset.id); break;
    case 'close': closeSheet(); break;
    case 'next': case 'nextd': {
      const id = a === 'next' ? +b.dataset.id : o.id, r = S.shows.get(kShow('tv', id)), n = r && nextUp(r); if (!n) return;
      await markEps(id, [[n.s, n.e]], true);
      toast(`${r.data.title} ${SE(n.s, n.e)} vu`, () => markEps(id, [[n.s, n.e]], false));
      break;
    }
    case 'ep': { const s = +b.dataset.s, ep = +b.dataset.e; markEps(o.id, [[s, ep]], !isSeen(o.id, s, ep)); break; }
    case 'upto': { const list = airedUpTo(cur, +b.dataset.s, +b.dataset.e); const done = await markEps(o.id, list, true); if (done.length) toast(`${done.length} épisode${done.length > 1 ? 's' : ''} marqué${done.length > 1 ? 's' : ''} comme vu${done.length > 1 ? 's' : ''}`, () => markEps(o.id, done, false)); break; }
    case 'season': {
      e.preventDefault(); const s = +b.dataset.s, c = (aired(cur.data).find(x => x[0] === s) || [0, 0])[1], list = Array.from({ length: c }, (_, i) => [s, i + 1]);
      const all = list.every(([x, y]) => isSeen(o.id, x, y)); const done = await markEps(o.id, list, !all);
      toast(all ? `Saison ${s} décochée` : `Saison ${s} marquée comme vue`, () => markEps(o.id, done, all)); break;
    }
    case 'movie': cur.watched_at = cur.watched_at ? null : new Date().toISOString(); if (cur.watched_at) cur.last_at = cur.watched_at; saveShowSoon(cur, 0); render(); break;
    case 'fav': cur.fav = !cur.fav; saveShowSoon(cur, 0); render(); break;
    case 'drop': cur.dropped = !cur.dropped; saveShowSoon(cur, 0); render(); break;
    case 'rate': { const n = +b.dataset.n; cur.rating = cur.rating === n ? 0 : n; saveShowSoon(cur, 0); render(); break; }
    case 'tlist': { const l = b.dataset.l; cur.lists = cur.lists.includes(l) ? cur.lists.filter(x => x !== l) : [...cur.lists, l]; saveShowSoon(cur, 0); render(); break; }
    case 'del': if (S.ui.confirmDel) { S.ui.confirmDel = false; removeShow(cur); } else { S.ui.confirmDel = true; renderDetail(); } break;
    case 'add': await addToList(o.type, o.id); break;
    case 'addseen': await addToList(o.type, o.id, true); break;
    case 'quickadd': b.disabled = true; await addToList(b.dataset.type, +b.dataset.id); break;
    case 'seg': S.ui.seg = b.dataset.k; S.ui.filt = 'all'; $('#view').dataset.v = ''; render(); break;
    case 'filt': S.ui.filt = b.dataset.k; render(); break;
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
addEventListener('keydown', e => { if (e.key === 'Escape' && S.ui.open) closeSheet(); });
addEventListener('hashchange', () => { closeSheet(); render(); scrollTo(0, 0); });
document.addEventListener('visibilitychange', () => { // revenir sur l'app = récupérer ce qui a changé ailleurs (autre appareil, lecteur IPTV)
  if (document.visibilityState === 'visible' && S.mode === 'cloud' && !timers.size && Date.now() - lastLoad > 30000) reload().catch(() => { });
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
    if (error) { $('#amsg').textContent = /Invalid login/i.test(error.message) ? 'Email ou mot de passe incorrect.' : /registered/i.test(error.message) ? 'Ce compte existe déjà : connecte-toi.' : /confirm/i.test(error.message) ? 'Confirme d’abord ton email (lien reçu par mail).' : error.message; return; }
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
      S.user = session.user; S.mode = 'cloud'; B = Cloud;
      // copie de secours locale pour un démarrage instantané
      try { const c = JSON.parse(localStorage.getItem('generique-cache-' + S.user.id) || 'null'); if (c) { ingest(c); render(); } } catch { }
      await reload();
      const cacheSave = () => { try { localStorage.setItem('generique-cache-' + S.user.id, JSON.stringify({ shows: rows().map(rowOut), eps: allEps(), settings: S.settings })); } catch { } };
      cacheSave(); addEventListener('pagehide', cacheSave); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') cacheSave(); });
      return;
    } catch (e) {
      console.error(e);
      const c = S.user && localStorage.getItem('generique-cache-' + S.user.id);
      if (c) { ingest(JSON.parse(c)); S.mode = 'cloud'; B = Cloud; render(); toast('Hors connexion : affichage de la dernière copie'); return; }
      authView('Connexion au serveur impossible. Vérifie ta connexion ou la configuration Supabase.'); return;
    }
  }
  S.mode = 'local'; B = Local; await reload();
}
start();
