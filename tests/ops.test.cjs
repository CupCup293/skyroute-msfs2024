'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const O = require('../app/ops.js');
const R = require('../app/route.js');
const F = require('../app/fuel.js');
const M = require('../app/journey.js');
const { recorder } = require('../app/flights.js');
function airport(code, lon, lat = 0) {
  return { code, lon, lat, name: code };
}
const a = airport('AAAA', 0),
  b = airport('BBBB', 1),
  c = airport('CCCC', 2),
  d = airport('DDDD', 3);
const lookup = (code) => [a, b, c, d].find((p) => p.code === code);
function plan(via = []) {
  return { from: a, to: d, rules: 'IFR', alt: 9000, via };
}
function close(value, expected, tolerance = 0.01) {
  assert.ok(Math.abs(value - expected) < tolerance, value + ' != ' + expected);
}
function memory() {
  const data = new Map();
  return { data, getItem: (k) => data.get(k), setItem: (k, v) => data.set(k, v) };
}
test('cross-track sign follows the oriented leg and excludes points past the end', () => {
  const north = { lat: 1, lon: 0.5 };
  const east = O.legProjection(a, b, north, R);
  close(east.cross, -60.04);
  close(east.fraction, 0.5);
  close(O.legProjection(b, a, north, R).cross, 60.04);
  close(O.legProjection(a, b, c, R).offset, R.distance(b, c));
  close(O.legProjection(a, b, d, R).fraction, 1);
  close(O.legProjection(c, d, a, R).fraction, 0);
  assert.equal(O.legProjection(a, a, c, R), null);
});
test('short dateline crossing is continuous both ways', () => {
  const west = airport('WEST', 179),
    east = airport('EAST', -179);
  const bounds = O.boundsForPath([west, east], R);
  assert.equal(bounds.maxLon - bounds.minLon, 2);
  close(O.legProjection(west, east, { lon: 180, lat: 0 }, R).fraction, 0.5);
  for (const nodes of [
    [west, east],
    [east, west],
  ]) {
    const line = JSON.parse(O.geoJSON(nodes, 'test')).features[0].geometry;
    assert.equal(line.type, 'MultiLineString');
    assert.equal(line.coordinates.length, 2);
    for (const part of line.coordinates) assert.equal(Math.abs(part[0][0] - part[1][0]), 1);
  }
});
test('navigation switches at a waypoint, supports manual leg and no ETA while parked', () => {
  const route = plan([b, c]);
  const fix = { ...b, groundMps: 1852 / 60 };
  const info = O.trackPlan(route, fix, R);
  assert.equal(info.selected.index, 1);
  close(info.remaining, R.distance(b, d));
  close(info.seconds, info.remaining * 60);
  close(info.fraction, 1 / 3);
  const manual = O.trackPlan(route, { ...fix, onGround: true }, R, 0);
  assert.equal(manual.selected.index, 0);
  assert.equal(manual.seconds, null);
  assert.equal(O.trackPlan(route, { ...fix, groundMps: 0 }, R).until, null);
  assert.throws(() => O.trackPlan(route, fix, R, 42));
  assert.throws(() => O.trackPlan(route, null, R));
});
test('audit detects long detours and reversals without modifying the plan', () => {
  const route = plan([airport('HIGH', 0, 20)]);
  const before = JSON.stringify(route);
  const report = O.inspectPlan(route, R);
  assert.ok(report.distance > report.direct * 5);
  assert.ok(report.messages.some((m) => m.reason.includes('Разворот')));
  assert.ok(report.messages.some((m) => m.reason.includes('35%')));
  assert.equal(JSON.stringify(route), before);
});
test('simplification preserves bends, endpoints and arrival options', () => {
  const route = { ...plan([b, c]), alternate: b, arrivalRunway: '09' };
  const simple = O.simplify(route, 0.1, R);
  assert.equal(simple.removed, 2);
  assert.equal(simple.plan.arrivalRunway, '09');
  assert.equal(simple.plan.alternate, b);
  assert.equal(route.via.length, 2);
  const bend = airport('BEND', 1, 1);
  assert.deepEqual(O.simplify(plan([bend]), 1, R).plan.via, [bend]);
  assert.throws(() => O.simplify(route, NaN, R));
  assert.throws(() => O.simplify(route, 100, R));
});
test('versions debounce edits, preserve named snapshots and round trip via lookup', () => {
  const storage = memory();
  let now = 100;
  const versions = O.snapshots(storage, lookup, R, () => now);
  const route = plan([{ lat: 1, lon: 1, name: 'CORNER' }]);
  route.arrivalRunway = '09';
  route.alternate = c;
  versions.record(route);
  assert.equal(versions.record(route), false);
  route.alt = 12000;
  versions.record(route);
  assert.equal(versions.list().length, 1);
  versions.record(route, ' Approach ');
  route.via[0].lat = 2;
  now += 6000;
  versions.record(route);
  const restored = O.snapshots(storage, lookup, R);
  const entries = restored.list();
  assert.equal(entries.length, 3);
  assert.equal(entries[1].title, 'Approach');
  assert.equal(entries[1].plan.via[0].lat, 1);
  assert.equal(entries[1].plan.alternate, c);
  assert.equal(entries[1].plan.arrivalRunway, '09');
  restored.remove(0);
  assert.equal(O.snapshots(storage, lookup, R).list().length, 2);
});
test('outdated airports and damaged data cannot poison other versions', () => {
  const storage = memory();
  const versions = O.snapshots(storage, lookup, R);
  versions.record(plan(), 'base');
  versions.record({ ...plan(), alternate: b }, 'new');
  const narrowed = O.snapshots(storage, (id) => (id === b.code ? null : lookup(id)), R);
  assert.deepEqual(
    narrowed.list().map((x) => x.title),
    ['base'],
  );
  assert.throws(() => O.unpack({ ...O.pack(plan(), R), via: [{ lat: 100, lon: 0 }] }, lookup, R));
  assert.deepEqual(O.snapshots({ getItem: () => '{broken' }, lookup, R).list(), []);
});
test('bounded versions and storage quota keep the session usable', () => {
  const broken = {
    setItem() {
      throw Error('quota');
    },
  };
  const versions = O.snapshots(broken, lookup, R);
  for (let i = 0; i < 60; i++) versions.record(plan(), 'version ' + i);
  assert.equal(versions.list().length, 40);
  assert.equal(versions.list()[0].title, 'version 59');
  assert.equal(versions.temporary(), true);
  const stars = O.favourites(broken, lookup);
  stars.toggle('AAAA');
  assert.ok(stars.temporary());
  assert.deepEqual(stars.list(), [a]);
});
test('airport pins and below sea level heights survive reload independently', () => {
  const storage = memory();
  const stars = O.favourites(storage, lookup);
  stars.toggle('AAAA');
  stars.toggle('BBBB');
  stars.toggle('AAAA');
  assert.throws(() => stars.toggle('NONE'));
  const heights = O.heights(storage);
  heights.update('AAAA', '-125');
  heights.update('BBBB', '0');
  heights.update('CCCC', '20001');
  const saved = O.heights(storage);
  assert.equal(saved.values.get('AAAA'), '-125');
  assert.equal(saved.values.get('BBBB'), '0');
  assert.equal(saved.values.has('CCCC'), false);
  saved.update('AAAA', '');
  assert.equal(O.heights(storage).values.has('AAAA'), false);
  assert.deepEqual(O.favourites(storage, lookup).list(), [b]);
});
test('runway ends show reciprocal wind and skip closed thresholds', () => {
  const runway = [0, 0, 0, 0.02, '09', '27', 30, 'ASP', 2200];
  const wind = { direction: 90, speed: 15 };
  const [strip] = O.windRose([runway], wind, R);
  close(strip.ends[0].wind.head, 15);
  close(strip.ends[1].wind.head, -15);
  runway[14] = 1;
  const closed = O.windRose([runway], wind, R)[0].ends[0];
  assert.ok(closed.closed);
  assert.equal(closed.wind, undefined);
  const source = { AAAA: { '09': 50, 27: 70, 42: 10, '02': null } };
  assert.deepEqual(O.suggestedHeights('AAAA', '27', source), [
    { id: '27', ft: 70 },
    { id: '09', ft: 50 },
  ]);
});
const input = { codes: 'aaaa → bbbb, cccc', turn: 20, start: Date.UTC(2026, 11, 31, 23, 55) };
test('multi-leg schedule charges taxi and reserve per leg, no final stop', () => {
  const settings = F.preset('piston');
  const trip = O.rotation(input, lookup, R, F, settings);
  const [first, second] = trip.segments;
  assert.equal(first.depart, input.start);
  assert.equal(second.depart - first.arrival, 1200000);
  assert.equal(trip.finish, second.arrival);
  close(trip.elapsed, trip.flight + 1200);
  close(trip.fuel, 2 * F.estimate(R.distance(a, b), settings).block);
  const calendar = O.calendar(trip, input.start);
  assert.match(calendar, /DTSTART:20261231T235500Z/);
  assert.match(calendar, /DTEND:20270101T/);
  assert.equal(calendar.split('BEGIN:VEVENT').length, 3);
  assert.ok(calendar.endsWith('END:VCALENDAR\r\n'));
});
test('rotation validates stops, turn times and restored board', () => {
  for (const codes of ['AAAA', 'AAAA AAAA', 'AAAA BAD', Array(8).fill('AAAA BBBB').join(' ')]) {
    assert.throws(() => O.stops(codes, lookup));
  }
  for (const turn of [-1, 721, NaN])
    assert.throws(() => O.rotation({ ...input, turn }, lookup, R, F, F.preset()));
  const storage = memory();
  const value = { codes: input.codes, date: '2026-12-31T23:55', turn: 20 };
  assert.ok(O.pinBoard(storage).save(value));
  assert.deepEqual(O.pinBoard(storage).read(), value);
  assert.equal(O.pinBoard(storage).save({ ...value, turn: Infinity }), false);
  assert.deepEqual(O.reorder([a, b, c], 1, 1), [a, c, b]);
  assert.deepEqual(O.reorder([a, b, c], 0, -1), [a, b, c]);
});
test('optimisation fixes endpoints and respects repeated airports', () => {
  const result = O.optimise('AAAA CCCC BBBB DDDD', lookup, R);
  assert.deepEqual(result.order, [a, b, c, d]);
  close(result.saved, 2 * R.distance(b, c));
  const loop = O.optimise('AAAA BBBB CCCC BBBB AAAA', lookup, R);
  assert.deepEqual(loop.order, [a, b, c, b, a]);
  assert.equal(O.optimise('AAAA DDDD', lookup, R).saved, 0);
});
const samples = [a, b, c, d].map((p, i) => ({
  ...p,
  seconds: i * 10,
  mslM: [0, 100, 100, 25][i],
  groundMps: i * 10,
}));
test('debrief splits time by measured climb, level and descent', () => {
  const info = O.analyse(samples, R, plan());
  assert.equal(info.up, 10);
  assert.equal(info.level, 10);
  assert.equal(info.down, 10);
  assert.equal(info.climb, 100);
  assert.equal(info.descent, 75);
  assert.equal(info.fastest.groundMps, 30);
  assert.equal(info.trace[3].rate, -7.5);
  close(info.worst.deviation, 0);
  close(info.distance, R.distance(a, d));
});
test('missing altitude breaks the derivative and invalid times are rejected', () => {
  const copy = samples.map((p) => ({ ...p }));
  copy[1].mslM = null;
  const info = O.analyse(copy, R);
  assert.equal(info.missing, 20);
  assert.equal(info.climb, 0);
  assert.equal(info.trace[2].rate, null);
  assert.equal(info.worst, null);
  copy[2].seconds = 10;
  assert.throws(() => O.analyse(copy, R));
  assert.throws(() => O.analyse([], R));
});
test('events exclude the threshold and preserve signed peaks across gaps', () => {
  const trace = [-5, 6, -9, null, 7, 5].map((rate, seconds) => ({ rate, seconds }));
  const events = O.intervals(trace, 'rate', 5);
  assert.deepEqual(events, [
    { start: 1, end: 2, peak: 2, value: -9, duration: 1 },
    { start: 4, end: 4, peak: 4, value: 7, duration: 0 },
  ]);
  assert.throws(() => O.intervals(trace, 'rate', -1));
  assert.throws(() => O.intervals(trace, 'lat', 5));
});
test('export escapes XML, preserves longitude order and never serializes NaN', () => {
  const xml = O.gpx(samples, '<A & B>');
  assert.match(xml, /&lt;A &amp; B&gt;/);
  assert.match(xml, /<ele>0<\/ele>/);
  const geo = JSON.parse(O.geoJSON(samples, 'flight'));
  assert.deepEqual(geo.features[0].geometry.coordinates[1], [1, 0]);
  const csv = O.telemetryCSV(O.analyse(samples, R).trace);
  assert.doesNotMatch(csv, /undefined|null|NaN/);
  assert.equal(csv.trim().split('\r\n').length, 5);
  assert.throws(() => O.gpx([a, { lat: 99, lon: 0 }], 'bad'));
});
test('brief data loss keeps track and log in sync, long gaps reset both', () => {
  for (const missing of [1, 5, 6, 9]) {
    const storage = memory();
    const log = recorder(storage, R);
    const archive = M.tracks(storage, R);
    for (let i = 0; i < 65; i++) {
      const fix =
        i >= 20 && i < 20 + missing
          ? null
          : {
              source: 'MSFS',
              timeMs: i * 1000,
              lat: 0,
              lon: i * 0.001,
              onGround: i === 0 || i >= 50,
              mslM: 50,
              groundMps: 50,
            };
      archive.push(fix, log.sample(fix, plan(), null));
    }
    assert.equal(log.entries().length, missing < 6 ? 1 : 0);
    assert.equal(Boolean(archive.get(50000)), missing < 6);
  }
});
