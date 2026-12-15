(function (root) {
  'use strict';
  const rad = Math.PI / 180;
  const earth = 3440.065;
  const finite = Number.isFinite;
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const routeKey = 'skyroute.snapshots.v1';
  const boardKey = 'skyroute.rotation.v1';
  const pinKey = 'skyroute.stars.v1';
  const elevationsKey = 'skyroute.heights.v1';
  const codePattern = /^[A-Z0-9]{3,8}$/;
  function codeOf(value) {
    return String(value ?? '')
      .trim()
      .toUpperCase();
  }
  function read(storage, key, fallback) {
    try {
      const value = storage?.getItem(key);
      if (value) return JSON.parse(value);
    } catch {}
    return fallback;
  }
  function write(storage, key, value) {
    try {
      storage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }
  function numeric(value, min, max, message) {
    if (!finite(value) || value < min || value > max) throw Error(message);
    return value;
  }
  function location(p) {
    return !!p && finite(p.lat) && finite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
  }
  function points(plan, R) {
    R.validate(plan);
    return [plan.from, ...plan.via, plan.to];
  }
  function label(p, i) {
    return p.code || p.name || 'WP' + i;
  }
  function length(list, R) {
    let nm = 0;
    for (let i = 1; i < list.length; i++) nm += R.distance(list[i - 1], list[i]);
    return nm;
  }
  function boundsForPath(nodes, R) {
    if (!nodes.length || !nodes.every(location)) throw Error('Проверь координаты маршрута.');
    let minLat = 90,
      maxLat = -90,
      minLon = Infinity,
      maxLon = -Infinity;
    let lon = nodes[0].lon;
    for (const p of nodes) {
      lon += R.wrapLon(p.lon - lon);
      minLat = Math.min(minLat, p.lat);
      maxLat = Math.max(maxLat, p.lat);
      minLon = Math.min(minLon, lon);
      maxLon = Math.max(maxLon, lon);
    }
    return { minLat, maxLat, minLon, maxLon };
  }
  // Positive cross-track distance is right of the oriented great-circle arc.
  function legProjection(a, b, fix, R) {
    const nm = R.distance(a, b);
    if (!location(fix) || !finite(nm) || nm < 0.001) return null;
    const course = R.bearing(a, b);
    const arc = R.distance(a, fix) / earth;
    const theta = (R.bearing(a, fix) - course) * rad;
    const cross = earth * Math.asin(clamp(Math.sin(arc) * Math.sin(theta), -1, 1));
    const along = earth * Math.atan2(Math.sin(arc) * Math.cos(theta), Math.cos(arc));
    const toEnd = R.distance(fix, b);
    const offset = along < 0 ? arc * earth : along > nm ? toEnd : Math.abs(cross);
    const fraction = clamp(along / nm, 0, 1);
    return { course, nm, cross, along, offset, toEnd, fraction, bearing: R.bearing(fix, b) };
  }
  function trackPlan(plan, fix, R, choice = null) {
    const nodes = points(plan, R);
    if (!location(fix)) throw Error('Ожидаю позицию самолёта.');
    const legs = [];
    let total = 0;
    for (let i = 1; i < nodes.length; i++) {
      const leg = legProjection(nodes[i - 1], nodes[i], fix, R);
      if (!leg) throw Error('Не удалось определить направление участка.');
      legs.push({
        ...leg,
        index: i - 1,
        start: total,
        from: label(nodes[i - 1], i - 1),
        to: label(nodes[i], i),
      });
      total += leg.nm;
    }
    let selected;
    if (choice !== null) {
      selected = legs[choice];
      if (!selected) throw Error('Выбери участок плана.');
    } else {
      const distance = Math.min(...legs.map((l) => l.offset));
      const candidates = legs.filter((l) => l.offset <= distance + 0.03);
      selected = candidates[0];
      for (const leg of candidates.slice(1)) {
        const prior = selected;
        if (leg.index === prior.index + 1 && prior.toEnd < 0.1 && leg.along >= -0.03) {
          selected = leg;
        } else if (finite(fix.heading)) {
          const error = (l) => Math.abs(R.wrapLon(fix.heading - l.course));
          if (error(leg) < error(prior)) selected = leg;
        } else if (leg.offset < prior.offset) selected = leg;
      }
    }
    const after = Math.max(0, total - selected.start - selected.nm);
    const remaining = selected.toEnd + after;
    const speed = finite(fix.groundMps) ? (fix.groundMps * 3600) / 1852 : null;
    const airborne = !fix.onGround && speed >= 20;
    const next = legs[selected.index + 1] || null;
    const turn = next
      ? R.wrapLon(next.course - (R.bearing(nodes[selected.index + 1], nodes[selected.index]) + 180))
      : null;
    return {
      legs,
      total,
      selected,
      remaining,
      speed,
      turn,
      next,
      seconds: airborne ? (remaining / speed) * 3600 : null,
      until: airborne ? (selected.toEnd / speed) * 3600 : null,
      fraction: (selected.start + selected.nm * selected.fraction) / total,
      relative: finite(fix.heading) ? R.wrapLon(selected.bearing - fix.heading) : null,
    };
  }
  function inspectPlan(plan, R) {
    const nodes = points(plan, R);
    const messages = [];
    const direct = R.distance(plan.from, plan.to);
    const distance = length(nodes, R);
    const efficiency = distance > 0 ? direct / distance : null;
    for (let i = 1; i < nodes.length; i++) {
      const a = nodes[i - 1],
        b = nodes[i];
      const leg = R.distance(a, b);
      const name = label(a, i - 1) + ' → ' + label(b, i);
      if (leg < 0.5) messages.push({ name, reason: 'Короткий участок менее 0,5 NM' });
      if (leg > 500) messages.push({ name, reason: 'Длинный участок свыше 500 NM' });
      if (i >= 2) {
        const inbound = (R.bearing(a, nodes[i - 2]) + 180) % 360;
        const turn = Math.abs(R.wrapLon(R.bearing(a, b) - inbound));
        if (turn > 120) messages.push({ name, reason: 'Разворот на ' + Math.round(turn) + '°' });
      }
      for (let j = 0; j < i - 1; j++) {
        if (j === 0 && i === nodes.length - 1 && plan.from.code === plan.to.code) continue;
        if (R.distance(nodes[j], b) < 0.1) {
          messages.push({ name, reason: 'Повтор точки ' + label(nodes[j], j) });
          break;
        }
      }
    }
    if (plan.from.code !== plan.to.code && distance > direct * 1.35) {
      messages.push({ name: 'Длина пути', reason: 'Более чем на 35% длиннее прямого маршрута' });
    }
    return { direct, distance, efficiency, messages };
  }
  function simplify(plan, tolerance, R) {
    numeric(tolerance, 0.05, 30, 'Допуск от 0,05 до 30 NM.');
    const list = points(plan, R);
    const keep = new Set([0, list.length - 1]);
    function reduce(first, last) {
      let largest = tolerance,
        index = null;
      for (let i = first + 1; i < last; i++) {
        const chord = legProjection(list[first], list[last], list[i], R);
        const offset = chord?.offset ?? R.distance(list[first], list[i]);
        if (offset > largest) {
          largest = offset;
          index = i;
        }
      }
      if (index === null && last > first + 1 && R.distance(list[first], list[last]) < 0.05)
        index = Math.floor((last + first) / 2);
      if (index !== null) {
        keep.add(index);
        reduce(first, index);
        reduce(index, last);
      }
    }
    reduce(0, list.length - 1);
    const via = plan.via.filter((_, i) => keep.has(i + 1));
    const candidate = { ...plan, via };
    R.validate(candidate);
    return {
      plan: candidate,
      removed: plan.via.length - via.length,
      saved: length(list, R) - length([plan.from, ...via, plan.to], R),
    };
  }
  function signature(plan) {
    return JSON.stringify([
      plan.from?.code,
      plan.to?.code,
      plan.alt,
      plan.rules,
      plan.alternate?.code,
      plan.arrivalRunway,
      plan.arrivalApproach,
      plan.via.map((p) => [p.lat, p.lon, p.name]),
    ]);
  }
  function pack(plan, R) {
    R.validate(plan);
    return {
      from: plan.from.code,
      to: plan.to.code,
      via: plan.via.map((p) => ({ lat: p.lat, lon: p.lon, ...(p.name ? { name: p.name } : {}) })),
      rules: plan.rules,
      alt: plan.alt,
      alternate: plan.alternate?.code,
      arrivalRunway: plan.arrivalRunway,
      arrivalApproach: R.approachSelection(plan.arrivalApproach) || undefined,
    };
  }
  function unpack(data, lookup, R) {
    if (!data || !Array.isArray(data.via) || data.via.length > R.MAX_WAYPOINTS)
      throw Error('Повреждённая запись.');
    const from = lookup(data.from),
      to = lookup(data.to);
    const plan = {
      from,
      to,
      alt: data.alt,
      rules: data.rules,
      via: data.via.map((p) => {
        if (!location(p)) throw Error('Недопустимая точка.');
        const point = { lat: p.lat, lon: p.lon };
        if (typeof p.name === 'string' && p.name.length <= 40) point.name = p.name;
        return point;
      }),
    };
    if (data.alternate) {
      plan.alternate = lookup(data.alternate);
      if (!plan.alternate) throw Error('Запасной аэродром недоступен.');
    }
    if (data.arrivalRunway) plan.arrivalRunway = R.arrivalRunway(data.arrivalRunway);
    if (data.arrivalApproach) {
      const approach = R.approachSelection(data.arrivalApproach);
      if (!approach) throw Error('Устаревший заход.');
      plan.arrivalApproach = approach;
    }
    R.validate(plan);
    return plan;
  }
  function snapshots(storage, lookup, R, now = Date.now) {
    let rows = [];
    const data = read(storage, routeKey, []);
    if (Array.isArray(data)) {
      for (const row of data.slice(0, 40)) {
        try {
          if (!finite(row?.time) || Math.abs(row.time) >= 8.64e15) continue;
          const plan = unpack(row.value, lookup, R);
          rows.push({
            time: row.time,
            title: String(row.title || '').slice(0, 60),
            value: pack(plan, R),
          });
        } catch {}
      }
    }
    let temporary = false;
    function commit() {
      temporary = !write(storage, routeKey, rows);
    }
    function record(plan, title = '') {
      const value = pack(plan, R);
      if (!title && rows[0] && JSON.stringify(rows[0].value) === JSON.stringify(value))
        return false;
      const time = now();
      const newest = rows[0];
      const item = { time, title: title.trim().slice(0, 60), value };
      if (
        !item.title &&
        newest &&
        !newest.title &&
        time - newest.time < 5000 &&
        time >= newest.time &&
        newest.value.from === value.from &&
        newest.value.to === value.to
      )
        rows[0] = item;
      else rows.unshift(item);
      rows = rows.filter((row, i) => row.title || i < 20).slice(0, 40);
      commit();
      return true;
    }
    return {
      list: () =>
        rows.map((row) => ({
          title: row.title,
          time: row.time,
          plan: unpack(row.value, lookup, R),
        })),
      record,
      temporary: () => temporary,
      remove(i) {
        if (Number.isInteger(i) && i >= 0 && i < rows.length) {
          rows.splice(i, 1);
          commit();
        }
      },
    };
  }
  function heights(storage) {
    const saved = read(storage, elevationsKey, []);
    const values = new Map();
    if (Array.isArray(saved)) {
      for (const row of saved.slice(-500)) {
        if (
          Array.isArray(row) &&
          codePattern.test(row[0]) &&
          Number.isInteger(row[1]) &&
          row[1] >= -1500 &&
          row[1] <= 20000
        )
          values.set(row[0], String(row[1]));
      }
    }
    function update(code, value) {
      if (!codePattern.test(code)) return false;
      values.delete(code);
      if (
        value !== null &&
        String(value).trim() !== '' &&
        Number.isInteger(Number(value)) &&
        Number(value) >= -1500 &&
        Number(value) <= 20000
      )
        values.set(code, String(Number(value)));
      if (values.size > 500) values.delete(values.keys().next().value);
      return write(
        storage,
        elevationsKey,
        [...values].map(([key, v]) => [key, Number(v)]),
      );
    }
    return { values, update };
  }
  function favourites(storage, lookup) {
    const raw = read(storage, pinKey, []);
    const codes = new Set(
      (Array.isArray(raw) ? raw : [])
        .filter((code) => codePattern.test(code) && lookup(code))
        .slice(0, 60),
    );
    let temporary = false;
    return {
      list: () => [...codes].map(lookup).filter(Boolean),
      has: (code) => codes.has(code),
      temporary: () => temporary,
      toggle(code) {
        if (!lookup(code)) throw Error('Аэропорт не найден.');
        if (codes.has(code)) codes.delete(code);
        else {
          if (codes.size >= 60) throw Error('Можно сохранить до 60 аэропортов.');
          codes.add(code);
        }
        temporary = !write(storage, pinKey, [...codes]);
      },
    };
  }
  function stops(raw, lookup) {
    const ids = String(raw)
      .toUpperCase()
      .split(/[\s,;→>-]+/)
      .filter(Boolean);
    if (ids.length < 2 || ids.length > 12) throw Error('Укажи от 2 до 12 кодов ICAO.');
    return ids.map((code, i) => {
      const airport = lookup(code);
      if (!airport) throw Error('Нет аэропорта в базе: ' + code.slice(0, 12));
      if (code === ids[i - 1]) throw Error('Соседние аэропорты совпадают.');
      return airport;
    });
  }
  function rotation(input, lookup, R, F, settings) {
    const nodes = stops(input.codes, lookup);
    const turn = numeric(input.turn, 0, 720, 'Стоянка от 0 до 720 минут.');
    const departure = numeric(input.start, 0, 8e15, 'Проверь дату UTC.');
    let time = departure,
      total = 0,
      flight = 0,
      fuel = 0;
    const segments = [];
    for (let i = 1; i < nodes.length; i++) {
      const from = nodes[i - 1],
        to = nodes[i];
      const nm = R.distance(from, to);
      if (nm < 0.05) throw Error('Аэропорты слишком близко друг к другу.');
      const estimate = F.estimate(nm, { ...settings, alternate: 0 });
      const seconds = estimate.hours * 3600;
      const arrival = time + seconds * 1000;
      segments.push({
        from,
        to,
        nm,
        seconds,
        depart: time,
        arrival,
        course: R.bearing(from, to),
        block: estimate.block,
        overweight: estimate.overweight,
      });
      time = arrival + turn * 60000;
      total += nm;
      flight += seconds;
      fuel += estimate.block;
    }
    const finish = segments[segments.length - 1].arrival;
    return { nodes, segments, total, flight, fuel, finish, elapsed: (finish - departure) / 1000 };
  }
  function reorder(input, index, direction) {
    const codes = input.slice();
    const other = index + direction;
    if (index < 0 || index >= codes.length || other < 0 || other >= codes.length) return codes;
    [codes[index], codes[other]] = [codes[other], codes[index]];
    return codes;
  }
  function pinBoard(storage) {
    const valid = (x) =>
      x &&
      typeof x.codes === 'string' &&
      x.codes.length <= 120 &&
      finite(x.turn) &&
      x.turn >= 0 &&
      x.turn <= 720 &&
      typeof x.date === 'string' &&
      x.date.length <= 19;
    const data = read(storage, boardKey, null);
    return {
      read: () => (valid(data) ? data : null),
      save: (input) => valid(input) && write(storage, boardKey, input),
    };
  }
  function suggestedHeights(code, runway, source) {
    const records = source?.[code];
    if (!records || typeof records !== 'object') return [];
    return Object.entries(records)
      .filter(
        ([id, ft]) =>
          /^(?:0[1-9]|[12]\d|3[0-6])[LRC]?$/.test(id) &&
          Number.isInteger(ft) &&
          ft >= -1500 &&
          ft <= 20000,
      )
      .map(([id, ft]) => ({ id, ft }))
      .sort(
        (a, b) => Number(b.id === runway) - Number(a.id === runway) || a.id.localeCompare(b.id),
      );
  }
  function windRose(strips, wind, R) {
    if (!Array.isArray(strips)) return [];
    const components = wind ? R.runwayWinds(strips, wind) : [];
    return strips
      .map((s) => {
        const a = { lat: s[0], lon: s[1] },
          b = { lat: s[2], lon: s[3] };
        if (!location(a) || !location(b) || R.distance(a, b) < 0.01) return null;
        const id = s[4] || '—',
          other = s[5] || '—';
        const course = R.bearing(a, b);
        const length = s[8] > 0 ? s[8] : R.distance(a, b) * 1852;
        return {
          id,
          other,
          course,
          length,
          width: s[6] || null,
          a,
          b,
          ends: [id, other].map((name, i) => ({
            name,
            closed: s[14 + i] === 1,
            wind: components.find((c) => c.id === name),
          })),
        };
      })
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);
  }

  function analyse(samples, R, plan = null) {
    if (!Array.isArray(samples) || samples.length < 2)
      throw Error('Для разбора нужно хотя бы две точки.');
    const path = plan ? points(plan, R) : null;
    let climb = 0,
      descent = 0,
      highest = null,
      fastest = null,
      worst = null;
    let level = 0,
      up = 0,
      down = 0,
      missing = 0;
    const trace = [];
    for (const [index, p] of samples.entries()) {
      const prev = samples[index - 1];
      if (
        !location(p) ||
        !finite(p.seconds) ||
        p.seconds < 0 ||
        (prev && p.seconds <= prev.seconds)
      )
        throw Error('Некорректная последовательность точек.');
      const dt = prev ? p.seconds - prev.seconds : 0;
      let rate = null;
      if (finite(p.mslM)) {
        if (!highest || p.mslM > highest.mslM) highest = p;
        if (finite(prev?.mslM)) {
          const delta = p.mslM - prev.mslM;
          rate = delta / dt;
          climb += Math.max(0, delta);
          descent += Math.max(0, -delta);
          if (rate > 0.5) up += dt;
          else if (rate < -0.5) down += dt;
          else level += dt;
        } else missing += dt;
      } else missing += dt;
      if (finite(p.groundMps) && (!fastest || p.groundMps > fastest.groundMps)) fastest = p;
      let deviation = null;
      if (path) {
        deviation = Infinity;
        for (let i = 1; i < path.length; i++) {
          const leg = legProjection(path[i - 1], path[i], p, R);
          deviation = Math.min(deviation, leg?.offset ?? R.distance(p, path[i]));
        }
        if (!worst || deviation > worst.deviation) worst = { ...p, deviation };
      }
      trace.push({ ...p, rate, deviation });
    }
    const duration = samples.at(-1).seconds - samples[0].seconds;
    const distance = length(samples, R);
    return {
      duration,
      distance,
      average: (distance / duration) * 3600,
      climb,
      descent,
      highest,
      fastest,
      worst,
      trace,
      up,
      down,
      level,
      missing,
    };
  }
  // Split the polyline at the antimeridian so flat maps don't draw a world-wide chord.
  function geoJSON(nodes, title) {
    if (nodes.length < 2 || !nodes.every(location)) throw Error('Нет линии для экспорта.');
    const parts = [[]];
    for (const [i, p] of nodes.entries()) {
      const prev = nodes[i - 1];
      if (prev && Math.abs(prev.lon - p.lon) > 180) {
        const boundary = prev.lon > 0 ? 180 : -180;
        const span = p.lon + 2 * boundary - prev.lon;
        const t = span ? (boundary - prev.lon) / span : 0;
        const lat = prev.lat + (p.lat - prev.lat) * t;
        parts.at(-1).push([boundary, lat]);
        parts.push([[-boundary, lat]]);
      }
      parts.at(-1).push([p.lon, p.lat]);
    }
    const geometry =
      parts.length === 1
        ? { type: 'LineString', coordinates: parts[0] }
        : { type: 'MultiLineString', coordinates: parts };
    const features = [{ type: 'Feature', properties: { name: title }, geometry }];
    for (const p of nodes) {
      if (p.code || p.name)
        features.push({
          type: 'Feature',
          properties: { name: p.code || p.name },
          geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
        });
    }
    return JSON.stringify({ type: 'FeatureCollection', features });
  }
  function gpx(nodes, title) {
    if (nodes.length < 2 || !nodes.every(location)) throw Error('Нет линии для экспорта.');
    function escape(value) {
      return String(value)
        .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;');
    }
    const lines = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<gpx version="1.1" creator="SkyRoute" xmlns="http://www.topografix.com/GPX/1/1">',
      '<trk><name>' + escape(title) + '</name><trkseg>',
    ];
    for (const p of nodes) {
      const parts = ['<trkpt lat="' + p.lat + '" lon="' + p.lon + '">'];
      if (finite(p.mslM)) parts.push('<ele>' + p.mslM + '</ele>');
      if (p.name || p.code) parts.push('<name>' + escape(p.code || p.name) + '</name>');
      parts.push('</trkpt>');
      lines.push(parts.join(''));
    }
    lines.push('</trkseg></trk></gpx>');
    return lines.join('\n');
  }

  // Shortest open Hamiltonian path with fixed endpoints. Keep repeated stops distinct.
  // At most ten intermediate nodes: 1024 subsets, each with at most ten endpoints.
  function optimise(raw, lookup, R) {
    const nodes = stops(raw, lookup);
    const last = nodes.length - 1;
    const all = (1 << (last - 1)) - 1;
    const distances = nodes.map((a) =>
      nodes.map((b) => {
        const d = R.distance(a, b);
        return d < 0.05 ? Infinity : d;
      }),
    );
    const memo = new Map();
    function solve(at, remaining) {
      if (!remaining) return { distance: distances[at][last], next: last };
      const key = remaining * nodes.length + at;
      if (memo.has(key)) return memo.get(key);
      let best = { distance: Infinity, next: null };
      for (let i = 1; i < last; i++) {
        const bit = 1 << (i - 1);
        if (!(remaining & bit) || !finite(distances[at][i])) continue;
        const tail = solve(i, remaining ^ bit);
        const distance = distances[at][i] + tail.distance;
        if (distance < best.distance) best = { distance, next: i };
      }
      memo.set(key, best);
      return best;
    }
    let at = 0,
      remaining = all;
    const best = solve(at, remaining);
    if (!finite(best.distance)) throw Error('Не удалось разделить близкие остановки.');
    const order = [nodes[0]];
    while (remaining) {
      at = solve(at, remaining).next;
      remaining ^= 1 << (at - 1);
      order.push(nodes[at]);
    }
    order.push(nodes[last]);
    const original = length(nodes, R);
    return {
      order,
      original,
      distance: best.distance,
      saved: Math.max(0, original - best.distance),
    };
  }
  function calendar(trip, now = Date.now()) {
    function stamp(ms) {
      return new Date(ms).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
    }
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//SkyRoute//Simulator flights//EN',
      'CALSCALE:GREGORIAN',
    ];
    for (const [index, leg] of trip.segments.entries()) {
      const from = leg.from.code,
        to = leg.to.code;
      if (!codePattern.test(from) || !codePattern.test(to))
        throw Error('Недопустимый код аэропорта.');
      lines.push(
        'BEGIN:VEVENT',
        'UID:' + stamp(leg.depart) + '-' + index + '-' + from + '-' + to + '@skyroute.local',
        'DTSTAMP:' + stamp(now),
        'DTSTART:' + stamp(leg.depart),
        'DTEND:' + stamp(leg.arrival),
        'SUMMARY:MSFS ' + from + ' - ' + to,
        'LOCATION:' + from,
        'DESCRIPTION:' + leg.nm.toFixed(1) + ' NM / ' + Math.ceil(leg.block) + ' kg',
        'END:VEVENT',
      );
    }
    lines.push('END:VCALENDAR', '');
    return lines.join('\r\n');
  }
  function telemetryCSV(trace) {
    const columns = ['seconds', 'lat', 'lon', 'mslM', 'groundMps', 'rate', 'deviation'];
    const rows = ['seconds,latitude,longitude,msl_m,ground_mps,vertical_mps,deviation_nm'];
    for (const point of trace) {
      rows.push(
        columns
          .map((key) => (finite(point[key]) ? String(Number(point[key].toFixed(6))) : ''))
          .join(','),
      );
    }
    return rows.join('\r\n') + '\r\n';
  }
  function intervals(trace, key, limit) {
    if (!['rate', 'groundMps', 'deviation', 'mslM'].includes(key))
      throw Error('Неизвестный параметр.');
    numeric(limit, 0, 100000, 'Порог от 0 до 100 000.');
    const events = [];
    let current = null;
    for (const [index, p] of trace.entries()) {
      if (!finite(p[key]) || Math.abs(p[key]) <= limit) {
        current = null;
        continue;
      }
      if (!current) {
        current = { start: index, end: index, peak: index, value: p[key], duration: 0 };
        events.push(current);
      }
      if (Math.abs(p[key]) > Math.abs(current.value)) {
        current.peak = index;
        current.value = p[key];
      }
      current.end = index;
      current.duration = p.seconds - trace[current.start].seconds;
    }
    return events;
  }
  const api = {
    optimise,
    calendar,
    intervals,
    telemetryCSV,
    codeOf,
    points,
    label,
    length,
    boundsForPath,
    legProjection,
    trackPlan,
    inspectPlan,
    simplify,
    signature,
    pack,
    unpack,
    snapshots,
    heights,
    favourites,
    stops,
    rotation,
    reorder,
    pinBoard,
    suggestedHeights,
    windRose,
    analyse,
    geoJSON,
    gpx,
  };
  root.SkyOps = api;
  if (typeof module !== 'undefined') module.exports = api;
})(globalThis);
