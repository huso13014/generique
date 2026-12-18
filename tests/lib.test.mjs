// Tests du site (sans dépendance) : node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aired, airedTotal, parseCSV, pickCol, toISO, paceEnd, importKind, starsFrom, traktItems, sharedTarget, matchFilters, ratingColor, dur } from '../lib.js';

const d = { seasons: [{ n: 0, count: 3 }, { n: 1, count: 10 }, { n: 2, count: 8 }, { n: 3, count: 8 }], last_air: { s: 2, e: 5 } };

test('épisodes diffusés', () => {
  assert.deepEqual(aired(d), [[1, 10], [2, 5], [3, 0]]);
  assert.equal(airedTotal(d), 15);
  assert.equal(airedTotal({ seasons: [{ n: 1, count: 6 }] }), 0); // rien de diffusé
});

test('CSV : guillemets, points-virgules, BOM', () => {
  const rows = parseCSV('\uFEFFtv_show_name;episode_season_number;episode_number\n"The Bear";1;2\r\n"Lupin; partie 2";2;"3"\n');
  assert.equal(rows.length, 2);
  assert.equal(rows[1].tv_show_name, 'Lupin; partie 2');
  assert.equal(pickCol(rows[0], ['show', 'tv_show_name']), 'The Bear');
  assert.equal(parseCSV('a,b\n"x ""y""",2\n')[0].a, 'x "y"');
});

test('dates des exports', () => {
  assert.equal(toISO('1700000000'), new Date(1700000000000).toISOString());
  assert.equal(toISO('1700000000000'), new Date(1700000000000).toISOString());
  assert.equal(toISO('2024-01-02 20:00:00').slice(0, 10), '2024-01-02');
  assert.ok(toISO('pas une date').endsWith('Z'));
});

test('à ce rythme, fini le…', () => {
  const now = Date.parse('2026-12-18T12:00:00Z');
  const dates = Array.from({ length: 10 }, (_, i) => new Date(now - i * 3 * 864e5).toISOString()); // 10 en 30 jours
  const end = paceEnd(dates, 20, now); // 1 épisode tous les 3 jours -> 60 jours
  assert.equal(Math.round((end - now) / 864e5), 60);
  assert.equal(paceEnd(dates.slice(0, 1), 20, now), null); // pas assez de recul
  assert.equal(paceEnd(dates, 0, now), null);
});

test('imports Letterboxd, IMDb, Trakt', () => {
  assert.equal(importKind({ date: '', name: 'Dune', year: '2021', 'letterboxd uri': 'x' }), 'letterboxd');
  assert.equal(importKind({ const: 'tt1160419', 'your rating': '8', 'title type': 'movie' }), 'imdb');
  assert.equal(importKind({ tv_show_name: 'x' }), 'csv');
  assert.equal(starsFrom('3.5'), 4);
  assert.equal(starsFrom('8', 10), 4);
  assert.equal(starsFrom(''), 0);
  const t = traktItems([
    { movie: { title: 'Dune', year: 2021, ids: { tmdb: 438631 } }, last_watched_at: '2024-03-01T20:00:00Z' },
    { show: { title: 'Severance', ids: { tmdb: 95396 } }, seasons: [{ number: 1, episodes: [{ number: 1, last_watched_at: '2024-02-01T20:00:00Z' }, { number: 2 }] }] },
  ]);
  assert.equal(t.movies[0].tmdb, 438631);
  assert.deepEqual(t.shows[0].eps.map(e => e.slice(0, 2)), [[1, 1], [1, 2]]);
});

test('partage depuis une autre appli', () => {
  const p = o => new URLSearchParams(o);
  assert.deepEqual(sharedTarget(p({ url: 'https://www.themoviedb.org/tv/95396-severance' })), { type: 'tv', id: 95396 });
  assert.deepEqual(sharedTarget(p({ text: 'Regarde ça https://www.imdb.com/title/tt11280740/' })), { imdb: 'tt11280740' });
  assert.deepEqual(sharedTarget(p({ title: 'The Bear', text: 'https://exemple.fr/x' })), { q: 'The Bear' });
  assert.equal(sharedTarget(p({})), null);
});

test('filtres de Ma liste', () => {
  const film = { type: 'movie', rating: 4, data: { genres: ['Drame'], year: '1994', runtime: 142, prov: { s: [{ id: 8 }] } } };
  assert.ok(matchFilters(film, { genre: 'Drame', decade: '1990', len: 'long', prov: '8', rating: '4' }));
  assert.ok(!matchFilters(film, { genre: 'Comédie' }));
  assert.ok(!matchFilters(film, { decade: '2000' }));
  assert.ok(!matchFilters(film, { len: 'court' }));
  assert.ok(!matchFilters(film, { rating: '5' }));
  assert.ok(matchFilters({ type: 'tv', data: { runtime: 25 } }, { len: 'court' }));
});

test('couleurs des notes et durées', () => {
  assert.match(ratingColor(9), /^hsl\(/);
  assert.notEqual(ratingColor(9), ratingColor(5));
  assert.equal(ratingColor(0), 'hsl(0 0% 30%)');
  assert.equal(dur(65), '1 h 05');
  assert.equal(dur(45), '45 min');
});
