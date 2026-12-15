(function (root) {
  'use strict';
  const TRACK_KEY = 'skyroute.tracks.v1';
  const MAX_SAMPLES = 900;
  const MAX_TRACKS = 8;
  const finite = Number.isFinite;

  const round = (n, precision = 1) => (finite(n) ? Number(n.toFixed(precision)) : null);
  const pointName = (p, i) => p.code || p.name || 'WP' + i;
  function duration(seconds) {
    if (!finite(seconds) || seconds < 0) return '—';
    const total = Math.round(seconds);
    const hh = Math.floor(total / 3600);
    const mm = Math.floor(total / 60) % 60;
    const ss = total % 60;
    return [hh, mm, ss].map((n) => String(n).padStart(2, '0')).join(':');
  }
  function clock(ms) {
    return finite(ms) && Math.abs(ms) < 8.64e15
      ? new Date(ms).toISOString().slice(11, 16) + ' UTC'
      : '—';
  }
  function departureTime(time, now) {
    if (!time) return now;
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
    if (!match) throw Error('Проверь время вылета UTC.');
    const day = 86400000;
    const t = Math.floor(now / day) * day + (Number(match[1]) * 60 + Number(match[2])) * 60000;
    return t < now - 59999 ? t + day : t;
  }
  function altitude(profile, nm, length, from, to) {
    if (!profile) return null;
    if (nm <= 0) return from;
    if (nm >= length) return to;
    if (nm < profile.toc) return from + ((profile.peak - from) * nm) / profile.toc;
    if (nm > profile.tod) return to + ((profile.peak - to) * (length - nm)) / profile.descent;
    return profile.peak;
  }
  function brief(state, R, time, now = Date.now()) {
    const { plan, fuel, fromFt, toFt } = state;
    R.validate(plan);
    const points = [plan.from, ...plan.via, plan.to];
    const depart = departureTime(time, now);
    const gs = fuel?.gs;
    const secondsPerNm = finite(gs) && gs > 0 ? 3600 / gs : null;
    let nm = 0;
    const legs = points.map((point, i) => {
      const leg = i ? R.distance(points[i - 1], point) : 0;
      nm += leg;
      const seconds = secondsPerNm === null ? null : nm * secondsPerNm;
      const stamp = seconds === null ? null : depart + seconds * 1000;
      return {
        point,
        name: pointName(point, i),
        leg,
        nm,
        course: i ? Math.round(R.bearing(points[i - 1], point)) % 360 : null,
        seconds,
        stamp,
        days: stamp === null ? 0 : Math.floor(stamp / 86400000) - Math.floor(depart / 86400000),
      };
    });
    const from = fromFt ?? 0,
      to = toFt ?? 0;
    const profile = R.verticalProfile(nm, plan.alt, from, to);
    const height = (d) => altitude(profile, d, nm, from, to);
    const warnings = [];
    if (!profile) warnings.push('Проверь высоты. Профиль 3° не помещается на маршруте.');
    else if (profile.limited)
      warnings.push('В модели 3° самолёт не успеет набрать выбранную высоту.');
    if (fromFt === null || toFt === null)
      warnings.push('Для незаданных высот аэродромов принято 0 ft.');
    if (toFt === null) warnings.push('Для уведомлений TOD укажи высоту прилёта в профиле.');
    if (!fuel || secondsPerNm === null)
      warnings.push('Нет расчёта времени. Проверь скорость и ветер.');
    if (fuel?.overweight > 0)
      warnings.push('Перегруз ' + Math.round(fuel.overweight) + ' кг. Проверь загрузку.');
    if (!plan.alternate) warnings.push('Запасной аэродром не выбран.');
    return {
      points,
      legs,
      depart,
      gs,
      nm,
      profile,
      height,
      warnings,
      end: legs[legs.length - 1],
      secondsPerNm,
      signature: JSON.stringify([
        points.map((p) => [p.code, p.lat, p.lon]),
        plan.alt,
        plan.rules,
        plan.alternate?.code,
        plan.arrivalRunway,
        plan.arrivalApproach,
        fromFt,
        toFt,
        gs,
        fuel?.block,
        fuel?.takeoff,
      ]),
    };
  }
  // A local rehearsal never writes a simulated position to the live channel.
  function rehearsal(info, R) {
    const samples = [];
    for (let i = 1; i < info.points.length; i++) {
      const a = info.points[i - 1],
        b = info.points[i];
      const path = R.greatCircle(a, b, Math.max(3, info.nm / 450), 500);
      for (let k = i === 1 ? 0 : 1; k < path.length; k++) {
        const point = path[k];
        const nm = info.legs[i - 1].nm + (info.legs[i].leg * k) / (path.length - 1);
        const ft = info.height(nm);
        samples.push({
          lat: point.lat,
          lon: point.lon,
          seconds: nm * info.secondsPerNm,
          nm,
          mslM: ft === null ? null : ft * 0.3048,
          groundMps: (info.gs * 1852) / 3600,
          leg: i,
        });
      }
    }
    if (info.profile) {
      for (const nm of [info.profile.toc, info.profile.tod]) {
        if (samples.some((p) => Math.abs(p.nm - nm) < 1e-7)) continue;
        const p = interpolate(samples, nm * info.secondsPerNm, R);
        const index = samples.findIndex((s) => s.nm > nm);
        if (index > 0) samples.splice(index, 0, { ...p, nm, mslM: info.profile.peak * 0.3048 });
      }
    }
    return samples;
  }
  function interpolate(samples, seconds, R) {
    if (!samples.length) return null;
    const last = samples[samples.length - 1];
    if (seconds <= samples[0].seconds) return samples[0];
    if (seconds >= last.seconds) return last;
    let left = 0,
      right = samples.length - 1;
    while (right - left > 1) {
      const mid = (left + right) >> 1;
      if (samples[mid].seconds <= seconds) left = mid;
      else right = mid;
    }
    const a = samples[left],
      b = samples[right];
    const t = (seconds - a.seconds) / (b.seconds - a.seconds);
    if (t === 0) return a;
    const blend = (k) => (finite(a[k]) && finite(b[k]) ? a[k] + (b[k] - a[k]) * t : null);
    return {
      seconds,
      lat: blend('lat'),
      lon: R.wrapLon(a.lon + R.wrapLon(b.lon - a.lon) * t),
      groundMps: blend('groundMps'),
      mslM: blend('mslM'),
      nm: blend('nm'),
      leg: b.leg,
    };
  }
  function project(samples, R) {
    const origin = samples[0];
    const scale = Math.max(0.08, Math.cos((origin.lat * Math.PI) / 180));
    let prev = origin.lon,
      x = 0;
    return samples.map((p) => {
      x += R.wrapLon(p.lon - prev) * scale;
      prev = p.lon;
      return { x, y: origin.lat - p.lat };
    });
  }
  function stats(rows) {
    const totals = { nm: 0, minutes: 0, measured: 0, soft: 0, longest: null, airports: new Set() };
    for (const row of rows) {
      totals.nm += row.nm;
      totals.minutes += row.minutes;
      if (!totals.longest || row.nm > totals.longest.nm) totals.longest = row;
      for (const code of row.route.split(' → ')) {
        if (/^[A-Z0-9]{3,8}$/.test(code)) totals.airports.add(code);
      }
      if (row.exact && finite(row.rate)) {
        totals.measured++;
        if (row.rate < 1) totals.soft++;
      }
    }
    return totals;
  }
  function filter(rows, query, period, now = Date.now()) {
    const text = query.trim().toUpperCase();
    return rows.filter(
      (r) => (!period || now - r.end <= period * 86400000) && r.route.toUpperCase().includes(text),
    );
  }
  function csv(rows) {
    function quote(v) {
      if (v === null || v === undefined) return '';
      let text = String(v);
      if (typeof v === 'string' && /^\s*[=+@-]/.test(text)) text = "'" + text;
      return '"' + text.replace(/"/g, '""') + '"';
    }
    const lines = [['UTC', 'Маршрут', 'Минуты', 'NM', 'Касание м/с', 'Тип замера']];
    for (const row of rows) {
      lines.push([
        new Date(row.end).toISOString(),
        row.route,
        row.minutes,
        round(row.nm),
        round(row.rate, 2),
        !finite(row.rate) ? '' : row.exact ? 'касание' : 'оценка',
      ]);
    }
    return '\uFEFF' + lines.map((line) => line.map(quote).join(';')).join('\r\n');
  }
  function validTrack(track) {
    if (
      !track ||
      !finite(track.end) ||
      !Array.isArray(track.samples) ||
      track.samples.length < 2 ||
      track.samples.length > MAX_SAMPLES
    )
      return false;
    return track.samples.every(
      (p, i, list) =>
        p &&
        finite(p.lat) &&
        Math.abs(p.lat) <= 90 &&
        finite(p.lon) &&
        Math.abs(p.lon) <= 180 &&
        finite(p.seconds) &&
        (i ? p.seconds > list[i - 1].seconds : p.seconds === 0) &&
        finite(p.nm) &&
        p.nm >= 0 &&
        ['mslM', 'groundMps'].every((k) => p[k] === null || finite(p[k])),
    );
  }
  function compact(samples) {
    if (samples.length <= MAX_SAMPLES) return samples;
    // Preserve the most recent minute at full resolution for landing review.
    const boundary = samples.length - 60;
    return samples.filter((_, i) => i >= boundary || i % 2 === 0);
  }
  function tracks(storage, R) {
    let archive = [],
      active = null,
      last = null,
      temporary = false;
    try {
      const rows = JSON.parse(storage?.getItem(TRACK_KEY) || '[]');
      if (Array.isArray(rows)) archive = rows.filter(validTrack).slice(0, MAX_TRACKS);
    } catch {
      temporary = true;
    }
    function save() {
      try {
        storage.setItem(TRACK_KEY, JSON.stringify(archive));
        temporary = false;
      } catch {
        temporary = true;
      }
    }
    function finish(row) {
      if (!active || !row) return;
      const samples = active.samples.filter((p) => p.seconds <= (row.end - active.start) / 1000);
      const track = { end: row.end, samples };
      if (validTrack(track)) {
        archive = [track, ...archive.filter((t) => t.end !== row.end)].slice(0, MAX_TRACKS);
        save();
      }
      active = null;
    }
    function push(fix, row) {
      if (fix == null) return; // Keep the same gap policy as the flight log.
      if (fix?.source !== 'MSFS' || typeof fix.onGround !== 'boolean' || !finite(fix.timeMs)) {
        active = null;
        last = null;
        return;
      }
      const before = last;
      last = fix;
      if (!before || fix.timeMs === before.timeMs) return;
      const elapsed = fix.timeMs - before.timeMs;
      if (elapsed < 0 || elapsed > 6500) {
        active = null;
        return;
      }
      if (!active && before.onGround && !fix.onGround)
        active = { start: fix.timeMs, nm: 0, samples: [] };
      if (!active) return;
      const leg = R.distance(before, fix);
      if (!finite(leg) || leg > elapsed / 1000 + 0.2) {
        active = null;
        return;
      }
      if (active.samples.length) active.nm += leg;
      active.samples.push({
        seconds: (fix.timeMs - active.start) / 1000,
        lat: round(fix.lat, 6),
        lon: round(fix.lon, 6),
        mslM: round(fix.mslM),
        groundMps: round(fix.groundMps),
        nm: round(active.nm, 3),
      });
      active.samples = compact(active.samples);
      if (row) finish(row);
      else if (fix.onGround) {
        if (!active.touch) active.touch = fix.timeMs;
        if (fix.timeMs - active.touch >= 8000) active = null;
      } else active.touch = null;
    }
    return {
      push,
      get: (end) => archive.find((t) => t.end === end)?.samples,
      temporary: () => temporary,
      remove(end) {
        archive = archive.filter((t) => t.end !== end);
        save();
      },
    };
  }
  function checklist(storage) {
    const key = 'skyroute.brief.checks.v1';
    let saved;
    try {
      saved = JSON.parse(storage?.getItem(key) || 'null');
    } catch {}
    let data =
      typeof saved?.signature === 'string' && Array.isArray(saved.checked)
        ? saved
        : { signature: '', checked: [] };
    function write() {
      try {
        storage.setItem(key, JSON.stringify(data));
        return true;
      } catch {
        return false;
      }
    }
    return {
      open(signature) {
        if (signature !== data.signature) {
          data = { signature, checked: [] };
          write();
        }
        return new Set(data.checked);
      },
      set(id, checked) {
        const ids = new Set(data.checked);
        if (checked) ids.add(id);
        else ids.delete(id);
        data.checked = [...ids];
        return write();
      },
      clear() {
        data.checked = [];
        return write();
      },
    };
  }
  const api = {
    duration,
    clock,
    departureTime,
    brief,
    rehearsal,
    interpolate,
    project,
    stats,
    filter,
    csv,
    tracks,
    checklist,
    validTrack,
  };
  if (typeof module !== 'undefined') module.exports = api;
  root.SkyJourney = api;
})(globalThis);
