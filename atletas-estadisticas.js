/* Pestaña "Estadísticas de atletas".
   Lee la exportación de Wodbuster (hojas Atletas y Usuarios) en el navegador,
   guarda las inscripciones en la hoja privada del servicio de correo y dibuja
   los gráficos con los recuentos que devuelve el servicio (sin datos personales). */
(function () {
  'use strict';

  const REFRESH_MS = 5 * 60 * 1000;
  const nf = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 });

  /* ---------- Exportación de Wodbuster → inscripciones ---------- */
  function key(s) {
    return String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  }
  function column(headers, name) {
    const k = key(name);
    return headers.filter(function (h) { return key(h) === k; })[0] ||
      headers.filter(function (h) { return key(h).indexOf(k.slice(0, 7)) === 0; })[0] || null;
  }
  function pad(n) { return String(n).padStart(2, '0'); }
  function serialToIso(v) {
    const ms = Math.round((Number(v) - 25569) * 86400000);
    const d = new Date(ms);
    if (isNaN(d)) return '';
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + 'T' +
      pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
  }
  /** Fecha y hora de inscripción: número de serie de Excel, ISO o d/m/aaaa h:mm. */
  function toDateTime(v) {
    const s = String(v || '').trim();
    if (/^\d{5}(\.\d+)?$/.test(s)) return serialToIso(s);
    let m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/.exec(s);
    if (m) return m[1] + '-' + m[2] + '-' + m[3] + 'T' + pad(m[4]) + ':' + m[5];
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ ,]+(\d{1,2}):(\d{2}))?/.exec(s);
    if (m) return m[3] + '-' + pad(m[2]) + '-' + pad(m[1]) + 'T' + pad(m[4] || 0) + ':' + (m[5] || '00');
    return '';
  }
  function toDate(v) {
    const s = String(v || '').trim();
    if (/^\d{4,5}$/.test(s)) return serialToIso(s).slice(0, 10);
    let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
    if (m) return m[3] + '-' + pad(m[2]) + '-' + pad(m[1]);
    m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    return m ? m[1] + '-' + m[2] + '-' + m[3] : '';
  }

  /** Une Atletas (una fila por atleta) con Usuarios (una por equipo; Sexo y Nacido
   *  con una línea por atleta, la primera del capitán) por la fecha de inscripción. */
  function fromTables(atletas, usuarios) {
    const h = atletas.headers;
    const c = {
      email: column(h, 'Email'), fecha: column(h, 'Fecha'), cat: column(h, 'Categoría'), box: column(h, 'Box'),
      pais: column(h, 'Pais'), id: column(h, 'Id'), cap: column(h, 'EsCapitan'),
      nombre: column(h, 'Nombre'), ap1: column(h, 'Apellido1'), ap2: column(h, 'Apellido2')
    };
    if (!c.email || !c.fecha || !c.cat) return null;
    const uh = usuarios ? usuarios.headers : [];
    const uFecha = column(uh, 'Fecha'), uSexo = column(uh, 'Sexo'), uNacido = column(uh, 'Nacido');
    const teams = {};
    if (uFecha) {
      usuarios.records.forEach(function (r) {
        teams[r[uFecha]] = {
          sexo: String(uSexo ? r[uSexo] : '').split(/\r?\n/), nacido: String(uNacido ? r[uNacido] : '').split(/\r?\n/)
        };
      });
    }
    const out = [];
    atletas.records.forEach(function (r) {
      const email = String(r[c.email] || '').trim().toLowerCase();
      if (!email) return;
      const t = teams[r[c.fecha]];
      const captain = /^(1|true|verdadero|s[ií]|yes)$/i.test(String(c.cap ? r[c.cap] : '').trim());
      const line = captain ? 0 : 1;
      out.push({
        email: email,
        nombre: [c.nombre, c.ap1, c.ap2].map(function (k) { return k ? r[k] : ''; }).join(' '),
        categoria: r[c.cat], box: c.box ? r[c.box] : '', pais: c.pais ? r[c.pais] : '',
        sexo: t ? String(t.sexo[line] || '').trim() : '', nacimiento: t ? toDate(t.nacido[line]) : '',
        fecha: toDateTime(r[c.fecha]), equipo: c.id ? r[c.id] : '', capitan: captain
      });
    });
    return out;
  }

  /** Devuelve las inscripciones si el libro es una exportación de Wodbuster, o null. */
  async function fromWorkbook(workbook) {
    if (!workbook || !globalThis.SSGExcel) return null;
    const names = workbook.sheetNames.map(key);
    const ia = names.indexOf('atletas'), iu = names.indexOf('usuarios');
    if (ia < 0) return null;
    const atletas = SSGExcel.table(await workbook.readSheet(ia));
    const usuarios = iu >= 0 ? SSGExcel.table(await workbook.readSheet(iu)) : null;
    return fromTables(atletas, usuarios);
  }

  /* ---------- Dibujo ---------- */
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function svgEl(tag, attrs, text) {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (text != null) e.textContent = text;
    return e;
  }
  function pct(n, d) { return d ? nf.format(100 * n / d) + ' %' : '—'; }
  function fmtDay(iso) { return iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : ''; }

  function card(title, note) {
    const c = el('article', 'ath-card');
    c.appendChild(el('h4', null, title));
    if (note) c.appendChild(el('p', 'ath-note', note));
    return c;
  }
  function legend(items) {
    const p = el('p', 'ath-legend');
    items.forEach(function (it) {
      const s = el('span', null, it[1]);
      const sw = el('i', 'ath-sw ' + it[0]);
      sw.setAttribute('aria-hidden', 'true');
      s.prepend(sw);
      p.appendChild(s);
    });
    return p;
  }
  function tile(label, value, sub) {
    const t = el('div', 'ath-tile');
    t.appendChild(el('span', 'ath-tile-label', label));
    t.appendChild(el('strong', 'ath-tile-value', value));
    if (sub) t.appendChild(el('span', 'ath-tile-sub', sub));
    return t;
  }

  /** Barras horizontales en HTML. rows: [{label, bars:[[{v, cls, title}]], value}] */
  function hbars(rows, max) {
    const box = el('div', 'ath-hbars');
    rows.forEach(function (r) {
      const row = el('div', 'ath-hrow');
      row.appendChild(el('span', 'ath-hlabel', r.label));
      const group = el('div', 'ath-hgroup');
      r.bars.forEach(function (segments) {
        const track = el('div', 'ath-htrack');
        segments.forEach(function (s) {
          if (!s.v) return;
          const seg = el('span', 'ath-seg ' + s.cls);
          seg.style.width = (100 * s.v / (max || 1)) + '%';
          seg.title = s.title;
          seg.setAttribute('aria-label', s.title);
          seg.tabIndex = 0;
          track.appendChild(seg);
        });
        group.appendChild(track);
      });
      row.appendChild(group);
      row.appendChild(el('span', 'ath-hvalue', r.value));
      box.appendChild(row);
    });
    return box;
  }

  /** Inscripciones acumuladas desde la apertura: edición actual frente a la anterior. */
  function paceChart(s) {
    const cur = s.pace.cur ? s.pace.cur.cumulative : [];
    const fullPrev = s.pace.prev ? s.pace.prev.cumulative : [];
    // Edición en curso: se compara con el mismo tramo de la anterior (el doble de días transcurridos).
    const span = s.latest && cur.length ? Math.max(30, 2 * (cur.length - 1)) : Infinity;
    const prev = fullPrev.slice(0, Math.min(fullPrev.length, span + 1));
    const days = Math.max(cur.length, prev.length, 2) - 1;
    const rawTop = Math.max.apply(null, cur.concat(prev, [10]));
    const mag = Math.pow(10, Math.floor(Math.log10(rawTop)));
    const step = mag * (rawTop / mag > 5 ? 2 : rawTop / mag > 2 ? 1 : 0.5);
    const top = Math.ceil(rawTop / step) * step;
    const W = 720, H = 260, L = 48, R = 96, T = 14, B = 34;
    const x = function (d) { return L + (W - L - R) * d / days; };
    const y = function (v) { return T + (H - T - B) * (1 - v / top); };
    const svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'ath-line', role: 'img',
      'aria-label': 'Inscripciones acumuladas por día desde la apertura' });
    for (let v = 0; v <= top; v += step) {
      svg.appendChild(svgEl('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'ath-gridline' }));
      svg.appendChild(svgEl('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, nf.format(v)));
    }
    const xStep = days > 120 ? 30 : days > 60 ? 15 : days > 14 ? 7 : 1;
    for (let d = 0; d <= days; d += xStep) {
      svg.appendChild(svgEl('text', { x: x(d), y: H - 12, 'text-anchor': 'middle' }, String(d)));
    }
    [[prev, 'ath-s2', s.previous], [cur, 'ath-s1', s.edition]].forEach(function (line) {
      if (!line[0].length) return;
      svg.appendChild(svgEl('polyline', {
        class: line[1], fill: 'none',
        points: line[0].map(function (v, d) { return x(d) + ',' + y(v); }).join(' ')
      }));
      const lastD = line[0].length - 1;
      svg.appendChild(svgEl('circle', { cx: x(lastD), cy: y(line[0][lastD]), r: 4, class: line[1] }));
      svg.appendChild(svgEl('text', { x: x(lastD) + 8, y: y(line[0][lastD]) + 4 }, line[2] + ': ' + line[0][lastD]));
    });
    // Capa de lectura: una franja por día con su tooltip.
    const hover = svgEl('line', { class: 'ath-cross', y1: T, y2: H - B, x1: -10, x2: -10 });
    svg.appendChild(hover);
    const bw = (W - L - R) / Math.max(days, 1);
    for (let d = 0; d <= days; d++) {
      const r = svgEl('rect', { x: x(d) - bw / 2, y: T, width: bw, height: H - T - B, class: 'ath-hit' });
      const text = 'Día ' + d + ': ' + s.edition + ' ' + (d < cur.length ? cur[d] : '—') +
        (s.previous ? ' · ' + s.previous + ' ' + (d < prev.length ? prev[d] : '—') : '');
      r.appendChild(svgEl('title', {}, text));
      r.addEventListener('mouseenter', function () { hover.setAttribute('x1', x(d)); hover.setAttribute('x2', x(d)); });
      svg.appendChild(r);
    }
    svg.addEventListener('mouseleave', function () { hover.setAttribute('x1', -10); hover.setAttribute('x2', -10); });
    const wrap = el('div', 'ath-scroll');
    wrap.appendChild(svg);
    return wrap;
  }

  /** Columnas agrupadas: % de atletas por tramo de edad, edición actual y anterior. */
  function ageChart(s) {
    const bands = s.ageBands;
    const a = s.age.cur, b = s.age.prev;
    const val = function (st, i) { return st && st.n ? 100 * st.bands[i] / st.n : 0; };
    const top = Math.max.apply(null, bands.map(function (x, i) { return Math.max(val(a, i), val(b, i)); }).concat([10]));
    const W = 560, H = 230, L = 10, T = 22, B = 30;
    const gw = (W - 2 * L) / bands.length, bw = Math.min(26, gw / 3);
    const y = function (v) { return T + (H - T - B) * (1 - v / top); };
    const svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'ath-cols', role: 'img',
      'aria-label': 'Atletas por tramo de edad (porcentaje)' });
    svg.appendChild(svgEl('line', { x1: L, x2: W - L, y1: H - B, y2: H - B, class: 'ath-gridline' }));
    bands.forEach(function (band, i) {
      const cx = L + gw * i + gw / 2;
      [[a, 'ath-s1', -1, s.edition], [b, 'ath-s2', 1, s.previous]].forEach(function (k) {
        if (!k[0] || !k[0].n) return;
        const v = val(k[0], i);
        const x0 = k[2] < 0 ? cx - bw - 1 : cx + 1;
        const h = Math.max(0, H - B - y(v));
        const r = svgEl('path', { class: k[1], d: roundTop(x0, H - B, bw, h) });
        r.appendChild(svgEl('title', {}, k[3] + ' · ' + band + ' años: ' + k[0].bands[i] + ' atletas (' + nf.format(v) + ' %)'));
        svg.appendChild(r);
        if (k[2] < 0) svg.appendChild(svgEl('text', { x: x0 + bw / 2, y: y(v) - 5, 'text-anchor': 'middle', class: 'ath-small' }, nf.format(Math.round(v)) + '%'));
      });
      svg.appendChild(svgEl('text', { x: cx, y: H - 10, 'text-anchor': 'middle' }, band));
    });
    const wrap = el('div', 'ath-scroll ath-scroll-narrow');
    wrap.appendChild(svg);
    return wrap;
  }
  function roundTop(x, base, w, h) {
    const r = Math.min(4, h, w / 2);
    return 'M' + x + ',' + base + 'V' + (base - h + r) + 'Q' + x + ',' + (base - h) + ' ' + (x + r) + ',' + (base - h) +
      'H' + (x + w - r) + 'Q' + (x + w) + ',' + (base - h) + ' ' + (x + w) + ',' + (base - h + r) + 'V' + base + 'Z';
  }

  function render(root, s) {
    const out = document.createDocumentFragment();
    const t = s.totals;
    const ed = s.edition, pe = s.previous;
    const hasPrev = !!pe;

    // Cifras clave
    const tiles = el('div', 'ath-tiles');
    tiles.appendChild(tile('Atletas ' + ed, nf.format(t.cur), hasPrev ? nf.format(t.prev) + ' en ' + pe : null));
    tiles.appendChild(tile('Equipos', nf.format(t.teamsCur), hasPrev ? nf.format(t.teamsPrev) + ' en ' + pe : null));
    if (hasPrev) {
      tiles.appendChild(tile('Repiten de ' + pe, nf.format(t.repeat), pct(t.repeat, t.cur) + ' de los inscritos'));
      tiles.appendChild(tile('Primera vez', nf.format(t.newcomers), pct(t.newcomers, t.cur) + ' de los inscritos'));
      tiles.appendChild(tile('Retención', t.retention == null ? '—' : nf.format(t.retention) + ' %', 'de los atletas de ' + pe + ' vuelven'));
    }
    const sc = s.sex.cur, sp = s.sex.prev;
    tiles.appendChild(tile('Mujeres', pct(sc.women, t.cur), hasPrev ? pct(sp.women, t.prev) + ' en ' + pe : null));
    tiles.appendChild(tile('Edad media', s.age.cur.mean == null ? '—' : nf.format(s.age.cur.mean) + ' años',
      hasPrev && s.age.prev.mean != null ? nf.format(s.age.prev.mean) + ' en ' + pe : null));
    if (hasPrev && s.pace.prevAtSameDay != null && s.latest) {
      tiles.appendChild(tile('Ritmo (día ' + s.pace.elapsed + ')', nf.format(s.pace.cur.cumulative[s.pace.elapsed]),
        nf.format(s.pace.prevAtSameDay) + ' en ' + pe + ' al mismo día'));
    }
    tiles.appendChild(tile('Boxes', nf.format(s.boxes.cur), hasPrev ? s.boxes.both + ' repiten · ' + s.boxes.newBoxes + ' nuevos' : null));
    tiles.appendChild(tile('Fuera de España', nf.format(s.countries.cur.foreign), s.countries.cur.distinct + ' países'));
    out.appendChild(tiles);

    const grid = el('div', 'ath-grid');

    // Repetidores y nuevos por categoría
    if (hasPrev) {
      const c1 = card('Repetidores y nuevos por categoría', 'Atletas de ' + ed + '. Entre paréntesis, los inscritos en ' + pe + '.');
      c1.appendChild(legend([['ath-s1', 'Repiten de ' + pe], ['ath-s2', 'Primera vez']]));
      const cats = s.categories.filter(function (c) { return c.cur || c.prev; });
      const maxCat = Math.max.apply(null, cats.map(function (c) { return c.cur; }).concat([1]));
      c1.appendChild(hbars(cats.map(function (c) {
        return {
          label: c.name,
          bars: [[{ v: c.repeat, cls: 'ath-s1', title: c.name + ': ' + c.repeat + ' repiten' },
            { v: c.newcomers, cls: 'ath-s2', title: c.name + ': ' + c.newcomers + ' nuevos' }]],
          value: c.cur + ' (' + c.prev + ')'
        };
      }), maxCat));
      const det = el('details', 'ath-table');
      det.appendChild(el('summary', null, 'Ver tabla'));
      const tb = el('table');
      const head = el('tr');
      ['Categoría', ed, pe, 'Repiten', 'Nuevos', 'Retención'].forEach(function (h) { head.appendChild(el('th', null, h)); });
      tb.appendChild(head);
      cats.forEach(function (c) {
        const tr = el('tr');
        [c.name, c.cur, c.prev, c.repeat, c.newcomers, c.retention == null ? '—' : nf.format(c.retention) + ' %']
          .forEach(function (v) { tr.appendChild(el('td', null, String(v))); });
        tb.appendChild(tr);
      });
      det.appendChild(tb);
      c1.appendChild(det);
      grid.appendChild(c1);
    } else {
      const c1 = card('Atletas por categoría', 'No hay datos de la edición ' + (Number(ed) - 1) + ' para comparar: carga su exportación de Wodbuster.');
      const maxCat = Math.max.apply(null, s.categories.map(function (c) { return c.cur; }).concat([1]));
      c1.appendChild(hbars(s.categories.filter(function (c) { return c.cur; }).map(function (c) {
        return { label: c.name, bars: [[{ v: c.cur, cls: 'ath-s1', title: c.name + ': ' + c.cur }]], value: String(c.cur) };
      }), maxCat));
      grid.appendChild(c1);
    }

    // Ritmo de inscripción
    const c2 = card('Ritmo de inscripción', 'Atletas acumulados (eje vertical) por días desde la apertura (eje horizontal; apertura = primer día con 20 o más inscripciones). Apertura ' +
      ed + ': ' + fmtDay(s.pace.cur && s.pace.cur.opening) + (hasPrev && s.pace.prev ? ' · ' + pe + ': ' + fmtDay(s.pace.prev.opening) : '') + '.');
    if (hasPrev) c2.appendChild(legend([['ath-s1', ed], ['ath-s2', pe]]));
    c2.appendChild(paceChart(s));
    if (hasPrev && s.latest && s.pace.prev) {
      c2.appendChild(el('p', 'ath-note', 'Total final de ' + pe + ': ' + nf.format(s.pace.prev.cumulative[s.pace.prev.cumulative.length - 1]) +
        ' atletas en ' + (s.pace.prev.cumulative.length - 1) + ' días.'));
    }
    grid.appendChild(c2);

    // Edad
    const c3 = card('Edad', 'Edad el día de la inscripción. Media ' + ed + ': ' + (s.age.cur.mean == null ? '—' : nf.format(s.age.cur.mean)) +
      ' años (nuevos ' + (s.age.newcomers.mean == null ? '—' : nf.format(s.age.newcomers.mean)) + ', repetidores ' +
      (s.age.repeaters.mean == null ? '—' : nf.format(s.age.repeaters.mean)) + '). Sin fecha de nacimiento: ' + s.age.cur.missing + '.');
    if (hasPrev) c3.appendChild(legend([['ath-s1', ed], ['ath-s2', pe]]));
    c3.appendChild(ageChart(s));
    if (s.age.byLevel.length) {
      c3.appendChild(el('p', 'ath-note', 'Edad media por nivel: ' + s.age.byLevel.map(function (l) {
        return l.level + ' ' + nf.format(l.mean);
      }).join(' · ') + '.'));
    }
    grid.appendChild(c3);

    // Cambios de nivel
    if (hasPrev && t.repeat) {
      const c4 = card('Qué hacen los que repiten', t.sameCategory + ' repiten categoría · ' + t.pairsTogether +
        ' parejas repiten juntas · ' + t.captainsRepeat + ' son capitanes.');
      const m = s.moves;
      const rows = [['Mismo nivel', m.same], ['Sube de nivel', m.up], ['Baja de nivel', m.down], ['Cambia a o desde Master', m.master]]
        .filter(function (r) { return r[1]; });
      const maxM = Math.max.apply(null, rows.map(function (r) { return r[1]; }).concat([1]));
      c4.appendChild(hbars(rows.map(function (r) {
        return { label: r[0], bars: [[{ v: r[1], cls: 'ath-s1', title: r[0] + ': ' + r[1] }]], value: r[1] + ' · ' + pct(r[1], t.repeat) };
      }), maxM));
      const moves = s.transitions.filter(function (x) { return x.path.split(' → ')[0] !== x.path.split(' → ')[1]; }).slice(0, 5);
      if (moves.length) c4.appendChild(el('p', 'ath-note', 'Cambios más comunes: ' + moves.map(function (x) { return x.path + ' (' + x.n + ')'; }).join(' · ') + '.'));
      grid.appendChild(c4);
    }

    // Mujeres y hombres
    const c5 = card('Mujeres y hombres', 'Cuando falta en el perfil, el sexo se deduce de la categoría o de la pareja (' +
      sc.inferred + ' casos en ' + ed + ').');
    c5.appendChild(legend([['ath-s1', 'Mujeres'], ['ath-s2', 'Hombres'], ['ath-s0', 'Sin dato']]));
    const sexRows = [[ed, sc]].concat(hasPrev ? [[pe, sp]] : []);
    c5.appendChild(hbars(sexRows.map(function (r) {
      const tot = r[1].women + r[1].men + r[1].unknown;
      return {
        label: r[0],
        bars: [[{ v: r[1].women, cls: 'ath-s1', title: r[0] + ': ' + r[1].women + ' mujeres' },
          { v: r[1].men, cls: 'ath-s2', title: r[0] + ': ' + r[1].men + ' hombres' },
          { v: r[1].unknown, cls: 'ath-s0', title: r[0] + ': ' + r[1].unknown + ' sin dato' }]],
        value: pct(r[1].women, tot) + ' mujeres'
      };
    }), Math.max.apply(null, sexRows.map(function (r) { return r[1].women + r[1].men + r[1].unknown; }))));
    grid.appendChild(c5);

    // Países
    const c6 = card('Países', s.countries.cur.distinct + ' países en ' + ed + (hasPrev ? ' (' + s.countries.prev.distinct + ' en ' + pe + ')' : '') + '.');
    const ct = s.countries.cur.top;
    const totalCur = t.cur || 1;
    c6.appendChild(hbars(ct.map(function (x) {
      return { label: x.value, bars: [[{ v: x.n, cls: 'ath-s1', title: x.value + ': ' + x.n }]], value: x.n + ' · ' + pct(x.n, totalCur) };
    }), ct.length ? ct[0].n : 1));
    grid.appendChild(c6);

    // Boxes
    const c7 = card('Boxes con más atletas', s.boxes.cur + ' boxes en ' + ed + (hasPrev ? '; ' + s.boxes.prev + ' en ' + pe + ', ' + s.boxes.both + ' en ambas.' : '.'));
    if (hasPrev) c7.appendChild(legend([['ath-s1', ed], ['ath-s2', pe]]));
    const maxB = Math.max.apply(null, s.boxes.top.map(function (b) { return Math.max(b.cur, b.prev); }).concat([1]));
    c7.appendChild(hbars(s.boxes.top.map(function (b) {
      const bars = [[{ v: b.cur, cls: 'ath-s1', title: b.name + ' · ' + ed + ': ' + b.cur }]];
      if (hasPrev) bars.push([{ v: b.prev, cls: 'ath-s2', title: b.name + ' · ' + pe + ': ' + b.prev }]);
      return { label: b.name, bars: bars, value: hasPrev ? b.cur + ' (' + b.prev + ')' : String(b.cur) };
    }), maxB));
    grid.appendChild(c7);

    out.appendChild(grid);
    const fine = el('p', 'ath-note', 'Repetidor: atleta de ' + ed + ' inscrito también en ' + (pe || Number(ed) - 1) +
      ', por correo (' + t.repeatByEmail + ') o, si cambió de correo, por nombre completo (' + t.repeatByName + '). ' +
      'Cada edición empieza el 30 de mayo del año anterior. Solo atletas; una persona cuenta una vez por edición.');
    out.appendChild(fine);
    root.replaceChildren(out);
  }

  /* ---------- Pestaña ---------- */
  function setup(root, opts) {
    root.innerHTML =
      '<div id="ath-locked" class="note">Las estadísticas usan los datos privados de la organización. ' +
      'Entra primero en <button type="button" class="ath-link" id="ath-go-org">Organización</button> con la clave del equipo.</div>' +
      '<div id="ath-body" hidden>' +
      '  <div class="ath-bar">' +
      '    <label class="ath-ed">Edición <select id="ath-edition"></select></label>' +
      '    <button type="button" class="btn ath-btn" id="ath-refresh">Actualizar</button>' +
      '    <span class="sub" id="ath-updated" role="status"></span>' +
      '  </div>' +
      '  <details class="ath-upload" id="ath-upload-panel"><summary>Cargar exportación de Wodbuster</summary>' +
      '    <p class="ath-note">Archivo «usuarios.xlsx» que descarga Wodbuster (hojas Atletas y Usuarios). Sustituye las inscripciones ' +
      '    de la edición que contiene; no cambia las listas de correo. Al actualizar la lista Atletas con ese mismo archivo ' +
      '    las estadísticas se actualizan solas.</p>' +
      '    <input type="file" id="ath-file" accept=".xlsx">' +
      '    <p class="ath-note" id="ath-upload-msg" role="status"></p>' +
      '  </details>' +
      '  <div id="ath-content"><p class="sub">Cargando…</p></div>' +
      '</div>';
    const $ = function (id) { return root.querySelector('#' + id); };
    let pass = null, version = 0, timer = null, loadedAt = 0, edition = '', inflight = false;

    function visible() { return !!root.offsetParent; }

    async function refresh(force) {
      if (!pass) return;
      if (!force && (inflight || Date.now() - loadedAt < 30000)) return;
      const v = ++version;
      inflight = true;
      $('ath-updated').textContent = 'Actualizando…';
      try {
        const s = await opts.call(pass, 'stats', { edition: edition });
        if (v !== version) return;
        loadedAt = Date.now();
        const sel = $('ath-edition');
        sel.replaceChildren();
        (s.editions || []).slice().reverse().forEach(function (e) {
          const o = document.createElement('option');
          o.value = e.edicion; o.textContent = e.edicion + ' (' + e.n + ')';
          sel.appendChild(o);
        });
        if (s.empty) {
          $('ath-content').innerHTML = '';
          $('ath-content').appendChild(el('p', 'note', 'Todavía no hay inscripciones guardadas. Carga la exportación de Wodbuster ' +
            'de la edición actual y la de la anterior en «Cargar exportación de Wodbuster».'));
          $('ath-upload-panel').open = true;
          $('ath-updated').textContent = '';
          return;
        }
        sel.value = s.edition;
        const info = (s.editions || []).filter(function (e) { return e.edicion === s.edition; })[0];
        $('ath-updated').textContent = info && info.actualizado
          ? 'Datos cargados el ' + new Date(info.actualizado).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' }) : '';
        render($('ath-content'), s);
      } catch (e) {
        if (v !== version) return;
        $('ath-updated').textContent = '';
        $('ath-content').replaceChildren(el('p', 'err', e.message));
      } finally {
        if (v === version) inflight = false;
      }
    }

    async function upload() {
      const file = $('ath-file').files[0];
      if (!file || !pass) return;
      const msg = $('ath-upload-msg');
      msg.textContent = 'Leyendo el archivo…';
      try {
        const regs = await fromWorkbook(await SSGExcel.open(file));
        if (!regs) throw new Error('No parece una exportación de Wodbuster: necesita la hoja Atletas con Email, Fecha y Categoría.');
        if (!regs.length) throw new Error('El archivo no tiene atletas.');
        msg.textContent = 'Guardando ' + regs.length + ' inscripciones…';
        const r = await opts.call(pass, 'registrationsUpdate', { registrations: regs });
        msg.textContent = describeUpdate(r);
        $('ath-file').value = '';
        edition = '';
        refresh(true);
      } catch (e) {
        msg.textContent = e.message;
      }
    }

    $('ath-go-org').addEventListener('click', function () { if (opts.goOrg) opts.goOrg(); });
    $('ath-refresh').addEventListener('click', function () { refresh(true); });
    $('ath-edition').addEventListener('change', function () { edition = $('ath-edition').value; refresh(true); });
    $('ath-file').addEventListener('change', upload);
    document.addEventListener('ssg-athletes-changed', function () { loadedAt = 0; if (visible()) refresh(true); });

    return {
      open: function (password) {
        pass = password; loadedAt = 0; edition = '';
        $('ath-locked').hidden = true; $('ath-body').hidden = false;
        clearInterval(timer);
        timer = setInterval(function () { if (visible()) refresh(true); }, REFRESH_MS);
        if (visible()) refresh(true);
      },
      close: function () {
        pass = null; version++; loadedAt = 0; inflight = false;
        clearInterval(timer); timer = null;
        $('ath-locked').hidden = false; $('ath-body').hidden = true;
        $('ath-content').innerHTML = '';
        $('ath-upload-msg').textContent = '';
      },
      show: function () { refresh(false); }
    };
  }

  function describeUpdate(r) {
    return 'Edición ' + r.edition + ': ' + r.total + ' atletas guardados (' + r.added + ' nuevos, ' + r.removed + ' ya no están)' +
      (r.ignored ? '; ' + r.ignored + ' de otra edición no se han guardado' : '') +
      (r.invalid ? '; ' + r.invalid + ' filas sin correo o fecha válidos' : '') + '.';
  }

  const api = { fromTables: fromTables, fromWorkbook: fromWorkbook, toDateTime: toDateTime, toDate: toDate,
    setup: setup, render: render, describeUpdate: describeUpdate };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.SSGAthleteStats = api;
}());
