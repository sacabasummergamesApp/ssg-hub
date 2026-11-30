(function () {
  'use strict';
  const START = '2026-12-01T09:00:00.000Z';
  const ZONE = 'Europe/Madrid';
  const charts = typeof module === 'object' && module.exports ? require('./inscripciones-graficos.js') : globalThis.SSGCharts;
  const partsFormat = new Intl.DateTimeFormat('en-GB', {
    timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  });
  function parts(at) {
    const result = {};
    partsFormat.formatToParts(new Date(at)).forEach(function (p) { if (p.type !== 'literal') result[p.type] = Number(p.value); });
    return result;
  }
  function madridDate(value) {
    const match = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})$/.exec(value);
    if (!match) throw new Error('Fecha de Finanzas no reconocida.');
    const [, d, m, y, h, min, s] = match.map(Number);
    const utc = Date.UTC(y, m - 1, d, h, min, s);
    const candidates = [60, 120].map(function (offset) { return utc - offset * 60000; }).filter(function (at) {
      const p = parts(at);
      return p.year === y && p.month === m && p.day === d && p.hour === h && p.minute === min && p.second === s;
    });
    if (candidates.length !== 1) throw new Error('Fecha de Finanzas inválida o ambigua por el cambio de hora.');
    return new Date(candidates[0]).toISOString();
  }
  function validate(data) {
    if (!data || data.version !== 1 || data.startAt !== START || data.timeZone !== ZONE ||
        !Number.isFinite(Date.parse(data.asOf)) || !Array.isArray(data.categories) || data.categories.length !== 9 ||
        !Array.isArray(data.points) || !Array.isArray(data.warnings) ||
        data.warnings.some(function (w) { return !['finance-unavailable', 'unmatched-finance', 'estimated-baseline', 'capture-estimates'].includes(w); })) {
      throw new Error('Historial de estadísticas no válido.');
    }
    charts.calculate(data.categories.map(function (c) { return { id: c.id, name: c.name, teams: 0, athletes: 0 }; }));
    let previous = Date.parse(START) - 1;
    data.points.forEach(function (p) {
      const at = Date.parse(p.at);
      if (!Number.isFinite(at) || at <= previous || at > Date.parse(data.asOf) ||
          !Array.isArray(p.counts) || p.counts.length !== 9 || p.counts.some(function (n) { return !Number.isSafeInteger(n) || n < 0; }) ||
          !Array.isArray(p.max) || p.max.length !== 9 || p.max.some(function (n) { return n !== null && (!Number.isSafeInteger(n) || n <= 0); }) ||
          !Array.isArray(p.estimated) || p.estimated.some(function (id) { return !data.categories.some(function (c) { return c.id === id; }); })) {
        throw new Error('Punto de estadísticas no válido.');
      }
      previous = at;
    });
    if (data.points.length && data.points[0].at !== START) throw new Error('Falta el punto inicial de estadísticas.');
    return data;
  }
  function nextDay(at) {
    const p = parts(at);
    const next = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
    const pad = function (n) { return String(n).padStart(2, '0'); };
    return Date.parse(madridDate(pad(next.getUTCDate()) + '/' + pad(next.getUTCMonth() + 1) + '/' + next.getUTCFullYear() + ' 00:00:00'));
  }
  function aggregate(data, grain) {
    validate(data);
    if (!['hour', 'day'].includes(grain)) throw new Error('Granularidad no válida.');
    if (!data.points.length) return [];
    const end = Date.parse(data.asOf);
    let at = Date.parse(START);
    let index = 0;
    let current = data.points[0];
    const result = [];
    let estimated = new Set(current.estimated);
    while (true) {
      while (index + 1 < data.points.length && Date.parse(data.points[index + 1].at) <= at) {
        current = data.points[++index];
        current.estimated.forEach(function (id) { estimated.add(id); });
      }
      result.push({ at: new Date(at).toISOString(), counts: current.counts, estimated: Array.from(estimated) });
      estimated = new Set();
      if (at === end) break;
      at = Math.min(end, grain === 'hour' ? at + 3600000 : nextDay(at));
    }
    return result;
  }
  function sellouts(data) {
    validate(data);
    return data.categories.map(function (category, i) {
      let estimated = false;
      for (const point of data.points) {
        estimated = estimated || point.estimated.includes(category.id);
        if (point.max[i] !== null && point.counts[i] >= point.max[i]) {
          return { id: category.id, at: point.at, elapsedMs: Date.parse(point.at) - Date.parse(START), estimated: estimated };
        }
      }
      return { id: category.id, at: null, elapsedMs: null, estimated: estimated };
    });
  }
  function element(tag, text, className) {
    const el = document.createElement(tag);
    if (text !== null) el.textContent = text;
    if (className) el.className = className;
    return el;
  }
  function svgElement(tag, attributes, text) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.keys(attributes).forEach(function (name) { el.setAttribute(name, attributes[name]); });
    if (text != null) el.textContent = text;
    return el;
  }
  const labelFormats = new Map();
  function label(at, grain) {
    if (!labelFormats.has(grain)) {
      labelFormats.set(grain, new Intl.DateTimeFormat('es-ES', {
        timeZone: ZONE, day: '2-digit', month: '2-digit',
        ...(grain !== 'day' ? { hour: '2-digit', minute: '2-digit', timeZoneName: 'shortOffset' } : {}),
        ...(grain === 'exact' ? { year: 'numeric', second: '2-digit' } : {})
      }));
    }
    return labelFormats.get(grain).format(new Date(at));
  }
  function duration(ms) {
    const minutes = Math.floor(ms / 60000);
    return Math.floor(minutes / 1440) + ' d ' + Math.floor(minutes % 1440 / 60) + ' h ' + minutes % 60 + ' min ' + Math.floor(ms / 1000) % 60 + ' s';
  }
  function setup(container) {
    let data = null;
    let grain = 'hour';
    const hidden = new Set();
    function draw() {
      container.replaceChildren();
      container.appendChild(element('p', 'Inicio: 1 de diciembre de 2026, 10:00 (hora peninsular española). Inscripciones netas por equipos; las previas se asignan al inicio.', 'ssg-chart-note'));
      if (!data) {
        container.appendChild(element('p', 'El monitor todavía no ha publicado el historial de estadísticas.', 'ssg-chart-note'));
        return;
      }
      validate(data);
      const control = element('label', 'Agrupar por: ', 'ssg-stats-control');
      const select = element('select', null);
      select.setAttribute('aria-label', 'Granularidad de estadísticas');
      [['hour', 'Horas'], ['day', 'Días']].forEach(function (item) {
        const option = element('option', item[1]);
        option.value = item[0];
        select.appendChild(option);
      });
      select.value = grain;
      select.addEventListener('change', function () { grain = select.value; draw(); });
      control.appendChild(select);
      container.appendChild(control);
      if (!data.points.length) {
        container.appendChild(element('p', 'La recogida comienza el 01/12/2026 a las 10:00. Aún no hay intervalos de venta.', 'ssg-chart-note'));
        return;
      }
      container.appendChild(element('p', 'Las líneas muestran el total neto al cierre de cada hora o día de Madrid. El último intervalo es parcial. Pasa sobre los puntos para ver las cifras. Las horas cotejadas son de cobro/devolución, no necesariamente de alta.', 'ssg-chart-note'));
      const warnings = {
        'finance-unavailable': 'No se pudo cotejar la última captura con Finanzas.',
        'unmatched-finance': 'Hay movimientos de Finanzas sin categoría inequívoca; no se pueden reconstruir todos los cambios entre capturas.',
        'estimated-baseline': 'No hubo captura previa al inicio: el punto inicial es una reconstrucción estimada.',
        'capture-estimates': 'Hay cambios con hora estimada de detección; no se atribuye una hora de cobro no verificada.'
      };
      data.warnings.forEach(function (w) { container.appendChild(element('p', 'ATENCIÓN: ' + warnings[w], 'ssg-stats-warning')); });
      const series = aggregate(data, grain);
      const legend = element('div', null, 'ssg-stats-legend');
      data.categories.forEach(function (c, i) {
        const item = element('label', null);
        const checkbox = element('input', null);
        checkbox.type = 'checkbox';
        checkbox.checked = !hidden.has(c.id);
        checkbox.addEventListener('change', function () {
          if (checkbox.checked) hidden.delete(c.id); else hidden.add(c.id);
          draw();
        });
        const swatch = element('span', '━', 'ssg-series-' + i);
        item.append(checkbox, swatch, document.createTextNode(c.name));
        legend.appendChild(item);
      });
      container.appendChild(legend);
      const wrap = element('div', null, 'ssg-stats-scroll');
      const svg = svgElement('svg', { viewBox: '0 0 960 400', role: 'img', 'aria-label': 'Evolución de equipos inscritos netos por categoría, agrupada por ' + (grain === 'hour' ? 'horas' : 'días'), class: 'ssg-stats-lines' });
      svg.appendChild(svgElement('text', { x: 50, y: 20 }, 'Equipos inscritos netos'));
      const start = Date.parse(START), end = Date.parse(data.asOf);
      const maximum = Math.max(5, Math.ceil(series.reduce(function (maximum, p) {
        return Math.max(maximum, ...p.counts.filter(function (_, i) { return !hidden.has(data.categories[i].id); }));
      }, 0) / 5) * 5);
      const x = function (at) { return 50 + (Date.parse(at) - start) / Math.max(1, end - start) * 880; };
      const y = function (n) { return 330 - n / maximum * 290; };
      for (let tick = 0; tick <= 5; tick++) {
        const value = Math.ceil(maximum / 5 * tick);
        svg.appendChild(svgElement('line', { x1: 50, x2: 930, y1: y(value), y2: y(value), class: 'ssg-stats-grid' }));
        svg.appendChild(svgElement('text', { x: 42, y: y(value) + 4, 'text-anchor': 'end' }, String(value)));
      }
      const ticks = [...new Set([0, 1, 2, 3, 4, 5].map(function (n) { return Math.round((series.length - 1) * n / 5); }))];
      ticks.forEach(function (index, i) {
        const time = series[index].at;
        svg.appendChild(svgElement('text', { x: x(time), y: 355 + i % 2 * 22, 'text-anchor': i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle' }, label(time, series.length <= 2 ? 'hour' : grain)));
      });
      data.categories.forEach(function (c, i) {
        if (hidden.has(c.id)) return;
        const group = svgElement('g', { 'data-stat-category': c.id, class: 'ssg-series-' + i });
        group.appendChild(svgElement('polyline', { points: series.map(function (p) { return x(p.at).toFixed(2) + ',' + y(p.counts[i]).toFixed(2); }).join(' '), fill: 'none' }));
        series.forEach(function (p, j) {
          if (j && j !== series.length - 1 && p.counts[i] === series[j - 1].counts[i] && !p.estimated.includes(c.id)) return;
          const dot = svgElement('circle', { cx: x(p.at), cy: y(p.counts[i]), r: p.estimated.includes(c.id) ? 5 : 3, class: p.estimated.includes(c.id) ? 'ssg-stats-estimated' : '' });
          dot.appendChild(svgElement('title', {}, c.name + ': ' + p.counts[i] + ' equipos · ' + label(p.at, 'exact') + (p.estimated.includes(c.id) ? ' · hora estimada' : '')));
          group.appendChild(dot);
        });
        svg.appendChild(group);
      });
      wrap.appendChild(svg);
      container.appendChild(wrap);
      container.appendChild(element('p', 'Círculo grande: intervalo con cambios de hora estimada. Las cifras son inscripciones netas, no ingresos económicos. Las altas de importe cero también cuentan.', 'ssg-chart-note'));
      const tableWrap = element('div', null, 'ssg-stats-scroll');
      const table = element('table', null);
      table.appendChild(element('caption', 'Tiempo hasta el primer SOLD OUT observado desde la apertura'));
      const head = element('tr', null);
      ['Categoría', 'Equipos / Máx.', 'Primer SOLD OUT (Madrid)', 'Tiempo desde el inicio'].forEach(function (text) {
        const th = element('th', text);
        th.scope = 'col';
        head.appendChild(th);
      });
      table.appendChild(head);
      const final = data.points[data.points.length - 1];
      sellouts(data).forEach(function (soldout, i) {
        const tr = element('tr', null);
        [data.categories[i].name, final.counts[i] + ' / ' + (final.max[i] === null ? '—' : final.max[i]),
          soldout.at ? label(soldout.at, 'exact') + (soldout.estimated ? ' (estimado)' : '') : 'No alcanzado',
          soldout.at ? duration(soldout.elapsedMs) + (soldout.estimated ? ' (estimado)' : '') : final.max[i] === null ? 'Aforo desconocido' : 'En venta'].forEach(function (text) { tr.appendChild(element('td', text)); });
        table.appendChild(tr);
      });
      tableWrap.appendChild(table);
      container.appendChild(tableWrap);
    }
    const view = charts.setupView(container, function (value) { data = value; draw(); });
    return {
      update: function (value) { view.update(value || null); },
      refresh: view.refresh,
      clear: function () { data = null; grain = 'hour'; hidden.clear(); view.clear(); }
    };
  }
  const api = { START: START, ZONE: ZONE, madridDate: madridDate, validate: validate, aggregate: aggregate, sellouts: sellouts, setup: setup };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.SSGStatistics = api;
}());
