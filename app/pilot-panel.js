(function (root) {
  'use strict';
  function mount({ state, storage, R, notice, ui }) {
    const P = root.SkyPilot,
      M = root.SkyJourney;
    const { element, button, metric, metrics, block, line, newTable, fmt } = ui;
    const notebook = P.notes(storage);
    const timer = P.countdown();
    let selected = 'live',
      ticker = null,
      timerPaint = null,
      metarDraft = null;
    const drafts = new Map();
    function label(text, input) {
      const el = element('label');
      el.append(element('span', text), input);
      return el;
    }
    function hint(text) {
      return element('p', text, 'pt-hint');
    }
    function warning(error) {
      return element('p', error.message || String(error), 'jd-warning');
    }
    function field(type, value) {
      const input = element('input');
      input.type = type;
      input.value = value ?? '';
      return input;
    }
    function tool(name, help, view) {
      const title = element('h3', name);
      view.append(title, hint(help));
    }
    function form(view, fields, calculate) {
      const controls = element('div', undefined, 'pt-fields');
      const result = element('div', undefined, 'pt-answer');
      const inputs = [];
      const capture = selected;
      const plan = state().plan;
      const hash = [
        capture,
        plan.from?.code,
        plan.to?.code,
        plan.alt,
        plan.via.length,
        ...fields.map((f) => f[1]),
      ].join('/');
      const saved = drafts.get(hash);
      fields.forEach(([text, value, min, max, step], i) => {
        const input = field('number', saved?.[i] ?? value);
        input.min = min;
        input.max = max;
        input.step = step || 'any';
        input.required = true;
        input.inputMode = 'decimal';
        inputs.push(input);
        controls.append(label(text, input));
      });
      function run() {
        result.replaceChildren();
        try {
          for (const input of inputs) {
            if (!input.validity.valid)
              throw Error('Проверь поле «' + input.parentElement.firstChild.textContent + '».');
          }
          calculate(result, ...inputs.map((x) => x.valueAsNumber));
        } catch (error) {
          result.replaceChildren(warning(error));
        }
      }
      for (const input of inputs)
        input.oninput = () => {
          if (drafts.size >= 50) drafts.clear();
          drafts.set(
            hash,
            inputs.map((n) => n.value),
          );
          run();
        };
      const reset = button('Вернуть исходные значения', () => {
        drafts.delete(hash);
        inputs.forEach((input, i) => (input.value = fields[i][1] ?? ''));
        run();
      });
      view.append(controls, result, reset);
      run();
      return inputs;
    }
    function monitor(view) {
      tool(
        'Рейс сейчас',
        'Новые данные раз в секунду. ETA предполагает постоянную путевую скорость.',
        view,
      );
      const area = element('div', undefined, 'pt-answer');
      view.append(area);
      function update() {
        const { fix, plan } = state();
        try {
          const p = P.progress(plan, fix, R);
          const bar = element('progress');
          bar.max = 100;
          if (p.percent !== null) bar.value = p.percent;
          const next = block(
            (fix.source || 'Симулятор') + ' · ' + plan.from.code + ' → ' + plan.to.code,
          );
          if (p.percent !== null) {
            next.append(
              bar,
              line('По маршруту', fmt(p.percent, 1) + ' %'),
              line('Следующая точка', p.next || '—'),
            );
          } else next.append(hint('Дальше 5 NM от линии плана. Расчёт ETA приостановлен.'));
          next.append(
            line('По прямой до прилёта', fmt(p.direct, 1) + ' NM'),
            line('Высота над морем', fmt(fix.mslM) + ' м'),
            line('Высота над землёй', fmt(fix.aglM) + ' м'),
            line('Вертикальная скорость', fmt(fix.verticalMps, 1) + ' м/с'),
          );
          area.replaceChildren(
            metrics(
              metric('Осталось', fmt(p.remaining, 1) + ' NM'),
              metric('GS', fmt(p.speed) + ' kt'),
              metric('В пути ещё', M.duration(p.seconds)),
              metric('ETA', M.clock(p.eta) + (p.days ? ' +' + p.days : '')),
            ),
            next,
          );
        } catch (error) {
          area.replaceChildren(warning(error));
        }
      }
      update();
      const id = root.setInterval(update, 1000);
      return () => root.clearInterval(id);
    }
    function alternate(view) {
      tool(
        'Подбор запасного',
        'Ближайшие аэродромы с известной длиной ВПП. Проверь покрытие, погоду и доступность в сцене.',
        view,
      );
      const origin = element('select');
      origin.add(new Option('Аэропорт прилёта', 'destination'));
      origin.add(new Option('Текущее положение', 'fix'));
      const controls = element('div', undefined, 'pt-fields');
      const radius = field('number', 120),
        length = field('number', 1000);
      radius.min = 1;
      radius.max = 500;
      length.min = 0;
      length.max = 6000;
      controls.append(
        label('Отсчёт', origin),
        label('Радиус, NM', radius),
        label('Минимум ВПП, м', length),
      );
      const area = element('div', undefined, 'pt-answer');
      const message = element('p');
      message.setAttribute('role', 'status');
      function search() {
        message.textContent = '';
        const { airports, plan, fix, stripsFor, setAlternate } = state();
        area.replaceChildren();
        try {
          if (!plan.to) throw Error('Сначала выбери аэропорт прилёта.');
          const centre = origin.value === 'fix' ? fix : plan.to;
          const rows = P.diversions(
            centre,
            plan.to,
            airports,
            stripsFor,
            radius.valueAsNumber,
            length.valueAsNumber,
            R,
          );
          if (!rows.length && !airports.some(a => stripsFor(a.code).length)) {
            throw Error('Нет данных ВПП. При сборке выполни npm run data:runways перед npm run preview.');
          }
          if (!rows.length) throw Error('Совпадений нет. Увеличь радиус или уменьши длину ВПП.');
          const table = newTable(['ICAO', 'NM', 'Путь', 'ВПП', 'Длина', 'Выбор']);
          const shown = rows.slice(0, 20);
          for (const row of shown) {
            const code = row.airport.code;
            const choose = button(plan.alternate?.code === code ? 'Выбран' : 'Назначить', () => {
              try {
                setAlternate(row.airport);
                search();
                message.textContent = 'Запасной ' + code + ' · расчёт топлива обновлён.';
              } catch (error) {
                message.textContent = error.message;
              }
            });
            choose.disabled = plan.alternate?.code === code;
            choose.setAttribute('aria-label', 'Назначить ' + code);
            const name = element('b', code);
            name.title = row.airport.name;
            table.add([
              name,
              fmt(row.distance, 1),
              (Math.round(row.course) % 360) + '°',
              row.runway || '—',
              fmt(row.length) + ' м',
              choose,
            ]);
          }
          area.append(
            hint('Показано ' + shown.length + ' из ' + rows.length + ' · по расстоянию'),
            table.scroller,
          );
        } catch (error) {
          area.append(warning(error));
        }
      }
      view.append(controls, button('Обновить список', search), message, area);
      origin.onchange = search;
      radius.onchange = search;
      length.onchange = search;
      search();
    }
    function wind(view) {
      tool(
        'Ветровой треугольник',
        'Задай ветер на эшелоне. Расчёт использует начальный истинный путь каждого участка и одну TAS.',
        view,
      );
      const { plan, settings } = state();
      form(
        view,
        [
          ['TAS, kt', settings.speed, 1, 1200],
          ['Ветер от, °', 270, 0, 360],
          ['Скорость, kt', 20, 0, 300],
        ],
        (area, tas, from, wind) => {
          const result = P.windPlan(plan, tas, from, wind, R);
          const table = newTable(['Точка', 'Путь', 'Поправка', 'Курс', 'GS, kt', 'Время']);
          for (const l of result.legs) {
            table.add([
              l.name,
              fmt(l.course, 1) + '°',
              fmt(l.correction, 1) + '°',
              fmt(l.heading, 1) + '°',
              fmt(l.speed, 1),
              M.duration(l.duration),
            ]);
          }
          area.append(
            metrics(
              metric('Время', M.duration(result.seconds)),
              metric('Средняя GS', fmt(result.speed, 1) + ' kt'),
            ),
            table.scroller,
          );
        },
      );
    }
    function fuel(view) {
      tool(
        'Топливо при разном ветре',
        'Сравнение трёх вариантов по профилю самолёта. Положительные значения ветра означают встречный ветер. План не меняется.',
        view,
      );
      const snap = state();
      form(view, [['Разница ветра, kt', 15, 1, 150, 1]], (area, spread) => {
        const info = M.brief(snap, R, '');
        const scenarios = P.fuelCases(info.nm, snap.settings, spread, root.SkyFuel.estimate);
        const table = newTable(['Ветер kt', 'GS kt', 'Время', 'Всего кг', 'Δ кг', 'Перегруз кг']);
        for (const s of scenarios) {
          if (s.error) {
            table.add([s.wind, '—', 'Недоступно', '—', '—', '—']);
            continue;
          }
          const delta = s.block - scenarios[1].block;
          table.add([
            s.wind,
            fmt(s.gs),
            M.duration(s.hours * 3600),
            fmt(s.block, 1),
            Number.isFinite(delta) ? (delta > 0 ? '+' : '') + fmt(delta, 1) : '—',
            fmt(s.overweight, 1),
          ]);
        }
        area.append(table.scroller);
        for (const s of scenarios) if (s.error) area.append(hint(s.wind + ' kt · ' + s.error));
      });
    }
    function descent(view) {
      tool(
        'Калькулятор снижения',
        'Сравни снижение по заданному углу и по оставшейся дистанции. Исходные данные берутся при открытии. Без учёта рельефа и ограничений.',
        view,
      );
      const { plan, fix, toFt, fuel } = state();
      let remaining;
      if (plan.from && plan.to && fix)
        remaining = R.remainingNm([plan.from, ...plan.via, plan.to], fix);
      form(
        view,
        [
          [
            'Высота, ft',
            Number.isFinite(fix?.mslM) ? Math.round(fix.mslM / 0.3048) : plan.alt,
            -1500,
            60000,
          ],
          ['Цель, ft', toFt ?? 0, -1500, 60000],
          [
            'GS, kt',
            fix?.groundMps > 5
              ? Math.round((fix.groundMps * 3600) / 1852)
              : Math.round(fuel?.gs || 150),
            10,
            1200,
          ],
          ['Угол, °', 3, 0.5, 9],
          [
            'До цели, NM',
            remaining > 0 ? Math.max(0.1, Number(remaining.toFixed(1))) : 40,
            0.1,
            3000,
          ],
        ],
        (area, ...values) => {
          const result = P.descent(...values);
          const card = block('Для текущей дистанции');
          card.append(
            line('Среднее снижение', fmt(result.needed, 2) + ' м/с'),
            line('Угол', fmt(result.requiredAngle, 2) + '°'),
            line('До цели', M.duration(result.seconds)),
          );
          area.append(
            metrics(
              metric('До цели от TOD', fmt(result.requiredNm, 1) + ' NM'),
              metric('Вниз', fmt(result.vs, 2) + ' м/с'),
              metric('Вниз', fmt(result.feetPerMin) + ' ft/min'),
              metric(
                result.delay >= 0 ? 'До TOD' : 'После TOD',
                M.duration(Math.abs(result.delay)),
              ),
            ),
            card,
          );
          if (toFt === null) area.append(hint('Высота прилёта не задана. Проверь поле «Цель».'));
        },
      );
    }
    function weather(view) {
      tool(
        'Расшифровка METAR',
        'Сводка с панели прилёта или ручной ввод. Категория по видимости и потолку облачности. Время и актуальность проверь отдельно.',
        view,
      );
      const input = element('textarea');
      input.value = metarDraft ?? state().rawWeather;
      input.placeholder = 'EPKK 121200Z 27012KT 6000 BKN025 10/04 Q1012';
      input.maxLength = 1024;
      input.setAttribute('aria-label', 'Текст METAR');
      const result = element('div', undefined, 'pt-answer');
      function parse() {
        result.replaceChildren();
        if (!input.value.trim()) return;
        try {
          const m = P.observation(input.value, R);
          const card = block(m.station + ' · ' + m.time);
          const wind = m.wind;
          card.append(
            line(
              'Ветер',
              wind
                ? (wind.direction === null ? 'VRB' : wind.direction + '°') +
                    ' · ' +
                    fmt(wind.speed, 1) +
                    ' kt'
                : '—',
            ),
            line('Порывы', fmt(wind?.gust, 1) + ' kt'),
            line('Слои', m.layers.join(' · ') || (m.clear ? 'Без значимой облачности' : '—')),
            line('Точка росы', fmt(m.dew) + ' °C'),
          );
          const category = metric('Категория', m.category || '—');
          category.dataset.category = m.category || 'unknown';
          result.append(
            metrics(
              category,
              metric('Видимость', m.visibility),
              metric('Потолок', fmt(m.ceiling) + ' ft'),
              metric('Температура', fmt(m.temp) + ' °C'),
            ),
            card,
          );
          card.append(line('Давление', fmt(m.qnh, 1) + ' гПа'));
          for (const name of m.phenomena) card.append(line('Явления', name));
          if (!m.category) result.append(hint('Недостаточно данных для категории.'));
        } catch (error) {
          result.append(warning(error));
        }
      }
      input.oninput = () => {
        metarDraft = input.value;
        parse();
      };
      view.append(
        input,
        button('Взять сводку прилёта', () => {
          metarDraft = null;
          input.value = state().rawWeather;
          parse();
        }),
        result,
      );
      parse();
    }
    function atmosphere(view) {
      tool(
        'Высота по плотности',
        'Модель стандартной атмосферы для сухого воздуха. Погода подставляется только при совпадении ICAO прилёта.',
        view,
      );
      const snapshot = state();
      let weather;
      try {
        const m = P.observation(metarDraft ?? snapshot.rawWeather, R);
        if (m.station === snapshot.plan.to?.code) weather = m;
      } catch {}
      view.append(
        hint(
          weather
            ? 'Станция ' + weather.station + ' · ' + weather.time + ' · проверь заполненные поля'
            : 'Исходные значения давления и температуры стандартные.',
        ),
      );
      form(
        view,
        [
          ['Аэродром, ft', snapshot.toFt ?? 0, -1500, 18000],
          ['QNH, гПа', Number((weather?.qnh ?? 1013.25).toFixed(2)), 850, 1100],
          ['Температура, °C', weather?.temp ?? 15, -80, 65],
        ],
        (area, ...values) => {
          const d = P.density(...values);
          const card = block('Атмосфера');
          card.append(
            line('Высота по давлению', fmt(d.pressureAltitude) + ' ft'),
            line('Высота по плотности', fmt(d.densityAltitude) + ' ft'),
            line('Плотность относительно уровня моря', fmt(d.ratio * 100, 1) + ' %'),
            line('Температура ISA', fmt(d.isa, 1) + ' °C'),
            line('Отклонение от ISA', fmt(values[2] - d.isa, 1) + ' °C'),
          );
          area.append(card);
        },
      );
    }
    function sun(view) {
      tool(
        'Световой день',
        'Приближённое солнечное время для даты аэродрома. Все часы указаны в UTC. Рельеф и погода не учитываются.',
        view,
      );
      const date = field('date', new Date().toISOString().slice(0, 10));
      const cards = element('div', undefined, 'jd-split');
      function show() {
        cards.replaceChildren();
        const { from, to, alternate } = state().plan;
        for (const a of [from, to, alternate].filter(Boolean)) {
          const card = block(a.code);
          try {
            const s = P.solar(a, date.value);
            function clock(t) {
              if (!Number.isFinite(t)) return '—';
              const day = Math.floor((t - s.base) / 86400000);
              return M.clock(t) + (day ? ' (' + (day > 0 ? '+' : '') + day + ')' : '');
            }
            card.append(
              line('Рассвет', clock(s.civil.start)),
              line('Восход', clock(s.sun.start)),
              line('Закат', clock(s.sun.end)),
              line('Сумерки до', clock(s.civil.end)),
              line('Световой день', M.duration(s.sun.minutes * 60)),
            );
            if (!s.sun.minutes) card.append(hint('Солнце не восходит.'));
            if (s.sun.minutes === 1440) card.append(hint('Солнце не заходит.'));
          } catch (error) {
            card.append(warning(error));
          }
          cards.append(card);
        }
        if (!cards.children.length) cards.append(hint('Сначала выбери аэропорт.'));
      }
      date.onchange = show;
      view.append(label('Дата', date), cards);
      show();
    }
    function notes(view) {
      tool(
        'Блокнот маршрута',
        'Отдельная запись для каждой пары аэропортов. До 2000 символов и 100 записей в локальном хранилище.',
        view,
      );
      const { from, to } = state().plan;
      const current = from && to ? from.code + ' → ' + to.code : 'Общая заметка';
      const select = element('select');
      const editor = element('textarea');
      editor.rows = 7;
      editor.maxLength = 2000;
      editor.placeholder = 'Позывной, стоянка, частоты, замечания…';
      editor.setAttribute('aria-label', 'Заметка');
      const caption = element('p');
      const draftsHere = new Map();
      for (const id of new Set([current, 'Общая заметка', ...notebook.entries()]))
        select.add(new Option(id, id));
      function load() {
        editor.value = draftsHere.get(select.value) ?? notebook.read(select.value);
        caption.textContent = editor.value.length + ' / 2000';
      }
      select.onchange = load;
      editor.oninput = () => {
        draftsHere.set(select.value, editor.value);
        try {
          const ok = notebook.write(select.value, editor.value);
          caption.textContent =
            editor.value.length + ' / 2000 · ' + (ok ? 'Сохранено' : 'Только в памяти');
        } catch (error) {
          caption.textContent = error.message;
        }
      };
      view.append(label('Маршрут', select), editor, caption);
      load();
    }
    function stopTicker() {
      if (ticker !== null) root.clearInterval(ticker);
      ticker = null;
    }
    function tick() {
      const status = timer.tick();
      timerPaint?.(status);
      if (status.done) {
        stopTicker();
        notice('Таймер · время вышло');
      }
    }
    function watch() {
      stopTicker();
      ticker = root.setInterval(tick, 250);
      tick();
    }
    function timerView(view) {
      tool(
        'Таймер рейса',
        'Работает и при закрытом Центре полёта, пока запущен SkyRoute. Использует системное время. Звук зависит от настройки сигнала TOD.',
        view,
      );
      const amount = field('number', 5);
      amount.min = 1;
      amount.max = 1440;
      amount.step = 1;
      const display = element('output', undefined, 'pt-time');
      const controls = element('div', undefined, 'jd-controls');
      const error = element('p');
      const start = button('Запустить', () => {
        if (!amount.valueAsNumber || !amount.validity.valid) {
          error.textContent = 'Укажи от 1 до 1440 целых минут.';
          return;
        }
        error.textContent = '';
        timer.start(amount.valueAsNumber * 60);
        watch();
      });
      const pause = button('Пауза', () => {
        tick();
        const s = timer.tick();
        if (s.running) {
          timer.pause();
          stopTicker();
          tick();
        } else if (s.seconds) {
          timer.resume();
          watch();
        }
      });
      const reset = button('Сбросить', () => {
        timer.reset();
        stopTicker();
        tick();
      });
      controls.append(start, pause, reset);
      timerPaint = (s) => {
        const text = M.duration(s.seconds);
        if (display.textContent !== text) display.textContent = text;
        pause.textContent = s.running ? 'Пауза' : 'Продолжить';
        pause.disabled = !s.seconds;
        start.disabled = s.running;
      };
      view.append(label('Минуты', amount), display, controls, error);
      tick();
      return () => {
        timerPaint = null;
      };
    }
    const tools = [
      ['live', 'Рейс сейчас', monitor],
      ['alternate', 'Запасные', alternate],
      ['wind', 'Ветер и курс', wind],
      ['fuel', 'Топливо', fuel],
      ['descent', 'Снижение', descent],
      ['metar', 'METAR', weather],
      ['density', 'Плотность', atmosphere],
      ['sun', 'Световой день', sun],
      ['notes', 'Блокнот', notes],
      ['timer', 'Таймер', timerView],
    ];
    function open(container) {
      const layout = element('div', undefined, 'pt-grid');
      const sidebar = element('div', undefined, 'pt-menu');
      const view = element('section', undefined, 'pt-page');
      let cleanup = null;
      function choose(id) {
        cleanup?.();
        cleanup = null;
        selected = id;
        const item = tools.find((t) => t[0] === id);
        for (const b of sidebar.children)
          b.setAttribute('aria-pressed', String(b.dataset.tool === id));
        view.replaceChildren();
        try {
          cleanup = item[2](view);
        } catch (error) {
          view.append(warning(error));
        }
      }
      for (const [id, title] of tools) {
        const tab = button(title, () => choose(id));
        tab.dataset.tool = id;
        sidebar.append(tab);
      }
      layout.append(sidebar, view);
      container.append(layout);
      choose(selected);
      return () => cleanup?.();
    }
    return { open, dispose: stopTicker };
  }
  root.SkyPilotPanel = { mount };
})(globalThis);
