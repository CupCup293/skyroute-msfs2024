'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../app/pilot.js');
const R = require('../app/route.js');
const F = require('../app/fuel.js');
const plan = {
  from: { code: 'TEST', lat: 0, lon: 0 },
  to: { code: 'DEST', lat: 0, lon: 2 },
  via: [{ lat: 0, lon: 1, name: 'MID' }],
  alt: 12000,
  rules: 'IFR',
};
const now = Date.UTC(2026, 11, 14, 23, 55);
const fix = { timeMs: now, lat: 0, lon: 0.5, groundMps: 185.2, onGround: false };
test('live ETA follows remaining legs and midnight UTC', () => {
  const result = P.progress(plan, fix, R, now);
  assert.equal(result.next, 'MID');
  assert.equal(result.days, 1);
  assert.ok(Math.abs(result.percent - 25) < 0.1);
  assert.ok(Math.abs(result.seconds - 900) < 1);
  assert.equal(P.progress(plan, { ...fix, lon: 1.2 }, R, now).next, 'DEST');
});
test('suppress ETA outside the route, at rest and when stale', () => {
  assert.equal(P.progress(plan, { ...fix, lat: 3 }, R, now).eta, null);
  assert.equal(P.progress(plan, { ...fix, onGround: true }, R, now).eta, null);
  assert.equal(P.progress(plan, { ...fix, groundMps: 0 }, R, now).eta, null);
  assert.throws(() => P.progress(plan, fix, R, now + 7000), /устарела/);
});
test('alternate candidates are sorted and closed ends excluded', () => {
  const airports = [
    plan.to,
    ...['A', 'B', 'C', 'D'].map((code, i) => ({ code, lat: 0, lon: 1.6 + i * 0.1 })),
  ];
  const lookup = (code) => {
    const strip = [];
    strip[8] = code === 'A' ? 900 : 2400;
    strip[4] = '09';
    strip[5] = '27';
    strip[14] = code === 'C' || code === 'D' ? 1 : 0;
    strip[15] = code === 'C' ? 1 : 0;
    return [strip];
  };
  const rows = P.diversions(plan.to, plan.to, airports, lookup, 50, 1000, R);
  assert.deepEqual(
    rows.map((x) => x.airport.code),
    ['D', 'B'],
  );
  assert.equal(rows[0].runway, '27');
  assert.equal(P.diversions(plan.to, plan.to, airports, lookup, 2, 1000, R).length, 0);
});
test('wind correction and groundspeed preserve direction', () => {
  assert.equal(P.windTriangle(90, 100, 90, 25).speed, 75);
  assert.equal(P.windTriangle(90, 100, 270, 25).speed, 125);
  const triangle = P.windTriangle(0, 100, 90, 50);
  assert.ok(Math.abs(triangle.heading - 30) < 1e-6);
  assert.ok(Math.abs(triangle.speed - 86.6025) < 0.001);
  assert.throws(() => P.windTriangle(0, 100, 90, 150));
  assert.throws(() => P.windTriangle(0, 100, 0, 120));
  const info = P.windPlan(plan, 120, 90, 20, R);
  assert.ok(Math.abs(info.speed - 100) < 0.01);
  assert.equal(info.legs.length, 2);
});
test('fuel scenarios reuse current settings without mutating them', () => {
  const settings = F.preset('piston');
  const before = { ...settings };
  const [low, base, high] = P.fuelCases(100, settings, 15, F.estimate);
  assert.ok(low.block < base.block && base.block < high.block);
  assert.deepEqual(settings, before);
  assert.equal(base.block, F.estimate(100, settings).block);
});
test('descent uses SI vertical speed, remaining time and angle', () => {
  const d = P.descent(11000, 1000, 180, 3, 30);
  assert.equal(d.seconds, 600);
  assert.ok(Math.abs(d.needed - 5.08) < 0.01);
  assert.ok(Math.abs(d.vs - 4.85) < 0.01);
  assert.ok(d.delay < 0 && d.requiredAngle > 3);
  assert.throws(() => P.descent(1000, 1500, 100, 3, 10));
  assert.throws(() => P.descent(2000, 1500, 100, 3, 0));
});
test('standard conditions give sea level and warm air increases density altitude', () => {
  const d = P.density(0, 1013.25, 15);
  assert.ok(Math.abs(d.densityAltitude) < 0.1);
  assert.ok(Math.abs(d.pressureAltitude) < 0.1);
  assert.ok(P.density(5000, 1013.25, 35).densityAltitude > 5000);
  assert.throws(() => P.density(0, 0, 15));
});
test('METAR decodes main observation and excludes trends', () => {
  const obs = P.observation(
    'METAR EPKK 121200Z 26012G20KT 6000 -SHRA BKN025 M01/M04 Q1012 TEMPO 0800 FG OVC002',
    R,
  );
  assert.equal(obs.category, 'MVFR');
  assert.equal(obs.ceiling, 2500);
  assert.equal(obs.temp, -1);
  assert.equal(obs.dew, -4);
  assert.equal(obs.wind.gust, 20);
  assert.match(obs.phenomena[0], /дождь/);
  assert.equal(obs.phenomena.length, 1);
});
test('METAR supports fractional miles and unknown ceiling', () => {
  const obs = P.observation('KAAA 121200Z VRB05KT 1 1/2SM OVC015 10/04 A2992', R);
  assert.equal(obs.category, 'IFR');
  assert.ok(Math.abs(obs.qnh - 1013.2) < 0.2);
  const read = (body) => P.observation('KAAA 121200Z 00000KT ' + body, R).category;
  assert.equal(read('CAVOK'), 'VFR');
  assert.equal(read('M1/4SM FG VV002'), 'LIFR');
  assert.equal(read('P6SM VV///'), null);
  assert.equal(read('9999'), null);
  assert.throws(() => P.observation('KAAA 442600Z CAVOK', R));
});
test('solar day handles equinox, polar seasons and date line', () => {
  const equator = P.solar({ lat: 0, lon: 0 }, '2026-03-20');
  assert.ok(Math.abs(equator.sun.minutes - 720) < 10);
  assert.ok(equator.civil.start < equator.sun.start);
  const arctic = { lat: 80, lon: 10 };
  assert.equal(P.solar(arctic, '2026-06-21').sun.minutes, 1440);
  assert.equal(P.solar(arctic, '2026-12-21').sun.minutes, 0);
  const east = P.solar({ lat: 0, lon: 179 }, '2026-03-20');
  assert.ok(east.sun.start < east.base);
});
test('route notes survive reload and fail gracefully on quota errors', () => {
  let raw;
  const storage = {
    getItem: () => raw,
    setItem: (key, v) => {
      raw = v;
    },
  };
  const notes = P.notes(storage);
  notes.write('A', 'gate 12');
  notes.write('B', 'long'.repeat(1000));
  assert.equal(P.notes(storage).read('B').length, 2000);
  assert.equal(P.notes(storage).read('A'), 'gate 12');
  notes.write('A', '');
  assert.equal(P.notes(storage).read('A'), '');
  const memory = P.notes(null);
  assert.equal(memory.write('C', 'new'), false);
  assert.equal(memory.read('C'), 'new');
});
test('timer uses elapsed time, supports pause and signals only once', () => {
  let now = 0;
  const t = P.countdown(() => now);
  t.start(60);
  now = 15000;
  t.pause();
  now = 50000;
  assert.equal(t.tick().seconds, 45);
  t.resume();
  now += 45100;
  assert.equal(t.tick().done, true);
  assert.equal(t.tick().done, false);
  t.start(10);
  t.reset();
  assert.equal(t.tick().seconds, 0);
});
