(function (root) {
  'use strict';
  const rad = Math.PI / 180;
  const dayMs = 86400000;
  const nmToMetres = 1852;
  const foot = 0.3048;
  const finite = Number.isFinite;
  function range(x, lo, hi, label) {
    if (!finite(x) || x < lo || x > hi) throw Error(label + ' · допустимо от ' + lo + ' до ' + hi);
    return x;
  }
  function progress(plan, fix, R, now = Date.now()) {
    R.validate(plan);
    if (
      !fix ||
      !finite(fix.lat) ||
      !finite(fix.lon) ||
      Math.abs(fix.lat) > 90 ||
      Math.abs(fix.lon) > 180
    )
      throw Error('Ожидаю координаты симулятора.');
    if (finite(fix.timeMs) && now - fix.timeMs > 6500)
      throw Error('Телеметрия устарела. Проверь подключение.');
    const points = [plan.from, ...plan.via, plan.to];
    const direct = R.distance(fix, plan.to);
    const remaining = R.remainingNm(points, fix);
    let length = 0;
    let next = null;
    for (let i = points.length - 1; i > 0; i--) {
      const leg = R.distance(points[i - 1], points[i]);
      if (remaining !== null && (remaining > length || !next) && leg > 0) next = points[i];
      length += leg;
    }
    const speed = finite(fix.groundMps) ? (fix.groundMps * 3600) / nmToMetres : null;
    const seconds =
      remaining !== null && speed >= 20 && !fix.onGround ? (remaining / speed) * 3600 : null;
    return {
      direct,
      remaining,
      length,
      speed,
      seconds,
      next: next?.code || next?.name || (next ? 'WP' + points.indexOf(next) : null),
      percent: remaining === null ? null : Math.max(0, 100 * (1 - remaining / length)),
      eta: seconds === null ? null : now + seconds * 1000,
      days:
        seconds === null ? 0 : Math.floor((now + seconds * 1000) / dayMs) - Math.floor(now / dayMs),
    };
  }
  function diversions(origin, destination, airports, stripsFor, radius, minLength, R) {
    if (!origin) throw Error('Выбери аэропорт прилёта или подключи симулятор.');
    range(radius, 1, 500, 'Радиус, NM');
    range(minLength, 0, 6000, 'Длина ВПП, м');
    const matches = [];
    for (const a of airports) {
      if (a.code === destination?.code || Math.abs(a.lat - origin.lat) > radius / 59) continue;
      const distance = R.distance(origin, a);
      if (!finite(distance) || distance > radius) continue;
      const strips = stripsFor(a.code);
      let best = null;
      for (const strip of strips) {
        if (strip[14] === 1 && strip[15] === 1) continue;
        if (!finite(strip[8]) || strip[8] <= 0 || strip[8] < minLength) continue;
        if (!best || strip[8] > best[8]) best = strip;
      }
      if (!best) continue;
      const ends = [];
      if (best[14] !== 1 && best[4]) ends.push(best[4]);
      if (best[15] !== 1 && best[5]) ends.push(best[5]);
      matches.push({
        airport: a,
        distance,
        course: R.bearing(origin, a),
        length: best[8],
        runway: ends.join('/'),
      });
    }
    return matches.sort((a, b) => a.distance - b.distance || b.length - a.length);
  }
  function windTriangle(track, tas, from, wind) {
    range(track, 0, 360, 'Путь');
    range(tas, 1, 1200, 'TAS');
    range(from, 0, 360, 'Направление ветра');
    range(wind, 0, 300, 'Ветер');
    const delta = (from - track) * rad;
    const head = wind * Math.cos(delta);
    const cross = wind * Math.sin(delta);
    if (Math.abs(cross) > tas) throw Error('Боковая составляющая выше TAS.');
    const correction = Math.asin(cross / tas) / rad;
    const speed = tas * Math.cos(correction * rad) - head;
    if (speed < 1) throw Error('Ветер исключает продвижение по заданному пути.');
    return { head, cross, correction, speed, heading: (track + correction + 360) % 360 };
  }
  function windPlan(plan, tas, from, wind, R) {
    R.validate(plan);
    const nodes = [plan.from, ...plan.via, plan.to];
    let seconds = 0,
      nm = 0;
    const legs = nodes.slice(1).map((point, i) => {
      const course = R.bearing(nodes[i], point);
      const distance = R.distance(nodes[i], point);
      const result = windTriangle(course, tas, from, wind);
      const duration = (distance * 3600) / result.speed;
      seconds += duration;
      nm += distance;
      return {
        ...result,
        course,
        distance,
        duration,
        name: point.code || point.name || 'WP' + (i + 1),
      };
    });
    return { legs, seconds, speed: (nm * 3600) / seconds };
  }
  function fuelCases(distance, settings, spread, estimate) {
    range(spread, 1, 150, 'Шаг ветра');
    const input = [-spread, 0, spread];
    return input.map((delta) => {
      const wind = settings.wind + delta;
      try {
        const data = estimate(distance, { ...settings, wind });
        return { delta, wind, ...data };
      } catch (error) {
        return { delta, wind, error: error.message };
      }
    });
  }
  function descent(current, target, speed, angle, distance) {
    range(current, -1500, 60000, 'Исходная высота');
    range(target, -1500, 60000, 'Цель');
    range(speed, 10, 1200, 'Путевая скорость');
    range(angle, 0.5, 9, 'Угол');
    range(distance, 0.1, 3000, 'Расстояние');
    if (current <= target) throw Error('Начальная высота должна быть больше конечной.');
    const drop = (current - target) * foot;
    const metresPerSec = (speed * nmToMetres) / 3600;
    const slope = Math.tan(angle * rad);
    const requiredNm = drop / slope / nmToMetres;
    const seconds = (distance * 3600) / speed;
    const vs = metresPerSec * slope;
    return {
      requiredNm,
      vs,
      feetPerMin: (vs * 60) / foot,
      seconds,
      needed: drop / seconds,
      deltaNm: distance - requiredNm,
      delay: ((distance - requiredNm) * 3600) / speed,
      requiredAngle: Math.atan(drop / (distance * nmToMetres)) / rad,
    };
  }
  function density(elevation, qnh, temp) {
    range(elevation, -1500, 18000, 'Высота аэродрома');
    range(qnh, 850, 1100, 'QNH');
    range(temp, -80, 65, 'Температура');
    const pressure = qnh * Math.pow(1 - 2.25577e-5 * elevation * foot, 5.25588);
    const pressureAltitude = (1 - Math.pow(pressure / 1013.25, 1 / 5.25588)) / 2.25577e-5 / foot;
    const ratio = ((pressure / 1013.25) * 288.15) / (temp + 273.15);
    const densityAltitude = (1 - Math.pow(ratio, 1 / 4.25588)) / 2.25577e-5 / foot;
    return { pressureAltitude, densityAltitude, ratio, isa: 15 - 0.0065 * elevation * foot };
  }
  function flightCategory(miles, ceiling) {
    if (miles < 1 || ceiling < 500) return 'LIFR';
    if (miles < 3 || ceiling < 1000) return 'IFR';
    if (miles <= 5 || ceiling <= 3000) return 'MVFR';
    return 'VFR';
  }
  function phenomena(body) {
    const descriptors = {
      TS: 'гроза',
      SH: 'ливневые осадки',
      FZ: 'переохлаждённые осадки',
      BL: 'метель или перенос ветром',
      MI: 'поземный',
      BC: 'местами',
      PR: 'частично',
      DR: 'низовой перенос',
    };
    const codes = {
      RA: 'дождь',
      DZ: 'морось',
      SN: 'снег',
      SG: 'снежные зёрна',
      PL: 'ледяная крупа',
      GR: 'град',
      GS: 'мелкий град',
      IC: 'ледяные кристаллы',
      BR: 'дымка',
      FG: 'туман',
      HZ: 'мгла',
      FU: 'дым',
      DU: 'пыль',
      SA: 'песок',
      VA: 'вулканический пепел',
      SQ: 'шквал',
      FC: 'воронка',
      DS: 'пыльная буря',
      SS: 'песчаная буря',
      UP: 'неизвестные осадки',
    };
    const output = [];
    for (const token of body.split(/\s+/)) {
      const parts = /^(\+|-|VC)?(TS|SH|FZ|BL|MI|BC|PR|DR)?([A-Z]{0,6})$/.exec(token);
      if (!parts || parts[3].length % 2 !== 0) continue;
      const groups = parts[3].match(/../g) || [];
      if ((!groups.length && !parts[2]) || groups.some((k) => !codes[k])) continue;
      const strength = { '+': 'сильно', '-': 'слабо', VC: 'поблизости' }[parts[1]];
      output.push(
        [strength, descriptors[parts[2]], ...groups.map((k) => codes[k])]
          .filter(Boolean)
          .join(' · '),
      );
    }
    return output;
  }
  function observation(raw, R) {
    const report = raw
      .trim()
      .toUpperCase()
      .replace(/=$/, '')
      .split(/\s+(?:TEMPO|BECMG|RMK|NOSIG|FM\d{4})\b/)[0];
    const match = /^(?:(?:METAR|SPECI)\s+)?(?:COR\s+)?([A-Z0-9]{4})\s+(\d{6}Z)\s+/.exec(report);
    if (!match) throw Error('Вставь METAR с кодом станции и временем UTC.');
    const station = match[1];
    if (!/^(0[1-9]|[12]\d|3[01])([01]\d|2[0-3])[0-5]\dZ$/.test(match[2]))
      throw Error('Проверь время наблюдения UTC.');
    const wind = R.metarWind(report, station);
    const body = report.slice(match[0].length);
    const temperature = /(?:^|\s)(M?\d\d)\/(M?\d\d|\/\/)?(?=\s|$)/.exec(body);
    const signed = (x) => (x ? Number(x.replace('M', '-')) : null);
    const pressure = /(?:^|\s)(Q|A)(\d{4})(?=\s|$)/.exec(body);
    const qnh = pressure ? Number(pressure[2]) * (pressure[1] === 'Q' ? 1 : 0.3386388667) : null;
    const cavok = /\bCAVOK\b/.test(body);
    const clear = cavok || /\b(SKC|CLR|NSC|NCD)\b/.test(body);
    const metric = /(?:^|\s)(\d{4})(?:NDV)?(?=\s|$)/.exec(body);
    const us = /(?:^|\s)([PM]?)(?:(\d+)\s+)?(\d+)(?:\/(\d+))?SM(?=\s|$)/.exec(body);
    let miles = null,
      visibility = '—';
    if (cavok || metric) {
      const metres = cavok || metric[1] === '9999' ? 10000 : Number(metric[1]);
      miles = metres / 1609.344;
      visibility = (metres === 10000 ? '≥ ' : '') + metres + ' м';
    } else if (us && Number(us[4] || 1) > 0) {
      miles = Number(us[2] || 0) + Number(us[3]) / Number(us[4] || 1);
      if (us[1] === 'M') miles -= 0.00001;
      if (us[1] === 'P') miles += 0.00001;
      visibility = us[0].trim();
    }
    const clouds = [...body.matchAll(/\b(FEW|SCT|BKN|OVC|VV)(\d{3}|\/{3})(?:CB|TCU)?(?=\s|$)/g)];
    const ceilingLayers = clouds.filter((c) => ['BKN', 'OVC', 'VV'].includes(c[1]));
    const known = ceilingLayers.filter((c) => c[2] !== '///').map((c) => Number(c[2]) * 100);
    const ceiling = known.length ? Math.min(...known) : null;
    const skyKnown = clear || (clouds.length > 0 && known.length === ceilingLayers.length);
    const category = miles !== null && skyKnown ? flightCategory(miles, ceiling ?? Infinity) : null;
    return {
      station,
      time: match[2],
      wind,
      qnh,
      visibility,
      category,
      ceiling,
      phenomena: phenomena(body),
      temp: signed(temperature?.[1]),
      dew: temperature?.[2] === '///' ? null : signed(temperature?.[2]),
      layers: clouds.map((c) => c[0]),
      clear,
    };
  }
  // NOAA fractional-year approximation. Times are UTC for the airport solar day.
  function solar(point, date) {
    if (!point || !finite(point.lat) || !finite(point.lon)) throw Error('Выбери аэропорт.');
    const base = Date.parse(date + 'T00:00:00Z');
    if (!finite(base)) throw Error('Проверь дату.');
    const year = new Date(base).getUTCFullYear();
    const day = (base - Date.UTC(year, 0, 1)) / dayMs;
    const yearDays = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / dayMs;
    const t = (2 * Math.PI * day) / yearDays;
    const c = Math.cos,
      s = Math.sin;
    const eq =
      229.18 *
      (0.000075 + 0.001868 * c(t) - 0.032077 * s(t) - 0.014615 * c(2 * t) - 0.040849 * s(2 * t));
    const decl =
      0.006918 -
      0.399912 * c(t) +
      0.070257 * s(t) -
      0.006758 * c(2 * t) +
      0.000907 * s(2 * t) -
      0.002697 * c(3 * t) +
      0.00148 * s(3 * t);
    const lat = point.lat * rad;
    const noon = 720 - 4 * point.lon - eq;
    function events(angle) {
      const cos = (s(angle * rad) - s(lat) * s(decl)) / (c(lat) * c(decl));
      if (cos > 1) return { minutes: 0 };
      if (cos < -1) return { minutes: 1440 };
      const half = (4 * Math.acos(cos)) / rad;
      return {
        start: base + (noon - half) * 60000,
        end: base + (noon + half) * 60000,
        minutes: 2 * half,
      };
    }
    return { base, sun: events(-0.833), civil: events(-6) };
  }
  function notes(storage) {
    const key = 'skyroute.notes.v1';
    const map = new Map();
    try {
      const rows = JSON.parse(storage?.getItem(key) || '[]');
      if (Array.isArray(rows)) {
        for (const row of rows.slice(-100)) {
          if (typeof row?.id === 'string' && typeof row.text === 'string')
            map.set(row.id, row.text.slice(0, 2000));
        }
      }
    } catch {}
    return {
      read: (id) => map.get(id) || '',
      write(id, text) {
        if (!map.has(id) && map.size >= 100 && text.trim())
          throw Error('Лимит 100 заметок. Освободи одну запись.');
        if (text.trim()) map.set(id, text.slice(0, 2000));
        else map.delete(id);
        try {
          storage.setItem(key, JSON.stringify([...map].map(([id, text]) => ({ id, text }))));
          return true;
        } catch {
          return false;
        }
      },
      entries: () => [...map.keys()],
    };
  }
  function countdown(now = Date.now) {
    let end = null,
      remaining = 0;
    return {
      start(seconds) {
        remaining = range(seconds, 1, 86400, 'Секунды') * 1000;
        end = now() + remaining;
      },
      tick() {
        const running = end !== null;
        if (running) remaining = Math.max(0, end - now());
        const done = running && !remaining;
        if (done) end = null;
        return { seconds: Math.ceil(remaining / 1000), running: end !== null, done };
      },
      pause() {
        if (end !== null) remaining = Math.max(0, end - now());
        end = null;
      },
      resume() {
        if (end === null && remaining > 0) end = now() + remaining;
      },
      reset() {
        end = null;
        remaining = 0;
      },
    };
  }
  const api = {
    progress,
    diversions,
    windTriangle,
    windPlan,
    fuelCases,
    descent,
    density,
    observation,
    solar,
    notes,
    countdown,
  };
  if (typeof module !== 'undefined') module.exports = api;
  root.SkyPilot = api;
})(globalThis);
