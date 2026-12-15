(function (root) {
  'use strict';
  const M = root.SkyJourney;
  const fmt = (n, d = 0) => (Number.isFinite(n) ? n.toFixed(d) : '—');
  function element(tag, text, cls) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function button(label, fn) {
    const b = element('button', label);
    b.type = 'button';
    b.addEventListener('click', fn);
    return b;
  }
  function metric(label, value, hint) {
    const box = element('div', undefined, 'jd-metric');
    box.append(element('small', label), element('strong', value));
    if (hint) box.append(element('small', hint));
    return box;
  }
  function block(title) {
    const card = element('section', undefined, 'jd-card');
    card.append(element('h3', title));
    return card;
  }
  function line(name, value) {
    const row = element('div', undefined, 'jd-line');
    row.append(element('span', name), element('b', value));
    return row;
  }
  function metrics(...cards) {
    const list = element('div', undefined, 'jd-metrics');
    list.append(...cards);
    return list;
  }
  function newTable(labels) {
    const scroller = element('div', undefined, 'jd-scroll');
    const table = element('table');
    const heading = table.createTHead().insertRow();
    for (const label of labels) heading.append(element('th', label));
    const body = table.createTBody();
    scroller.append(table);
    return {
      scroller,
      add(values) {
        const row = body.insertRow();
        for (const value of values) {
          const cell = row.insertCell();
          if (value instanceof Node) cell.append(value);
          else cell.textContent = value;
        }
      },
    };
  }
  function checklist(card, signature, checks) {
    const items = [
      'Сверить аэропорты и запасной',
      'Проверить высоты и ВПП',
      'Сверить топливо и массу',
      'Сравнить план с EFB и авионикой',
      'Проверить погоду и заход',
    ];
    const selected = checks.open(signature);
    const progress = element('progress');
    progress.max = items.length;
    const caption = element('small');
    const list = element('div', undefined, 'jd-checks');
    const boxes = [];
    let local = true;
    function update() {
      progress.value = boxes.filter((b) => b.checked).length;
      caption.textContent =
        progress.value + ' из ' + items.length + (local ? '' : ' · только до закрытия');
    }
    items.forEach((text, i) => {
      const label = element('label');
      const input = element('input');
      input.type = 'checkbox';
      input.checked = selected.has(i);
      input.onchange = () => {
        local = checks.set(i, input.checked);
        update();
      };
      boxes.push(input);
      label.append(input, element('span', text));
      list.append(label);
    });
    update();
    card.append(
      progress,
      caption,
      list,
      button('Снять отметки', () => {
        for (const box of boxes) box.checked = false;
        local = checks.clear();
        update();
      }),
    );
  }
  function paint(canvas, samples, coords, position, info) {
    const g = canvas.getContext('2d');
    const w = canvas.width,
      h = canvas.height;
    const xs = coords.map((p) => p.x),
      ys = coords.map((p) => p.y);
    const xmin = Math.min(...xs),
      xmax = Math.max(...xs),
      ymin = Math.min(...ys),
      ymax = Math.max(...ys);
    const k = Math.min(
      (w - 105) / Math.max(xmax - xmin, 0.00001),
      270 / Math.max(ymax - ymin, 0.00001),
    );
    const xy = (p) => [w / 2 + (p.x - (xmin + xmax) / 2) * k, 178 + (p.y - (ymin + ymax) / 2) * k];
    const last = samples[samples.length - 1];
    const at = position.seconds / last.seconds;
    const high = Math.max(1, ...samples.map((p) => p.mslM ?? 0));
    const low = Math.min(0, ...samples.map((p) => p.mslM ?? 0));
    const tx = (s) => 38 + ((w - 76) * s) / last.seconds;
    const ty = (m) => h - 40 - ((m - low) / (high - low)) * 110;
    g.fillStyle = '#0c1925';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#193144';
    g.lineWidth = 1;
    g.beginPath();
    for (let x = 0; x < w; x += 44) {
      g.moveTo(x, 0);
      g.lineTo(x, h);
    }
    for (let y = 0; y < h; y += 44) {
      g.moveTo(0, y);
      g.lineTo(w, y);
    }
    g.stroke();
    g.font = '600 17px system-ui';
    g.fillStyle = '#a8c9da';
    g.fillText('СХЕМА ПУТИ', 20, 27);
    g.fillText('ВЫСОТА · М', 20, 371);
    g.textAlign = 'right';
    g.fillText('N ↑', w - 20, 27);
    g.fillText(fmt(high) + ' м', w - 20, 371);
    g.textAlign = 'left';
    const index = samples.findIndex((p) => p.seconds >= position.seconds);
    const upper = Math.max(1, index);
    const a = coords[upper - 1],
      b = coords[upper];
    const fraction =
      (position.seconds - samples[upper - 1].seconds) /
      (samples[upper].seconds - samples[upper - 1].seconds);
    const [x, y] = xy({ x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction });
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.beginPath();
    g.lineWidth = 4;
    for (const p of coords) g.lineTo(...xy(p));
    g.strokeStyle = '#647d98';
    g.stroke();
    g.beginPath();
    for (let i = 0; i < upper; i++) g.lineTo(...xy(coords[i]));
    g.lineTo(x, y);
    g.strokeStyle = '#44dcc4';
    g.stroke();
    for (const i of [0, coords.length - 1]) {
      const [px, py] = xy(coords[i]);
      g.beginPath();
      g.arc(px, py, 6, 0, Math.PI * 2);
      g.fillStyle = '#fff';
      g.fill();
      const label = info ? (i ? info.end.name : info.legs[0].name) : i ? 'Финиш' : 'Старт';
      g.fillText(label, Math.max(10, Math.min(w - 90, px - 20)), py < 65 ? py + 30 : py - 14);
    }
    g.save();
    g.translate(x, y);
    g.rotate(Math.atan2(b.y - a.y, b.x - a.x));
    g.beginPath();
    g.moveTo(16, 0);
    g.lineTo(-11, 10);
    g.lineTo(-6, 0);
    g.lineTo(-11, -10);
    g.closePath();
    g.fillStyle = '#ffcb70';
    g.strokeStyle = '#122434';
    g.lineWidth = 2;
    g.fill();
    g.stroke();
    g.restore();
    g.beginPath();
    let gap = true;
    for (const p of samples) {
      if (!Number.isFinite(p.mslM)) {
        gap = true;
        continue;
      }
      if (gap) g.moveTo(tx(p.seconds), ty(p.mslM));
      else g.lineTo(tx(p.seconds), ty(p.mslM));
      gap = false;
    }
    g.strokeStyle = '#7ed6fa';
    g.lineWidth = 3;
    g.stroke();
    if (info?.profile) {
      for (const [label, nm] of [
        ['TOC', info.profile.toc],
        ['TOD', info.profile.tod],
      ]) {
        const px = tx(nm * info.secondsPerNm);
        g.fillStyle = '#afc4ce';
        g.fillRect(px, 390, 1, h - 430);
        g.fillText(label, px + (label === 'TOC' ? -37 : 4), 405);
      }
    }
    const cursor = tx(at * last.seconds);
    g.fillStyle = '#ffcb70';
    g.fillRect(cursor - 1, 382, 3, h - 414);
    if (Number.isFinite(position.mslM)) {
      g.beginPath();
      g.arc(cursor, ty(position.mslM), 6, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = '#d5efff';
    g.fillText('00:00:00', 32, h - 11);
    g.fillText(M.duration(last.seconds), w - 122, h - 11);
  }
  function player(container, samples, R, info) {
    const last = samples[samples.length - 1];
    const coords = M.project(samples, R);
    const canvas = element('canvas');
    canvas.width = 1024;
    canvas.height = 550;
    canvas.setAttribute('aria-label', 'Путь и высота по времени');
    const readout = element('div');
    const seek = element('input');
    seek.type = 'range';
    seek.min = 0;
    seek.max = last.seconds;
    seek.step = 'any';
    seek.value = 0;
    seek.setAttribute('aria-label', 'Время на маршруте');
    const speed = element('select');
    speed.setAttribute('aria-label', 'Ускорение воспроизведения');
    for (const n of [1, 5, 15, 30, 60, 120, 300]) speed.add(new Option('×' + n, String(n)));
    speed.value = '60';
    const controls = element('div', undefined, 'jd-controls');
    let timer = null,
      started = 0,
      base = 0;
    function draw(t) {
      seek.value = t;
      const p = M.interpolate(samples, t, R);
      const detail = info ? 'К точке ' + info.legs[p.leg].name : 'По записи MSFS';
      readout.replaceChildren(
        metrics(
          metric('Время', M.duration(t), detail),
          metric('Путь', fmt(p.nm, 1) + ' NM'),
          metric('Высота', fmt(p.mslM) + ' м'),
          metric(
            'Скорость',
            fmt(Number.isFinite(p.groundMps) ? (p.groundMps * 3600) / 1852 : null) + ' kt',
          ),
        ),
      );
      paint(canvas, samples, coords, p, info);
    }
    function pause() {
      if (timer !== null) root.clearInterval(timer);
      timer = null;
      toggle.textContent = 'Старт';
    }
    function play() {
      base = Number(seek.value);
      if (base >= last.seconds) base = 0;
      started = root.performance.now();
      toggle.textContent = 'Пауза';
      timer = root.setInterval(() => {
        const t = Math.min(
          last.seconds,
          base + ((root.performance.now() - started) / 1000) * Number(speed.value),
        );
        draw(t);
        if (t >= last.seconds) pause();
      }, 80);
    }
    function jump(t) {
      pause();
      draw(Math.max(0, Math.min(t, last.seconds)));
    }
    const toggle = button('Старт', () => (timer === null ? play() : pause()));
    seek.oninput = () => jump(Number(seek.value));
    speed.onchange = () => {
      if (timer !== null) {
        pause();
        play();
      }
    };
    controls.append(
      toggle,
      speed,
      button('С начала', () => jump(0)),
    );
    if (info?.profile) {
      controls.append(button('К TOD', () => jump(info.profile.tod * info.secondsPerNm)));
    } else if (!info) controls.append(button('Последняя минута', () => jump(last.seconds - 60)));
    controls.append(button('К концу', () => jump(last.seconds)));
    container.append(readout, canvas, seek, controls);
    draw(0);
    return pause;
  }
  function mount({ host, trigger, state, storage, book, R, status }) {
    const tracks = M.tracks(storage, R);
    const checks = M.checklist(storage);
    const dialog = element('dialog', undefined, 'jd');
    dialog.setAttribute('aria-label', 'Центр полёта');
    const header = element('header');
    const title = element('h2', 'Центр полёта');
    const close = button('Закрыть', () => dialog.close());
    const tabs = element('nav');
    tabs.setAttribute('aria-label', 'Разделы центра полёта');
    const content = element('div', undefined, 'jd-body');
    const alert = element('div', undefined, 'jd-warning');
    alert.hidden = true;
    alert.setAttribute('role', 'alert');
    header.append(title, close);
    dialog.append(header, tabs, alert, content);
    host.append(dialog);
    let stop = null,
      tab = 'brief',
      time = '',
      query = '',
      period = 0,
      trackId = null,
      audio = null,
      sound = false;
    function tone() {
      if (!audio || !sound) return;
      for (const [i, hz] of [660, 880].entries()) {
        const oscillator = audio.createOscillator(),
          gain = audio.createGain();
        const t = audio.currentTime + i * 0.22;
        oscillator.frequency.value = hz;
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.exponentialRampToValueAtTime(0.09, t + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
        oscillator.connect(gain);
        gain.connect(audio.destination);
        oscillator.start(t);
        oscillator.stop(t + 0.2);
      }
    }
    function soundControl() {
      const b = button('', async () => {
        try {
          if (sound) sound = false;
          else {
            audio = audio || new root.AudioContext();
            await audio.resume();
            sound = true;
            tone();
          }
          update();
        } catch {
          sound = false;
          b.textContent = 'Звук недоступен';
        }
      });
      function update() {
        b.textContent = sound ? 'Звук TOD включён' : 'Включить звук TOD';
        b.setAttribute('aria-pressed', String(sound));
      }
      update();
      return b;
    }
    function briefing() {
      const snapshot = state();
      const { plan, fuel } = snapshot;
      const toolbar = element('div', undefined, 'jd-controls');
      const departure = element('input');
      departure.type = 'time';
      departure.value = time;
      departure.setAttribute('aria-label', 'Вылет UTC');
      const recalc = () => {
        time = departure.value;
        render();
      };
      toolbar.append(
        element('b', 'Вылет UTC'),
        departure,
        button('Пересчитать', recalc),
        button('Сейчас', () => {
          time = '';
          render();
        }),
        soundControl(),
      );
      content.append(toolbar);
      let info;
      try {
        info = M.brief(snapshot, R, time);
      } catch (error) {
        content.append(element('p', error.message, 'jd-warning'));
        return;
      }
      const { end } = info;
      const caption = element(
        'h3',
        plan.from.code + ' → ' + plan.to.code + ' · ' + plan.rules + ' · ' + plan.alt + ' ft',
      );
      const day = end.days ? ' (+' + end.days + ' дн.)' : '';
      content.append(
        caption,
        metrics(
          metric('Дистанция', fmt(info.nm, 1) + ' NM', fmt(info.gs) + ' kt'),
          metric('В пути', M.duration(end.seconds), M.clock(info.depart) + ' вылет'),
          metric('Прибытие', M.clock(end.stamp) + day, 'По плану'),
          metric(
            'Начало снижения',
            info.profile ? fmt(info.profile.descent, 1) + ' NM' : '—',
            'До аэропорта',
          ),
        ),
      );
      const layout = element('div', undefined, 'jd-split');
      const summary = block('Топливо и масса');
      if (fuel) {
        for (const [label, key] of [
          ['На маршрут', 'trip'],
          ['Руление', 'taxi'],
          ['Допуск', 'contingency'],
          ['Запасной', 'alternate'],
          ['Резерв', 'reserve'],
          ['Всего', 'block'],
          ['Взлётная масса', 'takeoff'],
        ]) {
          const value = key === 'taxi' ? snapshot.taxi : fuel[key];
          summary.append(line(label, fmt(value, 1) + ' кг'));
        }
      } else summary.append(element('p', 'Заполни характеристики самолёта.'));
      const check = block('Перед вылетом');
      checklist(check, info.signature, checks);
      layout.append(summary, check);
      content.append(layout);
      if (info.warnings.length) {
        const hints = element('ul', undefined, 'jd-warning');
        for (const warning of info.warnings) hints.append(element('li', warning));
        content.append(hints);
      }
      const table = newTable([
        'Точка',
        'Ист. курс',
        'Отрезок NM',
        'От старта NM',
        'Высота ft',
        'Время',
        'UTC',
      ]);
      for (const l of info.legs) {
        table.add([
          l.name,
          l.course === null ? '—' : String(l.course).padStart(3, '0') + '°',
          fmt(l.leg, 1),
          fmt(l.nm, 1),
          fmt(info.height(l.nm)),
          M.duration(l.seconds),
          M.clock(l.stamp) + (l.days ? ' +' + l.days : ''),
        ]);
      }
      content.append(
        table.scroller,
        element('p', 'Высоты по модели 3° без рельефа и ограничений. Только для симулятора.'),
      );
    }
    function archive() {
      const tools = element('div', undefined, 'jd-controls');
      const search = element('input');
      search.type = 'search';
      search.placeholder = 'Поиск по ICAO';
      search.value = query;
      search.setAttribute('aria-label', 'Фильтр рейсов');
      const range = element('select');
      range.setAttribute('aria-label', 'Период журнала');
      for (const days of [0, 7, 30, 90])
        range.add(new Option(days ? days + ' дн.' : 'Все даты', String(days)));
      range.value = String(period);
      const report = element('div');
      const exportBox = element('textarea');
      exportBox.readOnly = true;
      exportBox.hidden = true;
      exportBox.setAttribute('aria-label', 'Данные CSV');
      const rows = () => M.filter(book.entries(), query, period);
      const copy = button('Копировать CSV', async () => {
        const text = M.csv(rows());
        try {
          await root.navigator.clipboard.writeText(text);
          copy.textContent = 'CSV скопирован';
        } catch {
          exportBox.value = text;
          exportBox.hidden = false;
          exportBox.focus();
          exportBox.select();
          copy.textContent = 'Нажми Ctrl+C';
        }
      });
      function refresh() {
        const selected = rows(),
          totals = M.stats(selected);
        exportBox.hidden = true;
        copy.disabled = !selected.length;
        copy.textContent = 'Копировать CSV';
        report.replaceChildren(
          metrics(
            metric('Рейсы', selected.length, 'Аэропортов в планах · ' + totals.airports.size),
            metric('Путь', fmt(totals.nm, 1) + ' NM'),
            metric('В воздухе', M.duration(totals.minutes * 60)),
            metric(
              'Мягкие касания',
              totals.measured ? totals.soft + ' / ' + totals.measured : '—',
              'Только прямые замеры',
            ),
          ),
        );
        if (book.temporary() || tracks.temporary())
          report.append(
            element(
              'p',
              'Хранилище недоступно. Часть данных может остаться только в памяти.',
              'jd-warning',
            ),
          );
        if (!selected.length) {
          report.append(
            element(
              'p',
              book.entries().length
                ? 'Нет рейсов по фильтру.'
                : 'Запусти SkyRoute до взлёта. Рейсы MSFS появятся после посадки.',
            ),
          );
          return;
        }
        const table = newTable(['Посадка UTC', 'План', 'Время', 'Путь NM', 'Касание м/с', 'Трек']);
        for (const row of selected) {
          const replay = tracks.get(row.end)
            ? button('Повтор', () => {
                trackId = row.end;
                switchTab('replay');
              })
            : '—';
          table.add([
            new Date(row.end).toISOString().slice(0, 16).replace('T', ' '),
            row.route,
            M.duration(row.minutes * 60),
            fmt(row.nm, 1),
            Number.isFinite(row.rate) ? (row.exact ? '' : '≈ ') + fmt(row.rate, 1) : '—',
            replay,
          ]);
        }
        report.append(
          table.scroller,
          element(
            'p',
            'Самый длинный рейс · ' +
              totals.longest.route +
              ' · ' +
              fmt(totals.longest.nm, 1) +
              ' NM',
          ),
        );
      }
      search.oninput = () => {
        query = search.value;
        refresh();
      };
      range.onchange = () => {
        period = Number(range.value);
        refresh();
      };
      tools.append(search, range, copy);
      content.append(tools, exportBox, report);
      refresh();
    }
    function replay() {
      const options = book.entries().filter((row) => tracks.get(row.end));
      if (!options.length) {
        content.append(
          element(
            'p',
            'Пока нет записанных треков. Повтор доступен для новых рейсов MSFS с непрерывной телеметрией.',
          ),
        );
        return;
      }
      const row = options.find((r) => r.end === trackId) || options[0];
      trackId = row.end;
      const select = element('select');
      select.setAttribute('aria-label', 'Выбрать трек');
      for (const option of options) {
        select.add(
          new Option(
            option.route +
              ' · ' +
              new Date(option.end).toISOString().slice(0, 16).replace('T', ' ') +
              ' UTC',
            String(option.end),
          ),
        );
      }
      select.value = String(trackId);
      select.onchange = () => {
        trackId = Number(select.value);
        render();
      };
      const tools = element('div', undefined, 'jd-controls');
      const remove = button('Удалить трек', () => {
        const id = row.end;
        if (root.confirm('Удалить только трек? Запись рейса останется в журнале.')) {
          tracks.remove(id);
          trackId = null;
          render();
        }
      });
      tools.append(select, remove);
      content.append(tools);
      stop = player(content, tracks.get(row.end), R, null);
      content.append(
        element(
          'p',
          'Запись MSFS · ' +
            (Number.isFinite(row.rate)
              ? 'Касание ' + (row.exact ? '' : '≈ ') + fmt(row.rate, 1) + ' м/с'
              : 'Нет замера касания'),
        ),
      );
    }
    const ops = root.SkyOpsPanel.mount({
      state, storage, R, book, tracks,
      ui: { element, button, metric, metrics, block, line, newTable, fmt },
    });
    const tools = root.SkyPilotPanel.mount({
      state, storage, R,
      ui: { element, button, metric, metrics, block, line, newTable, fmt },
      notice(message) {
        if (dialog.open) {
          alert.hidden = false;
          alert.textContent = message;
        } else status(message);
        try { tone(); } catch { sound = false; }
      },
    });
    function render() {
      stop?.();
      stop = null;
      content.replaceChildren();
      for (const b of tabs.children) b.setAttribute('aria-pressed', String(b.dataset.view === tab));
      if (tab === 'brief') briefing();
      if (tab === 'tools') stop = tools.open(content);
      if (tab === 'ops') stop = ops.open(content);
      if (tab === 'log') archive();
      if (tab === 'replay') replay();
      if (tab === 'preview') {
        try {
          const info = M.brief(state(), R, time);
          if (!info.secondsPerNm) throw Error('Для репетиции нужна путевая скорость.');
          stop = player(content, M.rehearsal(info, R), R, info);
          content.append(
            element(
              'p',
              'Модель полёта по плану с постоянной скоростью. Симулятор не управляется.',
            ),
          );
        } catch (error) {
          content.append(element('p', error.message, 'jd-warning'));
        }
      }
    }
    function switchTab(id) {
      tab = id;
      render();
      content.scrollTop = 0;
    }
    for (const [id, title] of [
      ['brief', 'Брифинг'],
      ['tools', 'Инструменты'],
      ['ops', 'Маршруты'],
      ['preview', 'Репетиция'],
      ['log', 'Статистика'],
      ['replay', 'Повтор'],
    ]) {
      const b = button(title, () => switchTab(id));
      b.dataset.view = id;
      tabs.append(b);
    }
    function open() {
      if (dialog.open) return;
      dialog.showModal();
      switchTab('brief');
    }
    function hotkey(e) {
      if (e.key !== 'F8' || e.repeat) return;
      e.preventDefault();
      if (dialog.open) dialog.close();
      else open();
    }
    trigger.addEventListener('click', open);
    root.addEventListener('keydown', hotkey);
    dialog.addEventListener('keydown', (e) => e.stopPropagation());
    dialog.addEventListener('keydown', (e) => {
      if (e.key === 'F8' && !e.repeat) dialog.close();
    });
    dialog.addEventListener('close', () => {
      stop?.();
      stop = null;
      alert.hidden = true;
    });
    return {
      sample(fix, row) {
        tracks.push(fix, row);
      },
      notify(message) {
        if (dialog.open) {
          alert.hidden = false;
          alert.textContent = message;
        }
        try {
          tone();
        } catch {
          sound = false;
        }
      },
      dispose() {
        stop?.();
        tools.dispose();
        audio?.close();
        trigger.removeEventListener('click', open);
        root.removeEventListener('keydown', hotkey);
        dialog.remove();
      },
    };
  }
  root.SkyDesk = { mount };
})(globalThis);
