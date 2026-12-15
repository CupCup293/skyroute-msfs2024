(function (root) {
  'use strict';
  const O = root.SkyOps,
    M = root.SkyJourney;
  const finite = Number.isFinite;
  function mount({ state, storage, R, book, tracks, ui }) {
    const { element: e, button, metric, metrics, block, line, newTable, fmt } = ui;
    const lookup = (code) => state().lookup(code);
    const stars = O.favourites(storage, lookup);
    const board = O.pinBoard(storage);
    const nm = (n) => fmt(n, 1) + ' NM';
    const deg = (n) => fmt(n) + '°';
    const time = (ms) => new Date(ms).toISOString().slice(5, 16).replace('T', ' ') + 'Z';
    const duration = (n) => (finite(n) ? M.duration(n) : '—');
    const pair = (p) => p.from.code + ' → ' + p.to.code;
    const note = (s) => e('p', s, 'op-note');
    function row(...children) {
      const el = e('div', undefined, 'jd-controls op-row');
      el.append(...children);
      return el;
    }
    function input(title, value = '', type = 'text') {
      const el = e('input');
      el.type = type;
      el.value = value;
      el.setAttribute('aria-label', title);
      return el;
    }
    function field(title, node) {
      const el = e('label', title, 'op-field');
      el.append(node);
      return el;
    }
    function select(title, options) {
      const el = e('select');
      el.setAttribute('aria-label', title);
      for (const [key, name] of options) el.add(new Option(name, String(key)));
      return el;
    }
    function chart(title, height = 220) {
      const el = e('canvas', undefined, 'op-chart');
      el.width = 880;
      el.height = height;
      el.setAttribute('role', 'img');
      el.setAttribute('aria-label', title);
      return el;
    }
    function draw(el) {
      const ctx = el.getContext('2d');
      ctx.fillStyle = '#102334';
      ctx.fillRect(0, 0, el.width, el.height);
      ctx.font = '600 17px system-ui';
      ctx.textAlign = 'center';
      function path(nodes, color, width = 3) {
        ctx.beginPath();
        nodes.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.stroke();
      }
      function text(x, y, label, color = '#d1e6f4') {
        ctx.fillStyle = color;
        ctx.fillText(label, x, y);
      }
      return { path, text };
    }
    function diagram(layers) {
      const el = chart('Схема в координатах, север сверху', 310);
      const { path, text } = draw(el);
      const nodes = layers.flatMap((l) => l.points);
      const b = O.boundsForPath(nodes, R);
      const stretch = Math.max(0.08, Math.cos(((b.maxLat + b.minLat) * Math.PI) / 360));
      const scale = Math.min(
        750 / Math.max(0.00001, (b.maxLon - b.minLon) * stretch),
        220 / Math.max(0.00001, b.maxLat - b.minLat),
      );
      let lon = nodes[0].lon;
      text(25, 28, '↑ N');
      for (const layer of layers) {
        const coords = layer.points.map((p) => {
          lon += R.wrapLon(p.lon - lon);
          return [
            440 + (lon - (b.minLon + b.maxLon) / 2) * scale * stretch,
            155 + ((b.minLat + b.maxLat) / 2 - p.lat) * scale,
          ];
        });
        path(coords, layer.color, layer.width);
        if (layer.labels) {
          coords.forEach(([x, y], i) => {
            if (i === 0 || i === coords.length - 1 || coords.length <= 10)
              text(x, y + (i % 2 ? 25 : -12), layer.labels[i], layer.color);
          });
        }
      }
      return el;
    }
    function exportsFor(
      nodes,
      title,
      formats = [
        ['GPX', O.gpx],
        ['GeoJSON', O.geoJSON],
      ],
    ) {
      const card = block('Экспорт · ' + title);
      const output = e('textarea');
      output.hidden = true;
      output.readOnly = true;
      output.setAttribute('aria-label', 'Текст экспорта');
      const help = note('Выбери формат и скопируй текст в файл выбранного формата.');
      const buttons = row();
      for (const [name, fn] of formats) {
        buttons.append(
          button(name, async () => {
            const value = fn(nodes, title);
            output.value = value;
            output.hidden = false;
            output.select();
            try {
              await navigator.clipboard.writeText(value);
              if (output.value === value) help.textContent = name + ' скопирован.';
            } catch {
              help.textContent = 'Выделенный текст можно скопировать через Ctrl+C.';
            }
          }),
        );
      }
      card.append(buttons, help, output);
      return card;
    }
    function open(container) {
      let timer = null;
      const nav = row(),
        view = e('div', undefined, 'op-page');
      const message = e('p', undefined, 'jd-warning');
      message.hidden = true;
      message.setAttribute('role', 'status');
      container.append(nav, message, view);
      function warn(s) {
        message.hidden = !s;
        message.textContent = s;
      }
      function safe(fn) {
        return () => {
          warn('');
          try {
            fn();
          } catch (err) {
            warn(err.message);
          }
        };
      }
      function apply(plan) {
        state().apply(plan);
        container.closest('dialog')?.close();
      }
      function active() {
        const plan = state().plan;
        const nodes = O.points(plan, R);
        const choice = select('Участок', [
          ['', 'Автоматически'],
          ...nodes.slice(1).map((p, i) => [i, O.label(nodes[i], i) + ' → ' + O.label(p, i + 1)]),
        ]);
        const range = select(
          'Шкала NM',
          [1, 3, 5, 10, 25].map((n) => [n, '±' + n + ' NM']),
        );
        range.value = '5';
        const live = e('div');
        const cdi = chart('Самолёт относительно линии пути', 126);
        const status = note('');
        view.append(row(field('Участок', choice), field('Шкала NM', range)), status, live);
        function refresh() {
          const fix = state().fix;
          live.replaceChildren();
          if (!fix || !finite(fix.timeMs) || Math.abs(Date.now() - fix.timeMs) > 6500) {
            status.textContent =
              'Ожидаю свежую позицию самолёта. Для просмотра плана открой «Проверка».';
            return;
          }
          const info = O.trackPlan(plan, fix, R, choice.value === '' ? null : Number(choice.value));
          const l = info.selected,
            scale = Number(range.value);
          const { path, text } = draw(cdi);
          const outside = Math.abs(l.cross) > scale;
          const x = 440 + Math.max(-1, Math.min(1, l.cross / scale)) * 375;
          path(
            [
              [65, 62],
              [815, 62],
            ],
            '#7897ad',
          );
          for (let i = -5; i <= 5; i++) {
            const pos = 440 + i * 75;
            path(
              [
                [pos, 54],
                [pos, 70],
              ],
              '#abc8d8',
              2,
            );
            if (i % 5 === 0) text(pos, 106, fmt((i * scale) / 5));
          }
          path(
            [
              [440, 8],
              [440, 82],
            ],
            '#4fe1c5',
          );
          path(
            [
              [x - 12, 44],
              [x, 18],
              [x + 12, 44],
              [x, 38],
              [x - 12, 44],
            ],
            outside ? '#ffbf68' : '#fafafa',
            4,
          );
          const side = l.cross < 0 ? 'слева' : 'справа';
          status.textContent =
            l.from +
            ' → ' +
            l.to +
            ' · ' +
            (Math.abs(l.cross) < 0.01 ? 'на линии' : nm(Math.abs(l.cross)) + ' ' + side) +
            (outside ? ' · за шкалой' : '');
          const progress = e('progress');
          progress.max = 1;
          progress.value = info.fraction;
          progress.setAttribute('aria-label', 'Пройдено по плану');
          live.append(
            cdi,
            progress,
            metrics(
              metric('По плану', fmt(100 * info.fraction, 1) + '%', nm(info.total)),
              metric('До ' + l.to, nm(l.toEnd), duration(info.until)),
              metric('До прилёта', nm(info.remaining), duration(info.seconds)),
              metric('На точку', deg(l.bearing), 'Истинное направление'),
            ),
            line('Путевая скорость', fmt(info.speed) + ' kt'),
            line(
              'Следующий поворот',
              info.next
                ? (info.turn < 0 ? 'Влево ' : 'Вправо ') +
                    deg(Math.abs(info.turn)) +
                    ' → ' +
                    info.next.to
                : 'Финишный участок',
            ),
          );
          if (l.along < 0 || l.along > l.nm)
            live.append(
              note('За пределами участка. Шкала показывает отклонение от его продолжения.'),
            );
        }
        choice.onchange = range.onchange = safe(refresh);
        refresh();
        timer = setInterval(safe(refresh), 1000);
        view.append(
          note(
            'Автовыбор по ближайшему участку. На пересечениях выбери участок вручную. Время оценено по текущей скорости.',
          ),
        );
      }
      function audit() {
        const { plan } = state();
        const report = O.inspectPlan(plan, R);
        const points = O.points(plan, R);
        view.append(
          metrics(
            metric('План', nm(report.distance)),
            metric('Напрямую', nm(report.direct)),
            metric('Обход', nm(report.distance - report.direct)),
          ),
        );
        const issues = block('Проверка геометрии');
        if (!report.messages.length)
          issues.append(note('Резких разворотов, повторов и необычных расстояний не найдено.'));
        for (const m of report.messages) issues.append(line(m.name, m.reason));
        view.append(issues);
        const card = block('Упрощение пути');
        const tolerance = input('Допуск NM', 1, 'number');
        tolerance.min = 0.05;
        tolerance.step = 0.05;
        tolerance.max = 30;
        const preview = e('div');
        const calculate = () => {
          preview.replaceChildren();
          const result = O.simplify(plan, tolerance.valueAsNumber, R);
          preview.append(
            diagram([
              { points, color: '#f7b467', width: 7 },
              {
                points: O.points(result.plan, R),
                color: '#58e3cf',
                labels: O.points(result.plan, R).map(O.label),
              },
            ]),
            note(
              'Оранжевый — исходный путь. Бирюзовый — после упрощения. Схема соединяет точки прямыми.',
            ),
            line('Убрано точек', result.removed),
            line('Сокращение', nm(result.saved)),
          );
          if (result.removed)
            preview.append(
              button(
                'Применить упрощение',
                safe(() => apply(result.plan)),
              ),
            );
        };
        tolerance.oninput = safe(calculate);
        card.append(
          row(field('Допуск NM', tolerance)),
          preview,
          note(
            'Проверь обязательные точки вручную. Рельеф и ограничения воздушного пространства не учитываются.',
          ),
        );
        calculate();
        view.append(card, exportsFor(points, pair(plan)));
      }
      function history() {
        const { history, plan } = state();
        const title = input('Название версии');
        title.maxLength = 60;
        const list = e('div');
        view.append(
          row(
            field('Название версии', title),
            button(
              'Запомнить',
              safe(() => {
                if (!title.value.trim()) throw Error('Введи название версии.');
                history.record(plan, title.value);
                title.value = '';
                show();
              }),
            ),
          ),
          list,
        );
        function show() {
          const rows = history.list();
          list.replaceChildren();
          if (history.temporary()) warn('Версии доступны только до закрытия приложения.');
          if (!rows.length) list.append(note('Здесь появятся сохранённые планы.'));
          const table = newTable(['Версия', 'Маршрут', 'Высота', 'Отличие', 'Действия']);
          let current = null;
          try {
            current = O.inspectPlan(plan, R).distance;
          } catch {}
          for (const [i, item] of rows.entries()) {
            const p = item.plan;
            const diff = O.inspectPlan(p, R).distance - current;
            const name = e('div', item.title || 'Авто');
            name.append(note(time(item.time)));
            table.add([
              name,
              pair(p) + ' · ' + p.via.length + ' WP',
              p.alt + ' ft ' + p.rules,
              current === null ? '—' : (diff > 0 ? '+' : '') + nm(diff),
              row(
                button(
                  'Открыть',
                  safe(() => apply(p)),
                ),
                button(
                  'Удалить',
                  safe(() => {
                    if (root.confirm('Удалить версию ' + pair(p) + '?')) {
                      history.remove(i);
                      show();
                    }
                  }),
                ),
              ),
            ]);
          }
          if (rows.length) list.append(table.scroller);
        }
        show();
        view.append(
          note(
            'Отличие по длине от открытого плана. Автосохранение объединяет частые изменения. Хранится до 40 версий.',
          ),
        );
      }

      function schedule() {
        const { plan } = state();
        const saved = board.read();
        const codes = input(
          'Цепочка ICAO',
          saved?.codes ?? [plan.from?.code, plan.to?.code].filter(Boolean).join(' '),
        );
        codes.maxLength = 120;
        const date = input(
          'Старт UTC',
          saved?.date || new Date().toISOString().slice(0, 16),
          'datetime-local',
        );
        const turn = input('Стоянка мин', saved?.turn ?? 30, 'number');
        const result = e('div');
        function update() {
          result.replaceChildren();
          const data = { date: date.value, turn: turn.valueAsNumber, codes: codes.value };
          const trip = O.rotation(
            { ...data, start: Date.parse(data.date + 'Z') },
            lookup,
            R,
            root.SkyFuel,
            state().settings,
          );
          const labels = trip.nodes.map((a) => a.code);
          const stops = row();
          for (const [index, code] of labels.entries()) {
            const move = (direction) =>
              safe(() => {
                codes.value = O.reorder(labels, index, direction).join(' ');
                update();
              });
            const left = button('←', move(-1)),
              right = button('→', move(1));
            left.disabled = index === 0;
            right.disabled = index === labels.length - 1;
            left.setAttribute('aria-label', code + ' раньше');
            right.setAttribute('aria-label', code + ' позже');
            stops.append(row(left, e('strong', code), right));
          }
          result.append(
            stops,
            diagram([{ points: trip.nodes, labels, color: '#5fe1d0' }]),
            metrics(
              metric('Расстояние', nm(trip.total)),
              metric('В воздухе', duration(trip.flight)),
              metric('Со стоянками', duration(trip.elapsed)),
              metric('Топливо', fmt(trip.fuel) + ' кг'),
            ),
          );
          const table = newTable(['Рейс', 'Вылет UTC', 'Прибытие UTC', 'Путь', 'Топливо', 'План']);
          for (const leg of trip.segments) {
            table.add([
              pair(leg),
              time(leg.depart),
              time(leg.arrival),
              nm(leg.nm) + ' · ' + deg(leg.course),
              fmt(leg.block) +
                ' кг' +
                (leg.overweight ? ' · перегруз ' + fmt(leg.overweight) + ' кг' : ''),
              button(
                'Открыть рейс',
                safe(() =>
                  apply({ from: leg.from, to: leg.to, via: [], alt: plan.alt, rules: plan.rules }),
                ),
              ),
            ]);
          }
          result.append(
            table.scroller,
            note(
              'Прямые участки по текущему профилю. Топливо суммируется с отдельным резервом на каждый вылет, без запасного. Стоянки только между рейсами.',
            ),
          );
          result.append(exportsFor(trip, 'Календарь UTC', [['ICS', () => O.calendar(trip)]]));
          if (labels.length > 3) {
            const best = O.optimise(data.codes, lookup, R);
            const card = block('Кратчайший порядок остановок');
            card.append(
              note(
                'Первый и последний аэропорт закреплены. Учитывается только расстояние по прямой.',
              ),
            );
            if (best.saved > 0.01) {
              const proposal = best.order.map((a) => a.code);
              card.append(
                line('Предложение', proposal.join(' → ')),
                line('Экономия пути', nm(best.saved)),
              );
              const revised = O.rotation(
                { ...data, codes: proposal.join(' '), start: Date.parse(data.date + 'Z') },
                lookup,
                R,
                root.SkyFuel,
                state().settings,
              );
              card.append(
                line('Раньше на', duration(trip.elapsed - revised.elapsed)),
                line('Меньше топлива', fmt(trip.fuel - revised.fuel, 1) + ' кг'),
              );
              card.append(
                button(
                  'Переставить остановки',
                  safe(() => {
                    codes.value = proposal.join(' ');
                    update();
                  }),
                ),
              );
            } else card.append(note('Текущий порядок уже даёт кратчайший путь.'));
            result.append(card);
          }
          if (!board.save(data)) warn('Не удалось сохранить расписание на устройстве.');
        }
        view.append(
          row(
            field('Цепочка ICAO', codes),
            field('Старт UTC', date),
            field('Стоянка мин', turn),
            button('Рассчитать серию', safe(update)),
          ),
        );
        for (const el of [codes, date, turn]) el.oninput = () => result.replaceChildren();
        const quick = row();
        for (const a of stars.list()) {
          quick.append(
            button('+ ' + a.code, () => {
              codes.value = (codes.value + ' ' + a.code).trim();
              result.replaceChildren();
            }),
          );
        }
        view.append(quick, result);
        if (saved || (plan.from && plan.to)) update();
      }
      function airports() {
        const s = state();
        const query = input('Поиск аэродрома', '', 'search');
        query.placeholder = 'ICAO, IATA или название';
        const list = e('div'),
          detail = e('div');
        let current = s.plan.to || s.plan.from || stars.list()[0];
        function show(a) {
          current = a;
          detail.replaceChildren();
          if (!a) return;
          const card = block(a.code + ' · ' + a.name);
          const pin = button(
            stars.has(a.code) ? 'Убрать из избранного' : 'В избранное',
            safe(() => {
              stars.toggle(a.code);
              search();
              show(a);
              if (stars.temporary()) warn('Избранное доступно до закрытия.');
            }),
          );
          const buttons = row(pin);
          if (s.plan.to && a.code !== s.plan.to.code)
            buttons.append(
              button(
                'Сделать запасным',
                safe(() => {
                  s.setAlternate(a);
                  warn('Запасной аэродром — ' + a.code);
                }),
              ),
            );
          card.append(buttons, line('Координаты', fmt(a.lat, 5) + ', ' + fmt(a.lon, 5)));
          const height = input('Высота поля ft', s.height(a.code) ?? '', 'number');
          const persist = safe(() => {
            const ft = height.valueAsNumber;
            if (
              height.validity.badInput ||
              (height.value !== '' && (!Number.isInteger(ft) || ft < -1500 || ft > 20000))
            )
              throw Error('Введи целую высоту от −1500 до 20 000 ft.');
            warn(
              s.saveHeight(a.code, height.value)
                ? 'Данные обновлены.'
                : 'Высота сохранена только на время сеанса.',
            );
          });
          card.append(row(field('Высота поля ft', height), button('Сохранить высоту', persist)));
          const suggestions = O.suggestedHeights(
            a.code,
            s.plan.arrivalRunway,
            root.SkyRunwayElevations,
          );
          if (suggestions.length) {
            const options = row(e('span', 'Подставить высоту порога'));
            for (const entry of suggestions)
              options.append(
                button(entry.id + ' · ' + entry.ft + ' ft', () => {
                  height.value = entry.ft;
                }),
              );
            card.append(options);
          }
          const metar = input(
            'METAR аэродрома',
            R.metarWind(s.rawWeather, a.code) ? s.rawWeather : '',
          );
          const info = e('div');
          function runways() {
            info.replaceChildren();
            const wind = R.metarWind(metar.value, a.code);
            const strips = O.windRose(s.stripsFor(a.code), wind, R);
            if (!strips.length) {
              info.append(note('Нет геометрии ВПП в этой базе.'));
              return;
            }
            if (metar.value && !wind) info.append(note('Проверь код станции и ветер в METAR.'));
            if (wind)
              info.append(
                note(
                  wind.time +
                    ' · ' +
                    fmt(wind.speed) +
                    ' kt' +
                    (wind.variable ? ' · переменный' : '') +
                    ' · без порывов',
                ),
              );
            info.append(
              diagram(
                strips.map((l) => ({
                  points: [l.a, l.b],
                  labels: [l.id, l.other],
                  color: l.ends.every((x) => x.closed) ? '#e49976' : '#62e3ce',
                  width: 7,
                })),
              ),
            );
            const table = newTable(['ВПП', 'Длина', 'Курс ист.', 'Встречный kt', 'Боковой kt']);
            for (const l of strips) {
              for (const [i, end] of l.ends.entries()) {
                const w = end.wind;
                table.add([
                  end.name + (end.closed ? ' · закрыта' : ''),
                  fmt(l.length) + ' м',
                  deg(i ? R.bearing(l.b, l.a) : l.course),
                  fmt(w?.head, 1),
                  w ? fmt(Math.abs(w.cross), 1) + (w.cross < 0 ? ' слева' : ' справа') : '—',
                ]);
              }
            }
            info.append(table.scroller, note('Отрицательный встречный ветер означает попутный.'));
          }
          metar.oninput = runways;
          runways();
          card.append(field('METAR аэродрома', metar), info);
          detail.append(card);
        }
        function search() {
          list.replaceChildren();
          const options = query.value.trim()
            ? R.findAirports(s.airports, query.value, 10)
            : stars.list();
          if (!options.length)
            list.append(note(query.value ? 'Ничего не найдено.' : 'Добавь сюда частые аэропорты.'));
          const links = row();
          for (const a of options) {
            const link = button(a.code, () => show(a));
            link.title = a.name;
            links.append(link);
          }
          list.append(links);
        }
        query.oninput = search;
        view.append(field('Поиск аэродрома', query), list, detail);
        search();
        show(current);
      }
      function debrief() {
        const options = book.entries().filter((item) => tracks.get(item.end)?.length > 1);
        if (!options.length) {
          view.append(note('Разбор появится после записи рейса с треком MSFS.'));
          return;
        }
        const choose = select(
          'Записанный трек',
          options.map((item, i) => [i, item.route + ' · ' + time(item.end)]),
        );
        const report = e('div');
        function display() {
          report.replaceChildren();
          const item = options[Number(choose.value)];
          const samples = tracks.get(item.end);
          const { plan } = state();
          let match = false;
          try {
            R.validate(plan);
            match = pair(plan) === item.route;
          } catch {}
          const data = O.analyse(samples, R, match ? plan : null);
          const layers = [{ points: samples, color: '#62edcf' }];
          if (match) layers.unshift({ points: O.points(plan, R), color: '#edb569', width: 5 });
          report.append(
            diagram(layers),
            note(
              match
                ? 'Бирюзовый — трек, оранжевый — текущий план между теми же аэропортами.'
                : 'Для сравнения открой план с теми же вылетом и прилётом.',
            ),
            metrics(
              metric('По треку', nm(data.distance), duration(data.duration)),
              metric('Средняя GS', fmt(data.average) + ' kt'),
              metric('Макс. GS', fmt((data.fastest?.groundMps * 3600) / 1852) + ' kt'),
              metric('Потолок трека', fmt(data.highest?.mslM / 0.3048) + ' ft'),
            ),
          );
          if (data.worst)
            report.append(
              line(
                'Макс. удаление от плана',
                nm(data.worst.deviation) + ' · ' + duration(data.worst.seconds),
              ),
            );
          const card = block('Фазы по изменению высоты');
          card.append(
            line('Набор', duration(data.up) + ' · ' + fmt(data.climb) + ' м'),
            line('Горизонт ±0,5 м/с', duration(data.level)),
            line('Снижение', duration(data.down) + ' · ' + fmt(data.descent) + ' м'),
          );
          if (data.missing) card.append(line('Нет измерений', duration(data.missing)));
          const axis = select('Профиль трека', [
            ['mslM', 'Высота MSL, м'],
            ['groundMps', 'Скорость, м/с'],
            ['rate', 'Вертикальная скорость, м/с'],
            ...(match ? [['deviation', 'Отклонение, NM']] : []),
          ]);
          const plot = chart('Изменение параметра по времени');
          const cursor = input('Точка трека', 0, 'range');
          cursor.min = 0;
          cursor.max = samples.length - 1;
          cursor.value = 0;
          const readout = note('');
          function graph() {
            const key = axis.value,
              p = data.trace[Number(cursor.value)];
            const values = data.trace.map((x) => x[key]).filter(finite);
            const { path, text } = draw(plot);
            readout.textContent =
              duration(p.seconds) +
              ' · ' +
              fmt(p.lat, 5) +
              ', ' +
              fmt(p.lon, 5) +
              ' · ' +
              fmt(p[key], 2);
            if (!values.length) {
              text(440, 110, 'Нет данных');
              return;
            }
            const min = Math.min(...values),
              max = Math.max(...values);
            const X = (t) => 95 + (760 * (t.seconds - samples[0].seconds)) / data.duration;
            const Y = (t) => 190 - (160 * (t[key] - min)) / (max - min || 1);
            for (const y of [30, 110, 190]) {
              path(
                [
                  [95, y],
                  [855, y],
                ],
                '#40586b',
                1,
              );
              text(45, y + 5, fmt(max - ((y - 30) * (max - min)) / 160, 1));
            }
            for (let i = 1; i < samples.length; i++) {
              const a = data.trace[i - 1],
                b = data.trace[i];
              if (finite(a[key]) && finite(b[key]))
                path(
                  [
                    [X(a), Y(a)],
                    [X(b), Y(b)],
                  ],
                  '#62edcf',
                );
            }
            path(
              [
                [X(p), 12],
                [X(p), 204],
              ],
              '#ffba65',
              2,
            );
          }
          axis.onchange = cursor.oninput = graph;
          graph();
          card.append(
            axis,
            plot,
            cursor,
            readout,
            note('Расчёт по сохранённым точкам. Прореживание записи сглаживает пики.'),
          );

          const events = block('Превышения по модулю');
          const limit = input('Порог', 5, 'number');
          limit.step = 'any';
          limit.min = 0;
          const list = e('div');
          const limits = { mslM: 3000, groundMps: 120, rate: 5, deviation: 3 };
          const scan = safe(() => {
            list.replaceChildren();
            const found = O.intervals(data.trace, axis.value, limit.valueAsNumber);
            list.append(
              note(
                'Серий выше порога: ' +
                  found.length +
                  '. Длительность между первой и последней точкой серии.',
              ),
            );
            if (!found.length) return;
            const table = newTable(['Начало', 'Конец', 'Длительность', 'Пик', 'Профиль']);
            for (const event of found) {
              table.add([
                duration(samples[event.start].seconds),
                duration(samples[event.end].seconds),
                duration(event.duration),
                fmt(event.value, 2),
                button('К пику', () => {
                  cursor.value = event.peak;
                  graph();
                  cursor.focus();
                  plot.scrollIntoView({ block: 'center' });
                }),
              ]);
            }
            list.append(table.scroller);
          });
          function resetThreshold() {
            limit.value = limits[axis.value];
            scan();
          }
          axis.onchange = () => {
            graph();
            resetThreshold();
          };
          limit.oninput = scan;
          resetThreshold();
          events.append(row(field('Порог в единицах выбранного профиля', limit)), list);
          report.append(
            card,
            events,
            exportsFor(data.trace, item.route, [
              ['GPX', O.gpx],
              ['GeoJSON', O.geoJSON],
              ['CSV', O.telemetryCSV],
            ]),
          );
        }
        choose.onchange = safe(display);
        view.append(choose, report);
        display();
      }
      function switchView(render) {
        clearInterval(timer);
        timer = null;
        view.replaceChildren();
        for (const b of nav.children) b.setAttribute('aria-pressed', String(b.render === render));
        safe(render)();
      }
      for (const [name, render] of [
        ['Навигация', active],
        ['Проверка', audit],
        ['Серия рейсов', schedule],
        ['Аэродромы', airports],
        ['Версии', history],
        ['Разбор', debrief],
      ]) {
        const b = button(name, () => switchView(render));
        b.render = render;
        nav.append(b);
      }
      switchView(active);
      return () => clearInterval(timer);
    }
    return { open };
  }
  root.SkyOpsPanel = { mount };
})(globalThis);
