(function () {
  'use strict';

  const COMPOSITION = {
    '19619': [2, 0], '19620': [1, 1], '19621': [2, 0],
    '19622': [2, 0], '19623': [0, 2], '19624': [1, 1],
    '19625': [2, 0], '19626': [0, 2], '19627': [1, 1]
  };

  function calculate(rows) {
    if (!Array.isArray(rows) || !rows.length) throw new Error('No hay datos de inscripciones.');
    const seen = new Set();
    const result = {
      categories: [],
      total: { sold: 0, free: 0, capacity: 0 },
      men: { sold: 0, free: 0, capacity: 0 },
      women: { sold: 0, free: 0, capacity: 0 }
    };
    rows.forEach(function (row) {
      const composition = row && Object.hasOwn(COMPOSITION, row.id) && COMPOSITION[row.id];
      if (!composition || seen.has(row.id) || typeof row.name !== 'string' ||
          !Number.isSafeInteger(row.teams) || row.teams < 0 ||
          !Number.isSafeInteger(row.athletes) || row.athletes !== row.teams * 2 ||
          (row.maxTeams != null && (!Number.isSafeInteger(row.maxTeams) || row.maxTeams <= 0))) {
        throw new Error('Categoría, composición o capacidad no reconocida.');
      }
      seen.add(row.id);
      const capacity = row.maxTeams == null ? null : row.maxTeams;
      const free = capacity === null ? null : Math.max(0, capacity - row.teams);
      result.categories.push({ id: row.id, name: row.name, sold: row.teams, free: free, capacity: capacity });
      [['total', 1], ['men', composition[0]], ['women', composition[1]]].forEach(function (entry) {
        const group = result[entry[0]];
        const factor = entry[1];
        if (!factor) return;
        group.sold += row.teams * factor;
        group.free = free === null || group.free === null ? null : group.free + free * factor;
        group.capacity = capacity === null || group.capacity === null ? null : group.capacity + capacity * factor;
      });
    });
    [result.total, result.men, result.women].forEach(function (group) {
      if (Object.values(group).some(function (value) { return value !== null && !Number.isSafeInteger(value); })) {
        throw new Error('Los totales superan el rango numérico permitido.');
      }
    });
    return result;
  }

  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== null) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function chart(title, counts, id, noun) {
    const card = node('article', null, 'ssg-chart');
    card.dataset.chartId = id;
    card.appendChild(node('h4', title));
    const summary = node('p', null, 'ssg-chart-values');
    [['sold', noun], ['free', 'Libres'], ['capacity', 'Total']].forEach(function (item, index) {
      if (index) summary.appendChild(document.createTextNode(' · '));
      const count = counts[item[0]];
      const percent = item[0] !== 'capacity' && count !== null && counts.capacity > 0
        ? ' (' + new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(count / counts.capacity * 100) + ' %)'
        : '';
      const value = node('span', item[1] + ': ' + (count === null ? '—' : count) + percent);
      value.dataset.metric = id + '-' + item[0];
      summary.appendChild(value);
    });
    card.appendChild(summary);
    if (counts.capacity === null) {
      card.appendChild(node('p', 'Capacidad no disponible: no se pueden calcular las plazas libres.', 'ssg-chart-note'));
      return card;
    }
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 100 12');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', title + '. ' + summary.textContent);
    const denominator = counts.sold + counts.free;
    const occupied = denominator ? counts.sold / denominator * 100 : 0;
    [[0, 100, 'ssg-chart-track'], [0, occupied, 'ssg-chart-sold'], [occupied, denominator ? 100 - occupied : 0, 'ssg-chart-free']].forEach(function (rect) {
      const element = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      element.setAttribute('x', String(rect[0]));
      element.setAttribute('width', String(rect[1]));
      element.setAttribute('height', '12');
      element.setAttribute('class', rect[2]);
      svg.appendChild(element);
    });
    card.appendChild(svg);
    if (counts.sold >= counts.capacity && counts.capacity > 0) {
      card.appendChild(node('p', counts.sold > counts.capacity ? 'SOLD OUT · Inscritos por encima del máximo' : 'SOLD OUT', 'ssg-chart-full'));
    }
    return card;
  }

  function render(container, rows) {
    const data = calculate(rows);
    const content = document.createDocumentFragment();
    content.appendChild(node('p', 'Vendido = inscripción registrada en Wodbuster; no confirma el pago. Porcentajes sobre la capacidad máxima de cada gráfico. Los gráficos usan la última captura indicada arriba.', 'ssg-chart-note'));
    const legend = node('p', null, 'ssg-chart-legend');
    legend.appendChild(node('span', 'Inscrito (vendido)', 'ssg-legend-sold'));
    legend.appendChild(node('span', 'Libre', 'ssg-legend-free'));
    content.appendChild(legend);
    content.appendChild(node('h3', 'Mujeres y hombres: inscritos y plazas libres'));
    content.appendChild(node('p', 'Calculado por equipos: femeninos = 2 mujeres, masculinos = 2 hombres, mixtos = 1 mujer y 1 hombre.', 'ssg-chart-note'));
    const people = node('div', null, 'ssg-chart-grid');
    people.appendChild(chart('Mujeres', data.women, 'women', 'Inscritas'));
    people.appendChild(chart('Hombres', data.men, 'men', 'Inscritos'));
    content.appendChild(people);
    content.appendChild(node('h3', 'Equipos: vendido vs. libre por categoría'));
    content.appendChild(chart('Total de equipos', data.total, 'total', 'Inscritos'));
    const categories = node('div', null, 'ssg-chart-grid');
    data.categories.forEach(function (category) {
      categories.appendChild(chart(category.name, category, category.id, 'Inscritos'));
    });
    content.appendChild(categories);
    container.replaceChildren(content);
  }

  function setupView(container, renderView) {
    let data;
    let signature;
    let dirty = false;
    function refresh() {
      if (!dirty || container.closest('[hidden]')) return;
      renderView(data);
      dirty = false;
    }
    return {
      update: function (value) {
        const next = JSON.stringify(value);
        if (next !== signature) {
          data = value;
          signature = next;
          dirty = true;
        }
        refresh();
      },
      refresh: refresh,
      clear: function () {
        data = signature = undefined;
        dirty = false;
        container.replaceChildren();
      }
    };
  }

  function setupTabs(root, onSelect) {
    const buttons = Array.from(root.querySelectorAll('[data-report-tab]'));
    const panels = Array.from(root.querySelectorAll('[data-report-panel]'));
    function select(value) {
      buttons.forEach(function (button) {
        const selected = button.dataset.reportTab === value;
        button.setAttribute('aria-selected', String(selected));
        button.tabIndex = selected ? 0 : -1;
      });
      panels.forEach(function (panel) { panel.hidden = panel.dataset.reportPanel !== value; });
      if (onSelect) onSelect(value);
    }
    buttons.forEach(function (button, index) {
      button.addEventListener('click', function () { select(button.dataset.reportTab); });
      button.addEventListener('keydown', function (event) {
        let next;
        if (event.key === 'ArrowRight') next = (index + 1) % buttons.length;
        else if (event.key === 'ArrowLeft') next = (index + buttons.length - 1) % buttons.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = buttons.length - 1;
        else return;
        event.preventDefault();
        select(buttons[next].dataset.reportTab);
        buttons[next].focus();
      });
    });
    select('list');
    return select;
  }

  const api = { calculate: calculate, render: render, setupView: setupView, setupTabs: setupTabs };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.SSGCharts = api;
}());
