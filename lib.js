// Générique — fonctions sans état, partagées par app.js et testées par node --test (tests/lib.test.mjs).

export const pad = n => String(n).padStart(2, '0');

/** Épisodes déjà diffusés par saison : [[saison, nombre]] (d = fiche TMDB normalisée). */
export function aired(d) {
  const L = d.last_air;
  return (d.seasons || []).filter(x => x.n > 0).map(x => [x.n, !L ? 0 : x.n < L.s ? x.count : x.n === L.s ? Math.min(x.count, L.e) : 0]);
}
export const airedTotal = d => aired(d).reduce((a, [, c]) => a + c, 0);

/** CSV (virgules ou points-virgules, guillemets, BOM) -> objets par nom de colonne (en minuscules). */
export function parseCSV(t) {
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
export const pickCol = (row, names) => { for (const n of names) if (row[n] !== undefined && row[n] !== '') return row[n]; return ''; };
/** Date d'un export (ISO, « 2024-01-02 20:00:00 », secondes ou millisecondes) -> ISO ; maintenant si illisible. */
export const toISO = v => { if (!v) return new Date().toISOString(); const d = new Date(/^\d+$/.test(v) ? +v * (v.length <= 10 ? 1000 : 1) : v.replace(' ', 'T')); return isNaN(d) ? new Date().toISOString() : d.toISOString(); };

/** « À ce rythme » : d'après les épisodes vus ces 30 derniers jours, date où les [left] restants seront vus. */
export function paceEnd(dates, left, now = Date.now()) {
  if (!(left > 0)) return null;
  const recent = dates.filter(w => { const t = new Date(w).getTime(); return t <= now && now - t <= 30 * 864e5; }).length;
  if (recent < 2) return null;
  return new Date(now + Math.ceil(left / (recent / 30)) * 864e5);
}

/** Fichier CSV importé : 'letterboxd', 'imdb' ou 'csv' (TV Time et autres). */
export function importKind(row) {
  const h = Object.keys(row || {});
  if (h.includes('letterboxd uri')) return 'letterboxd';
  if (h.includes('const') && (h.includes('your rating') || h.includes('title type'))) return 'imdb';
  return 'csv';
}
/** Note Letterboxd (0,5 à 5) ou IMDb (1 à 10) -> étoiles (0 à 5). */
export const starsFrom = (v, scale = 5) => { const n = parseFloat(String(v ?? '').replace(',', '.')); if (!n) return 0; return Math.max(1, Math.min(5, Math.round(scale === 10 ? n / 2 : n))); };

/** Export Trakt (watched-movies.json, watched-shows.json, history.json) -> films et séries vus. */
export function traktItems(v) {
  const movies = [], shows = new Map();
  for (const x of Array.isArray(v) ? v : []) {
    const date = x.last_watched_at || x.watched_at || x.rated_at || '';
    if (x.movie?.ids) movies.push({ tmdb: x.movie.ids.tmdb || 0, title: x.movie.title || '', year: String(x.movie.year || ''), date, rating: x.rating ? starsFrom(x.rating, 10) : 0 });
    const s = x.show;
    if (!s?.ids) continue;
    const k = s.ids.tmdb || s.title;
    const g = shows.get(k) || shows.set(k, { tmdb: s.ids.tmdb || 0, title: s.title || '', eps: [] }).get(k);
    for (const se of x.seasons || []) for (const e of se.episodes || []) g.eps.push([se.number, e.number, e.last_watched_at || date]);
    if (x.episode) g.eps.push([x.episode.season, x.episode.number, date]);
  }
  return { movies, shows: [...shows.values()] };
}

/** Partage depuis une autre appli (share_target) : fiche TMDB, identifiant IMDb, ou texte à chercher. */
export function sharedTarget(params) {
  const g = k => params.get(k) || '';
  const all = [g('title'), g('text'), g('url')].join(' ');
  const t = all.match(/themoviedb\.org\/(tv|movie)\/(\d+)/);
  if (t) return { type: t[1], id: +t[2] };
  const i = all.match(/\b(tt\d{6,9})\b/);
  if (i) return { imdb: i[1] };
  const q = (g('title') || g('text')).replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
  return q ? { q: q.slice(0, 80) } : null;
}

/** Filtres de Ma liste : genre, décennie, durée, plateforme, note minimale. */
export function matchFilters(r, f = {}) {
  const d = r.data || {};
  if (f.genre && !(d.genres || []).includes(f.genre)) return false;
  if (f.decade) { const y = parseInt(d.year, 10); if (!y || Math.floor(y / 10) * 10 !== +f.decade) return false; }
  if (f.len) {
    const m = d.runtime || 0; if (!m) return false;
    const [a, b] = r.type === 'tv' ? [30, 50] : [95, 130];
    if ((f.len === 'court' && m >= a) || (f.len === 'moyen' && (m < a || m > b)) || (f.len === 'long' && m <= b)) return false;
  }
  if (f.prov && !(d.prov?.s || []).some(p => p.id === +f.prov)) return false;
  if (f.rating && (r.rating || 0) < +f.rating) return false;
  return true;
}

/** Couleur d'une note TMDB (0 à 10) pour le tableau des épisodes : rouge -> vert. */
export function ratingColor(v) {
  if (!(v > 0)) return 'hsl(0 0% 30%)';
  const h = Math.max(0, Math.min(130, (v - 5) * 32));
  return `hsl(${Math.round(h)} 62% ${v >= 8.5 ? 34 : 40}%)`;
}

/** Durée lisible (minutes) : « 1 h 05 », « 45 min ». */
export const dur = m => { m = Math.round(m); const h = Math.floor(m / 60), r = m % 60; return h ? `${h} h${r ? ' ' + pad(r) : ''}` : `${r} min`; };
