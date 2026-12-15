'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../app/journey.js');
const R = require('../app/route.js');
const { recorder } = require('../app/flights.js');
function state() {
  return {
    plan: {
      from: { code: 'TEST', lat: 0, lon: 178 },
      to: { code: 'DEST', lat: 0, lon: -178 },
      via: [{ lat: 0, lon: 179.5 }],
      alt: 11000,
      rules: 'IFR',
    },
    fuel: { gs: 240, block: 350, takeoff: 1100, overweight: 0 },
    fromFt: 1000,
    toFt: 500,
  };
}
function memory() {
  const store = new Map();
  return { getItem: (key) => store.get(key), setItem: (k, v) => store.set(k, v) };
}
const now = Date.UTC(2026, 11, 14, 23, 10);
test('departure rolls over midnight independently of UTC arrival', () => {
  const info = M.brief(state(), R, '23:30', now);
  assert.equal(info.end.days, 1);
  assert.equal(M.clock(info.end.stamp), '00:30 UTC');
  assert.equal(info.legs[1].course, 90);
  assert.equal(M.departureTime('00:10', now), now + 3600000);
  assert.throws(() => M.departureTime('25:99', now));
  assert.equal(M.duration(3599.8), '01:00:00');
  assert.equal(M.duration(null), '—');
});
test('rehearsal honours endpoint heights and includes exact profile breakpoints', () => {
  const info = M.brief(state(), R, '', now);
  const samples = M.rehearsal(info, R);
  for (const d of [info.profile.toc, info.profile.tod]) {
    const p = M.interpolate(samples, d * info.secondsPerNm, R);
    assert.ok(Math.abs(p.mslM - 11000 * 0.3048) < 1e-6);
  }
  assert.equal(samples[0].mslM, 304.8);
  assert.equal(samples.at(-1).mslM, 152.4);
  assert.ok(samples.every((p, i) => !i || p.seconds > samples[i - 1].seconds));
  assert.equal(M.interpolate(samples, 1e8, R), samples.at(-1));
  assert.equal(M.interpolate(samples, -1, R), samples[0]);
});
test('no large longitude jumps during playback', () => {
  const samples = [
    { lat: 0, lon: 179, seconds: 0, mslM: null },
    { lat: 1, lon: -179, seconds: 2, mslM: 50 },
  ];
  const point = M.interpolate(samples, 1, R);
  assert.equal(Math.abs(point.lon), 180);
  assert.equal(point.mslM, null);
  assert.equal(M.project(samples, R)[1].x, 2);
});
test('missing speed and airport heights are explicit', () => {
  const info = M.brief({ ...state(), fuel: null, toFt: null }, R, '', now);
  assert.equal(info.end.seconds, null);
  assert.equal(info.end.stamp, null);
  assert.ok(info.warnings.some((w) => w.includes('TOD')));
  assert.ok(info.warnings.some((w) => w.includes('скорость')));
});
test('checklist is scoped to the current plan and loading', () => {
  const storage = memory(),
    checks = M.checklist(storage);
  const { signature } = M.brief(state(), R, '', now);
  checks.open(signature);
  checks.set(2, true);
  assert.ok(M.checklist(storage).open(signature).has(2));
  const edited = state();
  edited.fuel.takeoff++;
  const next = M.brief(edited, R, '', now).signature;
  assert.equal(checks.open(next).size, 0);
  checks.set(0, true);
  checks.clear();
  assert.equal(checks.open(next).size, 0);
});
test('stats exclude estimated touchdowns from measured ratio', () => {
  const rows = [
    { route: 'TEST → DEST', end: now, minutes: 80, nm: 180, exact: true, rate: 0.7 },
    { route: 'DEST → TEST', end: now - 86400000 * 20, minutes: 60, nm: 200, exact: false, rate: 2 },
  ];
  const stats = M.stats(rows);
  assert.equal(stats.airports.size, 2);
  assert.equal(stats.longest, rows[1]);
  assert.equal(stats.measured, 1);
  assert.equal(stats.soft, 1);
  assert.equal(M.filter(rows, 'test', 7, now).length, 1);
  assert.equal(M.filter(rows, 'zzzz', 0, now).length, 0);
});
test('CSV escapes formula prefixes and quotes', () => {
  const csv = M.csv([{ end: now, route: '=TEST "A"', minutes: 5, nm: 2, rate: null }]);
  assert.ok(csv.includes("'=TEST "));
  assert.ok(csv.includes('""A""'));
  assert.equal(csv.split('\r\n').length, 2);
});
function record(storage, seconds, offset = 0, gap = false) {
  const tracks = M.tracks(storage, R);
  const log = recorder(storage, R);
  for (let i = 0; i <= seconds + 10; i++) {
    const fix =
      gap && i >= 20 && i < 28
        ? null
        : {
            timeMs: offset + i * 1000,
            lat: 50 + i * 0.0001,
            lon: 20,
            mslM: i,
            groundMps: 60,
            onGround: i === 0 || i > seconds,
            source: 'MSFS',
          };
    const row = log.sample(fix, state().plan, null);
    tracks.push(fix, row);
  }
  return tracks;
}
test('retains the beginning and landing during long-flight decimation', () => {
  const storage = memory();
  record(storage, 4000);
  const tracks = M.tracks(storage, R);
  const samples = tracks.get(4001000);
  assert.ok(samples.length <= 900);
  assert.equal(samples[0].seconds, 0);
  assert.equal(samples.at(-1).seconds, 4000);
  assert.equal(samples.at(-31).seconds, 3970);
  assert.ok(M.validTrack({ samples, end: 4001000 }));
  tracks.remove(4001000);
  assert.equal(M.tracks(storage, R).get(4001000), undefined);
  assert.equal(recorder(storage, R).entries().length, 1);
});
test('rejects gaps, short flights and damaged local records', () => {
  const storage = memory();
  assert.equal(record(storage, 60, 0, true).get(61000), undefined);
  assert.equal(record(storage, 12).get(13000), undefined);
  assert.equal(M.validTrack({ end: 42, samples: [{}, {}] }), false);
  assert.equal(M.tracks({ getItem: () => '{bad' }, R).temporary(), true);
});
test('oldest tracks expire independently from logbook rows', () => {
  const storage = memory();
  for (let i = 0; i < 10; i++) record(storage, 45, 100000 * i);
  const tracks = M.tracks(storage, R);
  assert.equal(tracks.get(46000), undefined);
  assert.ok(tracks.get(946000));
  assert.equal(recorder(storage, R).entries().length, 10);
});
test('storage quota failures preserve the in-memory track', () => {
  const tracks = record(
    {
      getItem() {},
      setItem() {
        throw Error('quota');
      },
    },
    50,
  );
  assert.ok(tracks.temporary());
  assert.ok(tracks.get(51000));
});
