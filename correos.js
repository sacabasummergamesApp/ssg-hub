/* Sección "Envío de correos" de Organización.
   Lee el Excel en el navegador y crea campañas en el servicio de Apps Script,
   que envía desde info@sacabasummergames.com de forma paulatina.
   Las órdenes se firman con una clave derivada de la clave de Organización. */
(function () {
  'use strict';

  /* URL del despliegue de Apps Script (…/exec). Puede sobrescribirse desde
     "Configuración del servicio" en este dispositivo. */
  const DEFAULT_URL = 'https://script.google.com/macros/s/AKfycbwx6miA-dyYTg6KywHPHEIWRxQFBFbGHbNod6bWrrAjgaEACJosTsc6Z_PDnu9Z7lpSMw/exec';
  const URL_STORE = 'ssg_mail_url';
  const ALIAS = 'info@sacabasummergames.com';
  const FROM_NAME = 'Sacaba Summer Games';
  const OPT_OUT_TEXT = 'Si no quieres recibir más correos de Sacaba Summer Games, responde a este mensaje con la palabra BAJA.';
  const EMAIL_RE = /^[^\s@<>(),;:"[\]\\]+@[^\s@<>(),;:"[\]\\]+\.[^\s@<>(),;:"[\]\\]{2,}$/;
  const ENGINES = {
    gmailapp: { label: 'Estándar · hasta 100 correos al día', cap: 95, max: 100 },
    gmailapi: { label: 'API de Gmail · hasta unos 400 al día', cap: 400, max: 450 }
  };
  const LIST_NAMES = { atletas: 'Atletas', colaboradores: 'Colaboradores', staff: 'Staff' };
  const MAX_FIELDS = 30;
  const STATES = { enviando: 'Enviando', pausada: 'Pausada', completada: 'Completada', cancelada: 'Cancelada' };
  const encoder = new TextEncoder();

  /* ---------- Cliente del servicio ---------- */
  function hex(bytes) {
    return Array.from(new Uint8Array(bytes), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }
  async function sha256(text) { return hex(await crypto.subtle.digest('SHA-256', encoder.encode(text))); }
  function deriveSecret(password) { return sha256('SSG-HUB-MAIL-V1\n' + password.trim()); }

  async function sign(secret, action, payload) {
    const message = {
      action: action, id: hex(crypto.getRandomValues(new Uint8Array(16))),
      issuedAt: Date.now(), payload: JSON.stringify(payload || {})
    };
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const canonical = [message.action, message.id, message.issuedAt, await sha256(message.payload)].join('\n');
    message.signature = hex(await crypto.subtle.sign('HMAC', key, encoder.encode(canonical)));
    return message;
  }

  function serviceUrl() {
    try { return localStorage.getItem(URL_STORE) || DEFAULT_URL; } catch (e) { return DEFAULT_URL; }
  }

  async function call(password, action, payload) {
    const url = serviceUrl();
    if (!url) throw new Error('El servicio de correo todavía no está configurado.');
    const message = await sign(await deriveSecret(password), action, payload);
    let response;
    try {
      response = await fetch(url, {
        method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify(message), signal: AbortSignal.timeout(60000)
      });
    } catch (e) {
      throw new Error('No se pudo contactar con el servicio de correo. Comprueba la conexión y la URL.');
    }
    let data;
    try { data = await response.json(); } catch (e) { throw new Error('Respuesta no válida del servicio de correo. Revisa la URL y el despliegue.'); }
    if (!data.ok) throw new Error(data.error || 'Error desconocido del servicio.');
    return data.result;
  }

  /* ---------- Plantillas ---------- */
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  /* Imágenes en el texto: una línea [imagen: https://…] se convierte en la foto. */
  const IMG_RE = /\[imagen:\s*(https:\/\/[^\s\]]+)\s*\]/gi;
  function imgTag(url) {
    return '<img src="' + escapeHtml(url) + '" alt="" style="display:block;max-width:100%;height:auto;border:0;margin:8px 0">';
  }
  function textToHtml(text) {
    const urls = [];
    const marked = String(text).replace(IMG_RE, function (all, url) { urls.push(url); return '\u0000' + (urls.length - 1) + '\u0000'; });
    const linked = escapeHtml(marked).replace(/https?:\/\/[^\s<\u0000]+[^\s<\u0000.,;:!?)]/g, function (u) {
      return '<a href="' + u + '">' + u + '</a>';
    }).replace(/\u0000(\d+)\u0000/g, function (all, i) { return imgTag(urls[Number(i)]); });
    return '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#14213d">' +
      linked.split(/\n{2,}/).map(function (p) { return '<p>' + p.replace(/\n/g, '<br>') + '</p>'; }).join('') + '</div>';
  }
  function stripImages(text) {
    return String(text).replace(IMG_RE, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  function composePart(body, isHtml) {
    return { text: isHtml ? htmlToText(body) : stripImages(body), html: isHtml ? body : textToHtml(body) };
  }
  function htmlToText(html) {
    const doc = new DOMParser().parseFromString(
      html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|h[1-6]|li|tr)>/gi, '\n\n'), 'text/html');
    return (doc.body.textContent || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  function placeholders(text) {
    const out = [];
    String(text).replace(/\{\{\s*([^{}]+?)\s*\}\}/g, function (all, key) { if (out.indexOf(key) < 0) out.push(key); return all; });
    return out;
  }
  function fill(template, vars, escape) {
    return String(template).replace(/\{\{\s*([^{}]+?)\s*\}\}/g, function (all, key) {
      const v = Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : '';
      return escape ? escapeHtml(v) : v;
    });
  }
  function normalize(email) { return String(email || '').trim().replace(/^mailto:/i, '').toLowerCase(); }

  /* ---------- Interfaz ---------- */
  const TEMPLATE =
    '<h2 id="mail-heading">Envío de correos</h2>' +
    '<p class="note">Envía correos desde <strong>' + ALIAS + '</strong> a las listas de Atletas, Colaboradores o Staff, ' +
    'uno a uno y de forma paulatina para que no se consideren spam. Las listas se guardan en la hoja privada del servicio, ' +
    'no en esta página.</p>' +
    '<div id="mail-status" class="mail-box" aria-live="polite"><p class="sub">Cargando estado…</p></div>' +
    '<details class="mail-details" id="mail-lists-panel"><summary>Listas de contactos</summary>' +
    '<div id="mail-lists" class="mail-lists"></div>' +
    '<h3>Actualizar lista</h3>' +
    '<p class="sub">Carga un Excel o CSV: los correos nuevos se añaden y los que ya estaban no se duplican ' +
    '(se actualizan sus datos). Puedes repetirlo tantas veces como quieras.</p>' +
    '<label class="mail-label">Lista<select id="mail-target"></select></label>' +
    '<label class="mail-label">Archivo Excel (.xlsx) o CSV<input type="file" id="mail-file" accept=".xlsx,.csv,.txt"></label>' +
    '<div id="mail-sheet-row" hidden><label class="mail-label">Hoja<select id="mail-sheet"></select></label></div>' +
    '<div id="mail-column-row" hidden><label class="mail-label">Columna con los correos<select id="mail-column"></select></label></div>' +
    '<p id="mail-list-summary" class="note" hidden></p>' +
    '<details id="mail-invalid" class="mail-sub" hidden><summary>Ver direcciones descartadas</summary><ul id="mail-invalid-list"></ul></details>' +
    '<button type="button" class="btn mail-wide" id="mail-upload" disabled>Actualizar lista</button>' +
    '<p id="mail-list-msg" class="note" role="status" hidden></p>' +
    '<h3>Añadir un correo</h3>' +
    '<p class="sub">Para dar de alta a una persona suelta sin cargar un archivo. Si ya está en la lista no se duplica: ' +
    'solo se completan los datos que escribas.</p>' +
    '<label class="mail-label">A la lista<select id="mail-add-list"></select></label>' +
    '<label class="mail-label">Correo<input type="email" id="mail-add-email" placeholder="correo@ejemplo.com" autocomplete="off"></label>' +
    '<label class="mail-label">Nombre (opcional)<input type="text" id="mail-add-name" autocomplete="off" maxlength="200"></label>' +
    '<label class="mail-label">Apellido (opcional)<input type="text" id="mail-add-surname" autocomplete="off" maxlength="200"></label>' +
    '<button type="button" class="btn mail-wide" id="mail-add">Añadir a la lista</button>' +
    '<h3>Quitar un correo</h3>' +
    '<label class="mail-label">De la lista<select id="mail-remove-list"></select></label>' +
    '<div class="lock"><input type="email" id="mail-remove-email" placeholder="correo@ejemplo.com" aria-label="Correo a quitar">' +
    '<button type="button" class="btn" id="mail-remove">Quitar</button></div>' +
    '</details>' +
    '<details class="mail-details" id="mail-new"><summary>Nueva campaña</summary>' +
    '<h3>1. Destinatarios</h3>' +
    '<div id="mail-picks" class="mail-picks"></div>' +
    '<p class="sub">Si un correo está en varias listas, se envía una sola vez.</p>' +
    '<h3>2. Mensaje</h3>' +
    '<label class="mail-label">Nombre del remitente<input type="text" id="mail-from" maxlength="80"></label>' +
    '<label class="mail-label">Asunto<input type="text" id="mail-subject" maxlength="250"></label>' +
    '<label class="mail-label">Texto del correo<textarea id="mail-body" rows="10" placeholder="Hola {{Nombre}},&#10;&#10;…"></textarea></label>' +
    '<div class="mail-actions"><button type="button" class="btn" id="mail-img-upload">Subir imagen</button>' +
    '<button type="button" class="btn" id="mail-img-link">Imagen desde enlace</button></div>' +
    '<p class="sub" id="mail-fields"></p>' +
    '<label class="remember"><input type="checkbox" id="mail-is-html"> El texto es HTML</label>' +
    '<label class="remember"><input type="checkbox" id="mail-use-footer" checked> <span id="mail-use-footer-label">Añadir el pie de correo</span></label>' +
    '<label class="remember"><input type="checkbox" id="mail-optout" checked> Añadir al final cómo darse de baja</label>' +
    '<p id="mail-unknown" class="err" hidden></p>' +
    '<h3>3. Ritmo de envío</h3>' +
    '<label class="mail-label">Método<select id="mail-engine"></select></label>' +
    '<div class="mail-row">' +
    '<label class="mail-label">Máximo al día<input type="number" id="mail-cap" min="1"></label>' +
    '<label class="mail-label">Desde (hora)<input type="number" id="mail-start" min="0" max="23" value="9"></label>' +
    '<label class="mail-label">Hasta (hora)<input type="number" id="mail-end" min="1" max="24" value="21"></label>' +
    '</div>' +
    '<div class="mail-row">' +
    '<label class="mail-label">Pausa mínima (s)<input type="number" id="mail-min-delay" min="5" max="120" value="20"></label>' +
    '<label class="mail-label">Pausa máxima (s)<input type="number" id="mail-max-delay" min="5" max="180" value="50"></label>' +
    '</div>' +
    '<p id="mail-estimate" class="note"></p>' +
    '<h3>4. Revisar y enviar</h3>' +
    '<div id="mail-preview" class="mail-box"><p class="sub">Carga la lista y escribe el mensaje para ver la vista previa.</p></div>' +
    '<div class="lock"><input type="email" id="mail-test-to" placeholder="Correo para la prueba" aria-label="Correo para la prueba">' +
    '<button type="button" class="btn" id="mail-test">Enviar prueba</button></div>' +
    '<label class="remember"><input type="checkbox" id="mail-confirm"> He revisado la lista, el mensaje y la prueba</label>' +
    '<button type="button" class="btn mail-wide" id="mail-launch" disabled>Iniciar envío</button>' +
    '<p id="mail-msg" class="note" role="status" hidden></p>' +
    '</details>' +
    '<details class="mail-details" id="mail-footer-panel"><summary>Pie de correo</summary>' +
    '<p class="sub">Firma común que se añade al final de los correos (logo, web, redes…). La comparte todo el equipo. ' +
    'Para poner una foto o el logo, usa los botones: queda una línea <code>[imagen: …]</code> que se verá como la imagen.</p>' +
    '<label class="mail-label">Texto del pie<textarea id="mail-footer" rows="6" placeholder="Organización Sacaba Summer Games&#10;https://app.sacabasummergames.com/"></textarea></label>' +
    '<div class="mail-actions"><button type="button" class="btn" id="mail-footer-img-upload">Subir imagen</button>' +
    '<button type="button" class="btn" id="mail-footer-img-link">Imagen desde enlace</button></div>' +
    '<label class="remember"><input type="checkbox" id="mail-footer-html"> El pie es HTML</label>' +
    '<div id="mail-footer-preview"></div>' +
    '<button type="button" class="btn mail-wide" id="mail-footer-save" disabled>Guardar pie de correo</button>' +
    '<p id="mail-footer-msg" class="note" role="status" hidden></p>' +
    '</details>' +
    '<input type="file" id="mail-img-file" accept="image/jpeg,image/png,image/gif,image/webp" hidden>' +
    '<details class="mail-details"><summary>Configuración del servicio</summary>' +
    '<p class="sub">URL del despliegue de Apps Script (termina en /exec). Se guarda solo en este dispositivo.</p>' +
    '<div class="lock"><input type="url" id="mail-url" placeholder="https://script.google.com/macros/s/…/exec" aria-label="URL del servicio">' +
    '<button type="button" class="btn" id="mail-url-save">Guardar</button></div>' +
    '<p class="sub">Clave para la propiedad <code>MAIL_SECRET</code> del servicio (se calcula a partir de la clave de Organización):</p>' +
    '<button type="button" class="btn mail-wide" id="mail-secret-show">Mostrar clave del servicio</button>' +
    '<textarea id="mail-secret" rows="2" readonly hidden></textarea>' +
    '<p id="mail-cfg-msg" class="sub" role="status"></p>' +
    '</details>';

  function setup(root) {
    root.innerHTML = TEMPLATE;
    const $ = function (id) { return root.querySelector('#' + id); };
    let pass = null;
    let version = 0;
    let timer = null;
    let workbook = null;
    let table = null;
    let upload = null;   // { contacts: [{email, fields}], invalid: [], duplicates: n }
    let lists = null;    // resumen del servicio: { atletas: {name, count, fields, sample}, … }
    let busy = false;
    let lastNote = '';
    let footer = { text: '', isHtml: false };   // pie guardado en el servicio
    let imageTarget = null;                     // { area, htmlBox, msg } donde se inserta la imagen

    Object.keys(ENGINES).forEach(function (k) {
      const o = document.createElement('option');
      o.value = k; o.textContent = ENGINES[k].label;
      $('mail-engine').appendChild(o);
    });
    function fillListSelect(sel, withAll) {
      sel.replaceChildren();
      if (withAll) { const o = document.createElement('option'); o.value = '*'; o.textContent = 'Todas las listas'; sel.appendChild(o); }
      Object.keys(LIST_NAMES).forEach(function (k) {
        const o = document.createElement('option'); o.value = k; o.textContent = LIST_NAMES[k]; sel.appendChild(o);
      });
    }
    fillListSelect($('mail-target'), false);
    fillListSelect($('mail-remove-list'), true);
    fillListSelect($('mail-add-list'), false);
    Object.keys(LIST_NAMES).forEach(function (k) {
      const label = document.createElement('label');
      label.className = 'remember';
      const box = document.createElement('input');
      box.type = 'checkbox'; box.value = k; box.id = 'mail-pick-' + k;
      box.addEventListener('change', update);
      const span = document.createElement('span');
      span.id = 'mail-pick-label-' + k;
      span.textContent = LIST_NAMES[k];
      label.append(box, span);
      $('mail-picks').appendChild(label);
    });

    function note(id, text, isError) {
      const m = $(id);
      m.textContent = text || ''; m.hidden = !text;
      m.className = isError ? 'err' : 'note';
    }
    function message(text, isError) { note('mail-msg', text, isError); }

    function resetUpload() {
      workbook = null; table = null; upload = null;
      $('mail-file').value = '';
      $('mail-sheet-row').hidden = true; $('mail-column-row').hidden = true;
      $('mail-list-summary').hidden = true; $('mail-invalid').hidden = true;
      updateUpload();
    }

    function resetForm() {
      resetUpload();
      note('mail-list-msg', '');
      $('mail-remove-email').value = '';
      ['mail-add-email', 'mail-add-name', 'mail-add-surname'].forEach(function (id) { $(id).value = ''; });
      Object.keys(LIST_NAMES).forEach(function (k) { $('mail-pick-' + k).checked = false; });
      $('mail-from').value = FROM_NAME; $('mail-subject').value = ''; $('mail-body').value = '';
      $('mail-is-html').checked = false; $('mail-optout').checked = true; $('mail-use-footer').checked = true;
      footer = { text: '', isHtml: false };
      $('mail-footer').value = ''; $('mail-footer-html').checked = false; note('mail-footer-msg', '');
      setFooter(footer);
      $('mail-engine').value = 'gmailapp'; $('mail-cap').value = ENGINES.gmailapp.cap;
      $('mail-confirm').checked = false; message('');
      $('mail-secret').hidden = true; $('mail-secret').value = '';
      $('mail-url').value = serviceUrl();
      update();
    }

    /* ----- Listas guardadas ----- */
    function renderLists() {
      const box = $('mail-lists');
      box.replaceChildren();
      Object.keys(LIST_NAMES).forEach(function (k) {
        const info = lists && lists[k];
        const row = document.createElement('div');
        row.className = 'mail-list-row';
        const name = document.createElement('strong');
        name.textContent = LIST_NAMES[k];
        const count = document.createElement('span');
        count.textContent = info ? info.count + (info.count === 1 ? ' correo' : ' correos') : '—';
        row.append(name, count);
        box.appendChild(row);
        $('mail-pick-label-' + k).textContent = LIST_NAMES[k] + (info ? ' (' + info.count + ')' : '');
        $('mail-pick-' + k).disabled = !info || !info.count;
        if ($('mail-pick-' + k).disabled) $('mail-pick-' + k).checked = false;
      });
      if (lists) {
        const fields = document.createElement('p');
        fields.className = 'sub';
        fields.textContent = 'Los correos se guardan sin duplicados dentro de cada lista.';
        box.appendChild(fields);
      }
    }

    function setLists(summary) { lists = summary || null; renderLists(); update(); }

    /* ----- Carga de Excel para actualizar una lista ----- */
    async function loadFile() {
      const file = $('mail-file').files[0];
      workbook = null; table = null; upload = null;
      $('mail-sheet-row').hidden = true; $('mail-column-row').hidden = true; $('mail-invalid').hidden = true;
      note('mail-list-msg', '');
      if (!file) { updateUpload(); return; }
      try {
        workbook = await SSGExcel.open(file);
        const sel = $('mail-sheet');
        sel.replaceChildren();
        workbook.sheetNames.forEach(function (n, i) {
          const o = document.createElement('option'); o.value = i; o.textContent = n; sel.appendChild(o);
        });
        $('mail-sheet-row').hidden = workbook.sheetNames.length < 2;
        // Abre la hoja que más correos válidos contiene.
        let bestSheet = 0, bestCount = -1;
        for (let i = 0; i < workbook.sheetNames.length; i++) {
          const rows = await workbook.readSheet(i);
          const count = rows.reduce(function (n, r) {
            return n + r.filter(function (v) { return EMAIL_RE.test(normalize(v)); }).length;
          }, 0);
          if (count > bestCount) { bestSheet = i; bestCount = count; }
        }
        sel.value = String(bestSheet);
        await loadSheet();
      } catch (e) {
        workbook = null;
        $('mail-list-summary').textContent = e.message || 'No se pudo leer el archivo.';
        $('mail-list-summary').hidden = false;
        updateUpload();
      }
    }

    async function loadSheet() {
      table = SSGExcel.table(await workbook.readSheet(Number($('mail-sheet').value) || 0));
      const sel = $('mail-column');
      sel.replaceChildren();
      table.headers.forEach(function (h) {
        const o = document.createElement('option'); o.value = h; o.textContent = h; sel.appendChild(o);
      });
      // Preselecciona la columna con más direcciones válidas (prioriza títulos tipo "email" o "correo").
      let best = table.headers[0], bestScore = -1;
      table.headers.forEach(function (h) {
        const score = table.records.filter(function (r) { return EMAIL_RE.test(normalize(r[h])); }).length +
          (/e-?mail|correo/i.test(h) ? 0.5 : 0);
        if (score > bestScore) { best = h; bestScore = score; }
      });
      sel.value = best;
      $('mail-column-row').hidden = !table.headers.length;
      buildUpload();
    }

    function buildUpload() {
      upload = null;
      if (!table || !table.headers.length) { updateUpload(); return; }
      const col = $('mail-column').value;
      const seen = {};
      const contacts = [], invalid = [];
      let duplicates = 0;
      table.records.forEach(function (r, i) {
        const raw = r[col];
        const email = normalize(raw);
        if (!email) return;
        if (!EMAIL_RE.test(email)) { invalid.push({ row: i + 2, value: raw }); return; }
        if (seen[email]) { duplicates++; return; }
        seen[email] = true;
        const fields = {};
        table.headers.slice(0, MAX_FIELDS).forEach(function (h) { if (h !== col) fields[h] = r[h]; });
        contacts.push({ email: email, fields: fields });
      });
      upload = { contacts: contacts, invalid: invalid, duplicates: duplicates };
      $('mail-list-summary').textContent = contacts.length + ' direcciones válidas · ' + invalid.length + ' no válidas · ' +
        duplicates + ' repetidas dentro del archivo (se guardan una sola vez).';
      $('mail-list-summary').hidden = false;
      const ul = $('mail-invalid-list');
      ul.replaceChildren();
      invalid.slice(0, 200).forEach(function (x) {
        const li = document.createElement('li'); li.textContent = 'Fila ' + x.row + ': ' + x.value; ul.appendChild(li);
      });
      $('mail-invalid').hidden = !invalid.length;
      updateUpload();
    }

    function updateUpload() {
      const n = upload ? upload.contacts.length : 0;
      const target = LIST_NAMES[$('mail-target').value];
      $('mail-upload').textContent = n ? 'Actualizar lista ' + target + ' con ' + n + ' correos' : 'Actualizar lista';
      $('mail-upload').disabled = busy || !n || !pass;
    }

    async function sendUpload() {
      if (!upload || !upload.contacts.length) return;
      const list = $('mail-target').value;
      const sourceBook = workbook;
      busy = true; updateUpload(); update();
      note('mail-list-msg', 'Actualizando la lista ' + LIST_NAMES[list] + '…');
      const v = version;
      try {
        const r = await call(pass, 'listUpdate', { list: list, contacts: upload.contacts });
        if (v !== version) return;
        busy = false;
        resetUpload();
        setLists(r.lists);
        note('mail-list-msg', 'Lista ' + LIST_NAMES[list] + ' actualizada: ' + r.added + ' nuevos, ' + r.updated +
          ' ya existían con datos actualizados, ' + r.unchanged + ' ya existían sin cambios' +
          (r.invalid ? ', ' + r.invalid + ' no válidos' : '') + (r.duplicates ? ', ' + r.duplicates + ' repetidos en el archivo' : '') +
          '. Total en la lista: ' + r.lists[list].count + '.');
        if (list === 'atletas') await syncRegistrations(sourceBook, v);
      } catch (e) {
        if (v === version) note('mail-list-msg', e.message, true);
      } finally {
        if (v === version) { busy = false; updateUpload(); update(); }
      }
    }

    /* Si el archivo de Atletas es la exportación de Wodbuster, guarda también
       las inscripciones para la pestaña Estadísticas. */
    async function syncRegistrations(book, v) {
      const stats = globalThis.SSGAthleteStats;
      if (!stats || !book) return;
      const before = $('mail-list-msg').textContent;
      try {
        const regs = await stats.fromWorkbook(book);
        if (!regs || !regs.length || v !== version) return;
        const r = await call(pass, 'registrationsUpdate', { registrations: regs });
        if (v !== version) return;
        note('mail-list-msg', before + ' Estadísticas: ' + stats.describeUpdate(r));
        document.dispatchEvent(new CustomEvent('ssg-athletes-changed'));
      } catch (e) {
        if (v === version) note('mail-list-msg', before + ' No se pudieron actualizar las estadísticas: ' + e.message, true);
      }
    }

    async function addContact() {
      const email = normalize($('mail-add-email').value);
      const list = $('mail-add-list').value;
      if (!EMAIL_RE.test(email)) { note('mail-list-msg', 'Escribe una dirección válida.', true); $('mail-add-email').focus(); return; }
      const fields = {};
      const name = $('mail-add-name').value.trim();
      const surname = $('mail-add-surname').value.trim();
      if (name) fields.Nombre = name;
      if (surname) fields.Apellido1 = surname;
      const v = version;
      $('mail-add').disabled = true;
      note('mail-list-msg', 'Añadiendo ' + email + ' a ' + LIST_NAMES[list] + '…');
      try {
        const r = await call(pass, 'listUpdate', { list: list, contacts: [{ email: email, fields: fields }] });
        if (v !== version) return;
        ['mail-add-email', 'mail-add-name', 'mail-add-surname'].forEach(function (id) { $(id).value = ''; });
        setLists(r.lists);
        note('mail-list-msg', r.added ? email + ' añadido a ' + LIST_NAMES[list] + '. Total en la lista: ' + r.lists[list].count + '.'
          : r.updated ? email + ' ya estaba en ' + LIST_NAMES[list] + '; se han actualizado sus datos.'
          : email + ' ya estaba en ' + LIST_NAMES[list] + '; no se ha duplicado.');
        $('mail-add-email').focus();
      } catch (e) {
        if (v === version) note('mail-list-msg', e.message, true);
      } finally {
        if (v === version) $('mail-add').disabled = false;
      }
    }

    async function removeContact() {
      const email = normalize($('mail-remove-email').value);
      const list = $('mail-remove-list').value;
      if (!EMAIL_RE.test(email)) { note('mail-list-msg', 'Escribe una dirección válida.', true); return; }
      if (!confirm('¿Quitar ' + email + ' de ' + (list === '*' ? 'todas las listas' : 'la lista ' + LIST_NAMES[list]) + '?')) return;
      const v = version;
      try {
        const r = await call(pass, 'listRemove', { list: list, email: email });
        if (v !== version) return;
        $('mail-remove-email').value = '';
        setLists(r.lists);
        note('mail-list-msg', email + ' quitado (' + r.removed + (r.removed === 1 ? ' lista).' : ' listas).'));
      } catch (e) {
        if (v === version) note('mail-list-msg', e.message, true);
      }
    }

    /* ----- Mensaje ----- */
    function selectedLists() {
      return Object.keys(LIST_NAMES).filter(function (k) { return $('mail-pick-' + k).checked; });
    }
    function availableFields() {
      const out = [];
      selectedLists().forEach(function (k) {
        ((lists && lists[k] && lists[k].fields) || []).forEach(function (f) { if (out.indexOf(f) < 0) out.push(f); });
      });
      return out;
    }
    function sampleVars() {
      const k = selectedLists().filter(function (l) { return lists && lists[l] && lists[l].sample; })[0];
      return k ? lists[k].sample : {};
    }
    function maxRecipients() {
      return selectedLists().reduce(function (n, k) { return n + ((lists && lists[k] && lists[k].count) || 0); }, 0);
    }

    function template() {
      const main = composePart($('mail-body').value, $('mail-is-html').checked);
      let text = main.text;
      let html = main.html;
      if (useFooter()) {
        const f = composePart(footer.text, footer.isHtml);
        if (f.text) text += '\n\n--\n' + f.text;
        html += '<div style="margin-top:24px;padding-top:12px;border-top:1px solid #dde3ee">' + f.html + '</div>';
      }
      if ($('mail-optout').checked) {
        text += '\n\n—\n' + OPT_OUT_TEXT;
        html += '<p style="font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#5b6b86;margin-top:24px">' + escapeHtml(OPT_OUT_TEXT) + '</p>';
      }
      return { subject: $('mail-subject').value.trim(), text: text, html: html };
    }

    function useFooter() { return $('mail-use-footer').checked && !!footer.text.trim(); }
    function usedFields() {
      return placeholders($('mail-subject').value + '\n' + $('mail-body').value + (useFooter() ? '\n' + footer.text : ''));
    }

    /* ----- Pie de correo ----- */
    function setFooter(f) {
      footer = { text: String((f && f.text) || ''), isHtml: !!(f && f.isHtml) };
      const has = !!footer.text.trim();
      $('mail-use-footer').disabled = !has;
      $('mail-use-footer-label').textContent = has ? 'Añadir el pie de correo' : 'Añadir el pie de correo (todavía no hay pie: créalo en «Pie de correo»)';
      if (!footerDirty()) { $('mail-footer').value = footer.text; $('mail-footer-html').checked = footer.isHtml; }
      updateFooter();
      update();
    }
    function footerDirty() {
      return $('mail-footer').value !== footer.text || $('mail-footer-html').checked !== footer.isHtml;
    }
    function updateFooter() {
      const box = $('mail-footer-preview');
      box.replaceChildren();
      const value = $('mail-footer').value;
      if (value.trim()) {
        const frame = document.createElement('iframe');
        frame.className = 'mail-frame mail-frame-small';
        frame.setAttribute('sandbox', '');
        frame.title = 'Vista previa del pie';
        frame.srcdoc = '<!doctype html><meta charset="utf-8"><body style="margin:12px;background:#fff">' +
          fill(composePart(value, $('mail-footer-html').checked).html, sampleVars(), true) + '</body>';
        box.appendChild(frame);
      }
      $('mail-footer-save').disabled = !pass || busy || !footerDirty();
      $('mail-footer-img-upload').disabled = $('mail-footer-img-link').disabled = busy || !pass;
    }
    async function saveFooter() {
      const v = version;
      $('mail-footer-save').disabled = true;
      note('mail-footer-msg', 'Guardando…');
      try {
        const r = await call(pass, 'footerSave', { text: $('mail-footer').value, isHtml: $('mail-footer-html').checked });
        if (v !== version) return;
        setFooter(r.footer);
        note('mail-footer-msg', r.footer.text.trim() ? 'Pie de correo guardado. Se usará en las próximas campañas.' : 'Pie de correo borrado.');
      } catch (e) {
        if (v === version) { note('mail-footer-msg', e.message, true); updateFooter(); }
      }
    }

    /* ----- Imágenes ----- */
    function insertAtCursor(area, snippet) {
      const start = area.selectionStart == null ? area.value.length : area.selectionStart;
      const end = area.selectionEnd == null ? start : area.selectionEnd;
      const before = area.value.slice(0, start);
      const after = area.value.slice(end);
      const pre = before && !/\n$/.test(before) ? '\n' : '';
      const post = after && !/^\n/.test(after) ? '\n' : '';
      area.value = before + pre + snippet + post + after;
      const pos = (before + pre + snippet).length;
      area.focus();
      area.setSelectionRange(pos, pos);
      area.dispatchEvent(new Event('input', { bubbles: true }));
    }
    function insertImage(target, url) {
      insertAtCursor(target.area, target.htmlBox.checked ? imgTag(url) : '[imagen: ' + url + ']');
    }
    function imageFromLink(target) {
      const url = (prompt('Pega el enlace de la imagen (debe empezar por https://):') || '').trim();
      if (!url) return;
      if (!/^https:\/\/[^\s\]"'<>]+$/.test(url)) { note(target.msg, 'El enlace debe empezar por https:// y no llevar espacios.', true); return; }
      insertImage(target, url);
      note(target.msg, 'Imagen insertada. Revisa la vista previa.');
    }
    function pickImage(target) { imageTarget = target; $('mail-img-file').value = ''; $('mail-img-file').click(); }

    /* Reduce la foto a 1200 px de ancho como máximo para que el correo pese poco. */
    async function prepareImage(file) {
      if (!/^image\/(jpeg|png|gif|webp)$/.test(file.type)) throw new Error('Formato no admitido. Usa una foto JPG, PNG, GIF o WebP.');
      if (file.type === 'image/gif') {
        if (file.size > 3 * 1024 * 1024) throw new Error('El GIF pesa demasiado (máximo 3 MB).');
        return { blob: file, mime: file.type };
      }
      let bitmap;
      try { bitmap = await createImageBitmap(file); } catch (e) { throw new Error('No se pudo leer la imagen.'); }
      const scale = Math.min(1, 1200 / bitmap.width);
      if (scale === 1 && file.size <= 400 * 1024) { bitmap.close && bitmap.close(); return { blob: file, mime: file.type }; }
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      const ctx = canvas.getContext('2d');
      const keepPng = file.type === 'image/png' && file.size <= 1024 * 1024;
      if (!keepPng) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close && bitmap.close();
      const mime = keepPng ? 'image/png' : 'image/jpeg';
      const blob = await new Promise(function (resolve) { canvas.toBlob(resolve, mime, 0.85); });
      if (!blob) throw new Error('No se pudo preparar la imagen.');
      if (blob.size > 3 * 1024 * 1024) throw new Error('La imagen pesa demasiado incluso reducida (máximo 3 MB).');
      return { blob: blob, mime: mime };
    }
    function toBase64(blob) {
      return new Promise(function (resolve, reject) {
        const reader = new FileReader();
        reader.onload = function () { resolve(String(reader.result).split(',')[1] || ''); };
        reader.onerror = function () { reject(new Error('No se pudo leer la imagen.')); };
        reader.readAsDataURL(blob);
      });
    }
    async function uploadImage() {
      const file = $('mail-img-file').files[0];
      const target = imageTarget;
      if (!file || !target) return;
      const v = version;
      busy = true; update(); updateFooter();
      note(target.msg, 'Subiendo ' + file.name + '…');
      try {
        const img = await prepareImage(file);
        const r = await call(pass, 'imageUpload', { name: file.name, mime: img.mime, data: await toBase64(img.blob) });
        if (v !== version) return;
        insertImage(target, r.url);
        note(target.msg, 'Imagen subida e insertada. Revisa la vista previa.');
      } catch (e) {
        if (v === version) note(target.msg, e.message, true);
      } finally {
        if (v === version) { busy = false; update(); updateFooter(); }
      }
    }

    function options() {
      return {
        engine: $('mail-engine').value, dailyCap: Number($('mail-cap').value),
        windowStart: Number($('mail-start').value), windowEnd: Number($('mail-end').value),
        minDelay: Number($('mail-min-delay').value), maxDelay: Number($('mail-max-delay').value)
      };
    }

    function problems() {
      const out = [];
      const o = options();
      if (!selectedLists().length) out.push('Elige al menos una lista.');
      else if (!maxRecipients()) out.push('Las listas elegidas están vacías.');
      if (!$('mail-subject').value.trim()) out.push('Escribe el asunto.');
      if (!$('mail-body').value.trim()) out.push('Escribe el texto.');
      if (selectedLists().length) {
        const known = availableFields();
        const unknown = usedFields().filter(function (k) { return known.indexOf(k) < 0; });
        if (unknown.length) out.push('Campos que no existen en las listas elegidas: ' + unknown.map(function (k) { return '{{' + k + '}}'; }).join(', ') + ' (quedarán vacíos).');
      }
      if (!(o.dailyCap >= 1 && o.dailyCap <= ENGINES[o.engine].max)) out.push('El máximo diario debe estar entre 1 y ' + ENGINES[o.engine].max + '.');
      if (!(o.windowStart >= 0 && o.windowEnd <= 24 && o.windowEnd > o.windowStart)) out.push('Revisa la franja horaria.');
      if (!(o.minDelay >= 5 && o.maxDelay >= o.minDelay && o.maxDelay <= 180)) out.push('Revisa las pausas entre correos.');
      return out;
    }

    function update() {
      const fields = availableFields();
      $('mail-fields').textContent = fields.length ? 'Campos para personalizar: ' + fields.map(function (h) { return '{{' + h + '}}'; }).join('  ') : '';
      const p = problems();
      const warn = p.filter(function (x) { return x.startsWith('Campos'); })[0];
      $('mail-unknown').textContent = warn || ''; $('mail-unknown').hidden = !warn;
      const blocking = p.filter(function (x) { return !x.startsWith('Campos'); });
      const total = maxRecipients();
      const o = options();
      if (total && o.dailyCap > 0) {
        const perDay = Math.min(o.dailyCap, total);
        const days = Math.ceil(total / o.dailyCap);
        const hours = Math.max(1, o.windowEnd - o.windowStart);
        $('mail-estimate').textContent = 'Hasta ' + total + ' destinatarios. Unos ' + perDay + ' correos al día entre las ' +
          o.windowStart + ':00 y las ' + o.windowEnd + ':00 (≈ ' + Math.max(1, Math.round(perDay / hours)) + ' por hora). ' +
          'Duración estimada: ' + (days === 1 ? '1 día' : days + ' días') + '.' +
          (o.engine === 'gmailapp' && total > 100 ? ' Para ir más rápido, prueba el método «API de Gmail».' : '');
      } else {
        $('mail-estimate').textContent = 'Elige las listas para ver cuánto tardará.';
      }
      const box = $('mail-preview');
      box.replaceChildren();
      if (total && $('mail-body').value.trim()) {
        const t = template();
        const vars = sampleVars();
        const head = document.createElement('p');
        head.className = 'sub';
        head.textContent = 'Vista previa con los datos del primer contacto · De: ' + ($('mail-from').value || FROM_NAME) + ' <' + ALIAS + '>';
        const subj = document.createElement('p');
        subj.innerHTML = '<strong>Asunto:</strong> ';
        subj.appendChild(document.createTextNode(fill(t.subject, vars, false)));
        const frame = document.createElement('iframe');
        frame.className = 'mail-frame';
        frame.setAttribute('sandbox', '');
        frame.title = 'Vista previa del correo';
        frame.srcdoc = '<!doctype html><meta charset="utf-8"><body style="margin:12px;background:#fff">' + fill(t.html, vars, true) + '</body>';
        box.append(head, subj, frame);
      } else {
        const p0 = document.createElement('p');
        p0.className = 'sub';
        p0.textContent = 'Elige las listas y escribe el mensaje para ver la vista previa.';
        box.appendChild(p0);
      }
      $('mail-launch').textContent = total ? 'Iniciar envío (hasta ' + total + ' destinatarios)' : 'Iniciar envío';
      $('mail-launch').disabled = busy || !pass || blocking.length > 0 || !$('mail-confirm').checked;
      $('mail-test').disabled = busy || !pass || !$('mail-subject').value.trim() || !$('mail-body').value.trim();
      $('mail-img-upload').disabled = $('mail-img-link').disabled = busy || !pass;
    }

    async function sendTest() {
      const to = normalize($('mail-test-to').value);
      if (!EMAIL_RE.test(to)) { message('Escribe una dirección válida para la prueba.', true); return; }
      busy = true; update();
      message('Enviando prueba a ' + to + '…');
      const v = version;
      try {
        const t = template();
        await call(pass, 'test', {
          to: to, subject: t.subject, text: t.text, html: t.html, fromName: $('mail-from').value.trim() || FROM_NAME,
          vars: sampleVars(), options: options()
        });
        if (v === version) message('Prueba enviada a ' + to + '. Revisa también la carpeta de spam.');
      } catch (e) {
        if (v === version) message(e.message, true);
      } finally {
        if (v === version) { busy = false; update(); }
      }
    }

    async function launch() {
      const blocking = problems().filter(function (x) { return !x.startsWith('Campos'); });
      if (blocking.length) { message(blocking.join(' '), true); return; }
      const names = selectedLists().map(function (k) { return LIST_NAMES[k]; }).join(' + ');
      if (!confirm('Se enviará "' + $('mail-subject').value.trim() + '" a la lista ' + names + ' (hasta ' + maxRecipients() +
        ' destinatarios) desde ' + ALIAS + '. ¿Continuar?')) return;
      busy = true; update();
      message('Creando la campaña…');
      const v = version;
      try {
        const t = template();
        const result = await call(pass, 'create', {
          name: $('mail-subject').value.trim(), subject: t.subject, text: t.text, html: t.html,
          fromName: $('mail-from').value.trim() || FROM_NAME, options: options(), lists: selectedLists()
        });
        if (v !== version) return;
        busy = false;
        resetForm();
        $('mail-new').open = false;
        await refresh();
        statusNote('Campaña creada: ' + result.accepted + ' destinatarios en cola' +
          (result.skipped ? ' (' + result.skipped + ' descartados por repetidos entre listas, inválidos o dados de baja)' : '') +
          '. El primer envío sale en los próximos 5 minutos, dentro de la franja horaria.');
      } catch (e) {
        if (v === version) message(e.message, true);
      } finally {
        if (v === version) { busy = false; update(); }
      }
    }

    /* ----- Estado ----- */
    function statusNote(text) {
      lastNote = text;
      const el = root.querySelector('#mail-status-note');
      if (el) { el.textContent = text; el.hidden = !text; }
    }

    function renderStatus(s) {
      const box = $('mail-status');
      box.replaceChildren();
      const add = function (tag, text, cls) {
        const el = document.createElement(tag);
        if (cls) el.className = cls;
        if (text != null) el.textContent = text;
        box.appendChild(el);
        return el;
      };
      if (!s.aliasOk) add('p', 'ATENCIÓN: la cuenta no tiene el alias ' + s.alias + ' disponible para enviar.', 'err');
      if (!s.triggerActive) add('p', 'ATENCIÓN: el disparador automático no está activo. Ejecuta «instalar» en Apps Script.', 'err');
      if (s.blockedToday) add('p', 'Google ha limitado los envíos de hoy. Se reanudarán mañana automáticamente.', 'err');
      const c = s.current;
      if (!c) {
        add('p', 'No hay campañas todavía. Prepara las listas y crea una en «Nueva campaña».', 'sub');
      } else {
        const title = add('p');
        const strong = document.createElement('strong');
        strong.textContent = c.name;
        title.append(strong, document.createTextNode(' · ' + (STATES[c.state] || c.state)));
        const done = c.sent + c.failed + c.cancelled;
        const bar = add('div', null, 'mail-bar');
        const fill0 = document.createElement('span');
        fill0.style.width = (c.total ? Math.round(100 * done / c.total) : 0) + '%';
        bar.appendChild(fill0);
        add('p', c.sent + ' enviados de ' + c.total + ' · ' + c.pending + ' pendientes · ' + c.failed + ' fallidos' +
          (c.cancelled ? ' · ' + c.cancelled + ' cancelados' : ''), 'sub');
        if (c.lastSent) add('p', 'Último envío: ' + new Date(c.lastSent).toLocaleString('es-ES'), 'sub');
        if (c.note) add('p', c.note, 'sub');
        const actions = add('div', null, 'mail-actions');
        const button = function (label, action, ask) {
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'btn'; b.textContent = label;
          b.addEventListener('click', function () { act(action, c.id, ask); });
          actions.appendChild(b);
        };
        if (c.state === 'enviando') button('Pausar', 'pause');
        if (c.state === 'pausada') button('Reanudar', 'resume');
        if (c.state === 'enviando' || c.state === 'pausada') button('Cancelar', 'cancel', '¿Cancelar la campaña? Los correos pendientes no se enviarán.');
        if (c.failed) button('Reintentar fallidos', 'retry');
        if (c.failures && c.failures.length) {
          const d = add('details', null, 'mail-sub');
          const sm = document.createElement('summary'); sm.textContent = 'Ver fallos'; d.appendChild(sm);
          const ul = document.createElement('ul');
          c.failures.forEach(function (f) { const li = document.createElement('li'); li.textContent = f.email + ': ' + f.error; ul.appendChild(li); });
          d.appendChild(ul);
        }
      }
      add('p', 'Hoy se han enviado ' + s.sentToday + ' correos. Cupo estándar restante hoy: ' + s.quotaStandard + '.', 'sub');
      const links = add('p', null, 'sub');
      const a = document.createElement('a');
      a.href = s.sheetUrl; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Abrir el registro y las listas en Hojas de cálculo';
      links.appendChild(a);
      const r = document.createElement('button');
      r.type = 'button'; r.className = 'link-btn'; r.textContent = 'Actualizar estado';
      r.addEventListener('click', refresh);
      box.appendChild(r);
      const n = add('p', lastNote, 'note');
      n.id = 'mail-status-note';
      n.hidden = !lastNote;
      setLists(s.lists);
      setFooter(s.footer);
    }

    async function act(action, id, ask) {
      if (ask && !confirm(ask)) return;
      const v = version;
      try {
        await call(pass, action, { campaignId: id });
        if (v !== version) return;
        lastNote = { pause: 'Campaña pausada.', resume: 'Campaña reanudada.', cancel: 'Campaña cancelada.', retry: 'Fallidos devueltos a la cola.' }[action];
        await refresh();
      } catch (e) {
        if (v === version) { lastNote = e.message; await refresh(); }
      }
    }

    async function refresh() {
      if (!pass) return;
      const v = version;
      if (!serviceUrl()) {
        $('mail-status').innerHTML = '<p class="sub">El servicio de correo todavía no está configurado. Abre «Configuración del servicio».</p>';
        return;
      }
      try {
        const s = await call(pass, 'status', {});
        if (v === version) renderStatus(s);
      } catch (e) {
        if (v !== version) return;
        const box = $('mail-status');
        box.replaceChildren();
        const p = document.createElement('p'); p.className = 'err'; p.textContent = e.message; box.appendChild(p);
      }
    }

    /* ----- Configuración ----- */
    function saveUrl() {
      const url = $('mail-url').value.trim();
      if (url && !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) {
        $('mail-cfg-msg').textContent = 'La URL debe tener la forma https://script.google.com/macros/s/…/exec';
        return;
      }
      try { if (url) localStorage.setItem(URL_STORE, url); else localStorage.removeItem(URL_STORE); } catch (e) {}
      $('mail-url').value = serviceUrl();
      $('mail-cfg-msg').textContent = url ? 'URL guardada en este dispositivo.' : 'Se usará la URL por defecto.';
      refresh();
    }
    async function showSecret() {
      $('mail-secret').value = await deriveSecret(pass);
      $('mail-secret').hidden = false;
      $('mail-secret').select();
    }

    /* ----- Eventos ----- */
    $('mail-file').addEventListener('change', loadFile);
    $('mail-sheet').addEventListener('change', function () { loadSheet().catch(function (e) { note('mail-list-msg', e.message, true); }); });
    $('mail-column').addEventListener('change', buildUpload);
    $('mail-target').addEventListener('change', updateUpload);
    $('mail-upload').addEventListener('click', sendUpload);
    $('mail-remove').addEventListener('click', removeContact);
    $('mail-add').addEventListener('click', addContact);
    const bodyTarget = { area: $('mail-body'), htmlBox: $('mail-is-html'), msg: 'mail-msg' };
    const footerTarget = { area: $('mail-footer'), htmlBox: $('mail-footer-html'), msg: 'mail-footer-msg' };
    $('mail-img-upload').addEventListener('click', function () { pickImage(bodyTarget); });
    $('mail-img-link').addEventListener('click', function () { imageFromLink(bodyTarget); });
    $('mail-footer-img-upload').addEventListener('click', function () { pickImage(footerTarget); });
    $('mail-footer-img-link').addEventListener('click', function () { imageFromLink(footerTarget); });
    $('mail-img-file').addEventListener('change', uploadImage);
    $('mail-footer').addEventListener('input', updateFooter);
    $('mail-footer-html').addEventListener('change', updateFooter);
    $('mail-footer-save').addEventListener('click', saveFooter);
    $('mail-use-footer').addEventListener('change', update);
    ['mail-add-email', 'mail-add-name', 'mail-add-surname'].forEach(function (id) {
      $(id).addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addContact(); } });
    });
    ['mail-subject', 'mail-body', 'mail-from', 'mail-cap', 'mail-start', 'mail-end', 'mail-min-delay', 'mail-max-delay'].forEach(function (id) {
      $(id).addEventListener('input', update);
    });
    ['mail-is-html', 'mail-optout', 'mail-confirm'].forEach(function (id) { $(id).addEventListener('change', update); });
    $('mail-engine').addEventListener('change', function () { $('mail-cap').value = ENGINES[$('mail-engine').value].cap; update(); });
    $('mail-test').addEventListener('click', sendTest);
    $('mail-launch').addEventListener('click', launch);
    $('mail-url-save').addEventListener('click', saveUrl);
    $('mail-secret-show').addEventListener('click', showSecret);

    renderLists();
    resetForm();

    return {
      open: function (password) {
        version++;
        pass = password;
        lastNote = '';
        lists = null;
        resetForm();
        renderLists();
        $('mail-status').innerHTML = '<p class="sub">Cargando estado…</p>';
        refresh();
        clearInterval(timer);
        timer = setInterval(refresh, 60000);
      },
      close: function () {
        version++;
        pass = null;
        busy = false;
        lists = null;
        clearInterval(timer);
        timer = null;
        resetForm();
        renderLists();
        $('mail-new').open = false;
        $('mail-lists-panel').open = false;
        $('mail-footer-panel').open = false;
        $('mail-status').innerHTML = '';
      }
    };
  }

  globalThis.SSGMail = {
    setup: setup, deriveSecret: deriveSecret, sign: sign, textToHtml: textToHtml, htmlToText: htmlToText, stripImages: stripImages,
    placeholders: placeholders, fill: fill, call: call
  };
}());
