/**
 * SSG Hub · Servicio de envío de correos
 *
 * Se instala en la cuenta sacabasummergames@gmail.com y envía desde el alias
 * configurado en ALIAS, de forma paulatina, a partir de las campañas que crea
 * la sección Organización del Hub. Las órdenes del Hub llegan firmadas con
 * HMAC-SHA256 usando una clave derivada de la clave de Organización.
 *
 * Instalación: ver apps-script/correos/LEEME.md
 */

const ALIAS = 'info@sacabasummergames.com';
const TZ = 'Europe/Madrid';
const SHEET_NAME = 'SSG Hub · Envíos de correo';
const MAX_RECIPIENTS = 3000;
const MAX_TEMPLATE = 45000;          // Límite de una celda de Hojas de cálculo (50.000) con margen.
const MAX_RUN_MS = 4.5 * 60 * 1000;  // Apps Script corta a los 6 minutos.
const MAX_ATTEMPTS = 3;
const TRIGGER_MINUTES = 5;
const CLOCK_SKEW_MS = 5 * 60 * 1000;

const CAMPAIGN_HEADERS = ['id', 'creada', 'nombre', 'estado', 'asunto', 'texto', 'html',
  'remitente', 'responderA', 'opciones', 'total', 'enviados', 'fallidos', 'ultimoEnvio', 'nota'];
const QUEUE_HEADERS = ['campaña', 'n', 'email', 'variables', 'estado', 'intentos', 'fecha', 'error'];
const OPT_OUT_HEADERS = ['email', 'fecha', 'motivo'];
const CONTACT_HEADERS = ['lista', 'email', 'campos', 'alta', 'actualizado'];
const LISTS = { atletas: 'Atletas', colaboradores: 'Colaboradores', staff: 'Staff' };
const MAX_FIELDS = 30;
const MAX_FOOTER = 20000;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' };
const IMAGE_FOLDER = 'SSG Hub · Imágenes de correo';

/* =====================================================================
   Funciones para ejecutar a mano desde el editor
   ===================================================================== */

/** Ejecutar una vez tras pegar el código: concede permisos, crea la hoja y el disparador. */
function instalar() {
  const aliases = GmailApp.getAliases();
  if (aliases.indexOf(ALIAS) < 0) {
    throw new Error('La cuenta no tiene el alias ' + ALIAS + '. Alias disponibles: ' + (aliases.join(', ') || 'ninguno'));
  }
  const ss = spreadsheet_();
  ensureTrigger_();
  const secret = PropertiesService.getScriptProperties().getProperty('MAIL_SECRET');
  Logger.log('Alias verificado: ' + ALIAS);
  Logger.log('Hoja de control: ' + ss.getUrl());
  Logger.log('Carpeta de imágenes: ' + imageFolder_().getUrl());
  Logger.log('Cupo restante hoy (método estándar): ' + MailApp.getRemainingDailyQuota());
  Logger.log(secret ? 'Clave MAIL_SECRET configurada.' : 'FALTA la propiedad MAIL_SECRET (ver LEEME.md).');
}

/** Detiene el disparador automático (las campañas quedan como estén). */
function desinstalarDisparador() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'procesarCola') ScriptApp.deleteTrigger(t);
  });
}

/* =====================================================================
   API web (la usa el Hub)
   ===================================================================== */

function doGet() {
  return json_({ ok: true, service: 'ssg-mail', version: 1 });
}

function doPost(e) {
  try {
    const message = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    verify_(message);
    const payload = message.payload ? JSON.parse(message.payload) : {};
    const handlers = {
      status: status_, create: create_, test: sendTest_,
      pause: function (p) { return setState_(p.campaignId, ['enviando'], 'pausada'); },
      resume: function (p) { return setState_(p.campaignId, ['pausada'], 'enviando'); },
      cancel: cancel_, retry: retryFailed_,
      listUpdate: listUpdate_, listRemove: listRemove_,
      footerSave: footerSave_, imageUpload: imageUpload_,
      registrationsUpdate: registrationsUpdate_, stats: stats_
    };
    const handler = handlers[message.action];
    if (!handler) throw new Error('Acción desconocida.');
    return json_({ ok: true, result: handler(payload) });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function hex_(bytes) {
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function verify_(m) {
  const secret = PropertiesService.getScriptProperties().getProperty('MAIL_SECRET');
  if (!secret) throw new Error('Servicio sin configurar: falta MAIL_SECRET.');
  if (!m || typeof m.action !== 'string' || !/^[0-9a-f]{32}$/.test(m.id || '') ||
      typeof m.issuedAt !== 'number' || typeof m.signature !== 'string') {
    throw new Error('Solicitud no válida.');
  }
  if (Math.abs(Date.now() - m.issuedAt) > CLOCK_SKEW_MS) throw new Error('Solicitud caducada. Revisa la hora del dispositivo.');
  const payload = typeof m.payload === 'string' ? m.payload : '';
  const digest = hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, payload, Utilities.Charset.UTF_8));
  const canonical = [m.action, m.id, m.issuedAt, digest].join('\n');
  const expected = hex_(Utilities.computeHmacSha256Signature(canonical, secret, Utilities.Charset.UTF_8));
  if (expected !== m.signature) throw new Error('Clave incorrecta.');
  const cache = CacheService.getScriptCache();
  if (cache.get('id_' + m.id)) throw new Error('Solicitud repetida.');
  cache.put('id_' + m.id, '1', 21600);
}

/* =====================================================================
   Almacenamiento en Hojas de cálculo
   ===================================================================== */

function spreadsheet_() {
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty('SHEET_ID');
  let ss = null;
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
  if (!ss) {
    ss = SpreadsheetApp.create(SHEET_NAME);
    props.setProperty('SHEET_ID', ss.getId());
  }
  sheet_(ss, 'Campañas', CAMPAIGN_HEADERS);
  sheet_(ss, 'Cola', QUEUE_HEADERS);
  sheet_(ss, 'Bajas', OPT_OUT_HEADERS);
  sheet_(ss, 'Contactos', CONTACT_HEADERS);
  const first = ss.getSheetByName('Hoja 1') || ss.getSheetByName('Sheet1');
  if (first && ss.getSheets().length > 4) ss.deleteSheet(first);
  return ss;
}

function sheet_(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
    // Texto plano: evita que Hojas convierta correos, fechas o números.
    sh.getRange(1, 1, sh.getMaxRows(), headers.length).setNumberFormat('@');
  }
  return sh;
}

function readTable_(sh) {
  const values = sh.getDataRange().getValues();
  const headers = values.shift() || [];
  return values.map(function (row, i) {
    const obj = { _row: i + 2 };
    headers.forEach(function (h, j) { obj[h] = row[j]; });
    return obj;
  });
}

function writeRow_(sh, rowNumber, headers, obj) {
  sh.getRange(rowNumber, 1, 1, headers.length).setValues([headers.map(function (h) {
    return obj[h] == null ? '' : obj[h];
  })]);
}

function campaigns_(ss) { return readTable_(ss.getSheetByName('Campañas')); }

function findCampaign_(ss, id) {
  const c = campaigns_(ss).filter(function (x) { return String(x.id) === String(id); })[0];
  if (!c) throw new Error('Campaña no encontrada.');
  return c;
}

function saveCampaign_(ss, c) { writeRow_(ss.getSheetByName('Campañas'), c._row, CAMPAIGN_HEADERS, c); }

function optOuts_(ss) {
  const set = {};
  readTable_(ss.getSheetByName('Bajas')).forEach(function (r) {
    const e = normalize_(r.email);
    if (e) set[e] = true;
  });
  return set;
}

/* =====================================================================
   Acciones
   ===================================================================== */

const EMAIL_RE = /^[^\s@<>(),;:"\[\]\\]+@[^\s@<>(),;:"\[\]\\]+\.[^\s@<>(),;:"\[\]\\]{2,}$/;
function normalize_(email) { return String(email || '').trim().replace(/^mailto:/i, '').toLowerCase(); }

function today_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
function sentToday_() { return Number(PropertiesService.getScriptProperties().getProperty('SENT_' + today_()) || 0); }
function addSentToday_(n) {
  const props = PropertiesService.getScriptProperties();
  props.setProperty('SENT_' + today_(), String(sentToday_() + n));
}
function quotaBlocked_() { return PropertiesService.getScriptProperties().getProperty('BLOCKED_' + today_()) === '1'; }
function blockToday_() { PropertiesService.getScriptProperties().setProperty('BLOCKED_' + today_(), '1'); }

function cleanOptions_(o) {
  o = o || {};
  const engine = o.engine === 'gmailapi' ? 'gmailapi' : 'gmailapp';
  const int = function (v, min, max, def) {
    v = Math.round(Number(v));
    return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
  };
  const start = int(o.windowStart, 0, 23, 9);
  const end = int(o.windowEnd, 1, 24, 21);
  if (end <= start) throw new Error('La franja horaria no es válida.');
  const minDelay = int(o.minDelay, 5, 120, 20);
  return {
    engine: engine,
    dailyCap: int(o.dailyCap, 1, engine === 'gmailapi' ? 450 : 100, engine === 'gmailapi' ? 400 : 95),
    windowStart: start, windowEnd: end,
    minDelay: minDelay, maxDelay: Math.max(minDelay, int(o.maxDelay, 5, 180, 50))
  };
}

function create_(p) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = spreadsheet_();
    if (GmailApp.getAliases().indexOf(ALIAS) < 0) throw new Error('La cuenta no tiene configurado el alias ' + ALIAS + '.');
    const active = campaigns_(ss).filter(function (c) { return c.estado === 'enviando' || c.estado === 'pausada'; });
    if (active.length) throw new Error('Ya hay una campaña activa o pausada ("' + active[0].nombre + '"). Termínala o cancélala antes de crear otra.');
    const subject = String(p.subject || '').trim();
    const text = String(p.text || '');
    const html = String(p.html || '');
    if (!subject || !text.trim()) throw new Error('Faltan el asunto o el texto.');
    if (subject.length > 250 || text.length > MAX_TEMPLATE || html.length > MAX_TEMPLATE) throw new Error('El mensaje es demasiado largo.');
    const lists = Array.isArray(p.lists) ? p.lists.filter(function (l) { return LISTS[l]; }) : [];
    if (!lists.length) throw new Error('Elige al menos una lista de destinatarios.');
    const options = cleanOptions_(p.options);
    const blocked = optOuts_(ss);
    const used = placeholders_(subject + '\n' + text + '\n' + html);
    const seen = {};
    const rows = [];
    let skipped = 0;
    readTable_(ss.getSheetByName('Contactos')).forEach(function (r) {
      if (lists.indexOf(r.lista) < 0) return;
      const email = normalize_(r.email);
      if (!EMAIL_RE.test(email) || seen[email] || blocked[email]) { skipped++; return; }
      seen[email] = true;
      let fields = {};
      try { fields = JSON.parse(r.campos || '{}'); } catch (e) {}
      const vars = {};
      used.forEach(function (k) { if (Object.prototype.hasOwnProperty.call(fields, k)) vars[k] = fields[k]; });
      rows.push({ email: email, vars: vars });
    });
    if (rows.length > MAX_RECIPIENTS) throw new Error('Máximo ' + MAX_RECIPIENTS + ' destinatarios por campaña.');
    if (!rows.length) throw new Error('Las listas elegidas no tienen destinatarios válidos (vacías, repetidos o dados de baja).');
    const id = Utilities.formatDate(new Date(), TZ, 'yyyyMMdd-HHmmss') + '-' + Utilities.getUuid().slice(0, 4);
    const queue = ss.getSheetByName('Cola');
    const start = queue.getLastRow() + 1;
    const block = rows.map(function (r, i) { return [id, i + 1, r.email, JSON.stringify(r.vars), 'pendiente', 0, '', '']; });
    queue.getRange(start, 1, block.length, QUEUE_HEADERS.length).setNumberFormat('@').setValues(block);
    const camp = ss.getSheetByName('Campañas');
    camp.appendRow(CAMPAIGN_HEADERS.map(function (h) {
      return {
        id: id, creada: new Date().toISOString(),
        nombre: (String(p.name || subject) + ' → ' + lists.map(function (l) { return LISTS[l]; }).join(' + ')).slice(0, 160), estado: 'enviando',
        asunto: subject, texto: text, html: html, remitente: String(p.fromName || 'Sacaba Summer Games').slice(0, 80),
        responderA: '', opciones: JSON.stringify(options), total: rows.length, enviados: 0, fallidos: 0,
        ultimoEnvio: '', nota: skipped ? skipped + ' descartados (repetidos entre listas, inválidos o dados de baja).' : ''
      }[h];
    }));
    ensureTrigger_();
    return { campaignId: id, accepted: rows.length, skipped: skipped };
  } finally {
    lock.releaseLock();
  }
}

function setState_(id, from, to) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = spreadsheet_();
    const c = findCampaign_(ss, id);
    if (from.indexOf(c.estado) < 0) throw new Error('La campaña está "' + c.estado + '".');
    c.estado = to;
    saveCampaign_(ss, c);
    if (to === 'enviando') ensureTrigger_();
    return { campaignId: id, state: to };
  } finally {
    lock.releaseLock();
  }
}

function cancel_(p) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = spreadsheet_();
    const c = findCampaign_(ss, p.campaignId);
    if (['enviando', 'pausada'].indexOf(c.estado) < 0) throw new Error('La campaña está "' + c.estado + '".');
    const queue = ss.getSheetByName('Cola');
    const values = queue.getDataRange().getValues();
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][0]) === String(c.id) && values[i][4] === 'pendiente') values[i][4] = 'cancelado';
    }
    if (values.length > 1) queue.getRange(2, 5, values.length - 1, 1).setValues(values.slice(1).map(function (r) { return [r[4]]; }));
    c.estado = 'cancelada';
    saveCampaign_(ss, c);
    return { campaignId: c.id, state: 'cancelada' };
  } finally {
    lock.releaseLock();
  }
}

function retryFailed_(p) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = spreadsheet_();
    const c = findCampaign_(ss, p.campaignId);
    const queue = ss.getSheetByName('Cola');
    const values = queue.getDataRange().getValues();
    let n = 0;
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][0]) === String(c.id) && values[i][4] === 'fallido') {
        queue.getRange(i + 1, 5, 1, 2).setValues([['pendiente', 0]]);
        n++;
      }
    }
    if (!n) throw new Error('No hay envíos fallidos que reintentar.');
    c.fallidos = Math.max(0, Number(c.fallidos) - n);
    c.estado = 'enviando';
    saveCampaign_(ss, c);
    ensureTrigger_();
    return { campaignId: c.id, retried: n };
  } finally {
    lock.releaseLock();
  }
}

function status_() {
  const ss = spreadsheet_();
  const all = campaigns_(ss).reverse();
  const recent = all.slice(0, 5);
  const current = all.filter(function (c) { return c.estado === 'enviando' || c.estado === 'pausada'; })[0] || recent[0] || null;
  let detail = null;
  if (current) {
    const rows = readTable_(ss.getSheetByName('Cola')).filter(function (r) { return String(r['campaña']) === String(current.id); });
    const count = function (s) { return rows.filter(function (r) { return r.estado === s; }).length; };
    detail = {
      id: current.id, name: current.nombre, state: current.estado, created: current.creada, subject: current.asunto,
      options: JSON.parse(current.opciones || '{}'), total: rows.length,
      sent: count('enviado'), pending: count('pendiente'), failed: count('fallido'), cancelled: count('cancelado'),
      lastSent: current.ultimoEnvio || null, note: current.nota || '',
      failures: rows.filter(function (r) { return r.estado === 'fallido'; }).slice(0, 50)
        .map(function (r) { return { email: r.email, error: r.error }; })
    };
  }
  let aliasOk = false;
  try { aliasOk = GmailApp.getAliases().indexOf(ALIAS) >= 0; } catch (e) {}
  return {
    alias: ALIAS, aliasOk: aliasOk, sheetUrl: ss.getUrl(), now: new Date().toISOString(),
    sentToday: sentToday_(), quotaStandard: MailApp.getRemainingDailyQuota(), blockedToday: quotaBlocked_(),
    lists: listsSummary_(ss), footer: footer_(),
    triggerActive: ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'procesarCola'; }),
    current: detail,
    recent: recent.map(function (c) {
      return { id: c.id, name: c.nombre, state: c.estado, created: c.creada, total: c.total, sent: c.enviados, failed: c.fallidos };
    })
  };
}

function sendTest_(p) {
  const email = normalize_(p.to);
  if (!EMAIL_RE.test(email)) throw new Error('Dirección de prueba no válida.');
  const options = cleanOptions_(p.options);
  const msg = build_({ subject: String(p.subject || ''), text: String(p.text || ''), html: String(p.html || '') }, p.vars || {});
  send_(options.engine, email, '[PRUEBA] ' + msg.subject, msg.text, msg.html, String(p.fromName || 'Sacaba Summer Games'));
  addSentToday_(1);
  return { to: email };
}

/* =====================================================================
   Listas de contactos (Atletas, Colaboradores, Staff)
   ===================================================================== */

function placeholders_(text) {
  const out = [];
  String(text).replace(/\{\{\s*([^{}]+?)\s*\}\}/g, function (all, key) { if (out.indexOf(key) < 0) out.push(key); return all; });
  return out;
}

function cleanFields_(vars) {
  const out = {};
  Object.keys(vars || {}).slice(0, MAX_FIELDS).forEach(function (k) {
    const key = String(k).trim().slice(0, 60);
    if (key) out[key] = String(vars[k] == null ? '' : vars[k]).trim().slice(0, 500);
  });
  return out;
}

function listsSummary_(ss) {
  const summary = {};
  Object.keys(LISTS).forEach(function (l) { summary[l] = { name: LISTS[l], count: 0, fields: [], sample: null, updated: null }; });
  readTable_(ss.getSheetByName('Contactos')).forEach(function (r) {
    const s = summary[r.lista];
    if (!s) return;
    s.count++;
    let fields = {};
    try { fields = JSON.parse(r.campos || '{}'); } catch (e) {}
    Object.keys(fields).forEach(function (k) { if (s.fields.indexOf(k) < 0) s.fields.push(k); });
    if (!s.sample) s.sample = fields;
    if (!s.updated || String(r.actualizado) > s.updated) s.updated = String(r.actualizado);
  });
  return summary;
}

/**
 * Añade contactos a una lista. Un correo aparece una sola vez por lista: si ya
 * existe se actualizan sus campos (los valores no vacíos del archivo nuevo mandan).
 */
function listUpdate_(p) {
  if (!LISTS[p.list]) throw new Error('Lista desconocida.');
  if (!Array.isArray(p.contacts) || !p.contacts.length) throw new Error('El archivo no contiene contactos.');
  if (p.contacts.length > 5000) throw new Error('Máximo 5000 contactos por actualización.');
  return locked_(function () {
    const ss = spreadsheet_();
    const sh = ss.getSheetByName('Contactos');
    const values = sh.getDataRange().getValues();
    const index = {};
    for (let i = 1; i < values.length; i++) {
      if (values[i][0] === p.list) index[normalize_(values[i][1])] = i;
    }
    const now = new Date().toISOString();
    const seen = {};
    const added = [];
    const changed = {};
    let invalid = 0, duplicates = 0, unchanged = 0;
    p.contacts.forEach(function (c) {
      const email = normalize_(c && c.email);
      if (!EMAIL_RE.test(email)) { invalid++; return; }
      if (seen[email]) { duplicates++; return; }
      seen[email] = true;
      const fields = cleanFields_(c.fields);
      if (Object.prototype.hasOwnProperty.call(index, email)) {
        const i = index[email];
        let old = {};
        try { old = JSON.parse(values[i][2] || '{}'); } catch (e) {}
        const merged = Object.assign({}, old);
        Object.keys(fields).forEach(function (k) { if (fields[k] !== '') merged[k] = fields[k]; });
        const json = JSON.stringify(cleanFields_(merged));
        if (json === values[i][2]) { unchanged++; return; }
        values[i][2] = json;
        values[i][4] = now;
        changed[i] = true;
      } else {
        added.push([p.list, email, JSON.stringify(fields), now, now]);
      }
    });
    Object.keys(changed).forEach(function (i) {
      sh.getRange(Number(i) + 1, 1, 1, CONTACT_HEADERS.length).setValues([values[i]]);
    });
    if (added.length) {
      sh.getRange(sh.getLastRow() + 1, 1, added.length, CONTACT_HEADERS.length).setNumberFormat('@').setValues(added);
    }
    return {
      list: p.list, added: added.length, updated: Object.keys(changed).length, unchanged: unchanged,
      invalid: invalid, duplicates: duplicates, lists: listsSummary_(ss)
    };
  });
}

/** Quita un correo de una lista (o de todas si list = '*'). */
function listRemove_(p) {
  const email = normalize_(p.email);
  if (!EMAIL_RE.test(email)) throw new Error('Dirección no válida.');
  if (p.list !== '*' && !LISTS[p.list]) throw new Error('Lista desconocida.');
  return locked_(function () {
    const ss = spreadsheet_();
    const sh = ss.getSheetByName('Contactos');
    const values = sh.getDataRange().getValues();
    let removed = 0;
    for (let i = values.length - 1; i >= 1; i--) {
      if ((p.list === '*' || values[i][0] === p.list) && normalize_(values[i][1]) === email) {
        sh.deleteRow(i + 1);
        removed++;
      }
    }
    if (!removed) throw new Error('Ese correo no está en la lista.');
    return { removed: removed, lists: listsSummary_(ss) };
  });
}

/* =====================================================================
   Estadísticas de atletas (inscripciones de Wodbuster por edición)
   Los datos personales se quedan en la hoja privada "Inscripciones"; el Hub
   solo recibe recuentos y porcentajes.
   ===================================================================== */

const REG_SHEET = 'Inscripciones';
const REG_HEADERS = ['edicion', 'email', 'nombre', 'categoria', 'box', 'pais', 'sexo', 'nacimiento',
  'fecha', 'equipo', 'capitan', 'actualizado'];
const SEASON_START = '05-30';   // Desde el 30 de mayo, las inscripciones cuentan para la edición siguiente.
const MAX_REGISTRATIONS = 6000;
const AGE_BANDS = ['<25', '25-29', '30-34', '35-39', '40-44', '45+'];
const LEVEL_ORDER = { Escalado: 0, Intermedio: 1, RX: 2 };

function registrationsSheet_(ss) { return sheet_(ss, REG_SHEET, REG_HEADERS); }

/** Edición a la que pertenece una inscripción con fecha 'yyyy-MM-ddTHH:mm'. */
function edition_(fecha) {
  const y = Number(fecha.slice(0, 4));
  return String(fecha.slice(5, 10) >= SEASON_START ? y + 1 : y);
}

function normName_(s) {
  return String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

function oneLine_(s, max) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max); }

function fixCategory_(c) {
  const k = oneLine_(c, 80).toLowerCase();
  if (!k) return 'Sin categoría';
  return k.split(' ').map(function (w) { return w === 'rx' ? 'RX' : w.charAt(0).toUpperCase() + w.slice(1); }).join(' ');
}

function level_(cat) {
  const c = cat.toLowerCase();
  return c.indexOf('rx') === 0 ? 'RX' : c.indexOf('master') === 0 ? 'Master'
    : c.indexOf('intermedio') === 0 ? 'Intermedio' : c.indexOf('escalado') === 0 ? 'Escalado' : 'Otro';
}

function cleanRegistration_(r) {
  if (!r || typeof r !== 'object') return null;
  const email = normalize_(r.email);
  const fecha = String(r.fecha || '').slice(0, 16);
  if (!EMAIL_RE.test(email) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(fecha)) return null;
  const birth = String(r.nacimiento || '');
  const sexo = String(r.sexo || '');
  return {
    edicion: edition_(fecha), email: email, nombre: normName_(r.nombre).slice(0, 200),
    categoria: fixCategory_(r.categoria), box: oneLine_(r.box, 120), pais: oneLine_(r.pais, 60),
    sexo: sexo === 'Masculino' || sexo === 'Femenino' ? sexo : '',
    nacimiento: /^\d{4}-\d{2}-\d{2}$/.test(birth) ? birth : '',
    fecha: fecha, equipo: oneLine_(r.equipo, 40), capitan: r.capitan ? '1' : '0'
  };
}

function readRegistrations_(sh) {
  const values = sh.getDataRange().getValues();
  values.shift();
  return values.filter(function (row) { return row[0] !== '' && row[1] !== ''; }).map(function (row) {
    const o = {};
    REG_HEADERS.forEach(function (h, j) { o[h] = String(row[j] == null ? '' : row[j]); });
    return o;
  });
}

function editionsSummary_(rows) {
  const by = {};
  rows.forEach(function (r) {
    const e = by[r.edicion] || (by[r.edicion] = { edicion: r.edicion, n: 0, actualizado: '' });
    e.n++;
    if (r.actualizado > e.actualizado) e.actualizado = r.actualizado;
  });
  return Object.keys(by).sort().map(function (k) { return by[k]; });
}

/**
 * Guarda las inscripciones de una exportación de Wodbuster. La edición con más
 * filas del archivo se sustituye entera (así desaparecen las bajas). Las pocas
 * filas de otras ediciones (inscripciones tardías de una exportación antigua)
 * se ignoran para no mezclar temporadas.
 */
function registrationsUpdate_(p) {
  if (!Array.isArray(p.registrations) || !p.registrations.length) throw new Error('El archivo no contiene inscripciones.');
  if (p.registrations.length > MAX_REGISTRATIONS) throw new Error('Máximo ' + MAX_REGISTRATIONS + ' inscripciones por archivo.');
  const clean = [];
  const seen = {};
  let invalid = 0, duplicates = 0;
  p.registrations.forEach(function (r) {
    const c = cleanRegistration_(r);
    if (!c) { invalid++; return; }
    const key = c.edicion + '|' + c.email;
    if (seen[key]) { duplicates++; return; }
    seen[key] = true;
    clean.push(c);
  });
  if (!clean.length) throw new Error('Ninguna inscripción válida: faltan el correo o la fecha.');
  const counts = {};
  clean.forEach(function (c) { counts[c.edicion] = (counts[c.edicion] || 0) + 1; });
  const main = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a] || Number(b) - Number(a); })[0];
  return locked_(function () {
    const ss = spreadsheet_();
    const sh = registrationsSheet_(ss);
    const now = new Date().toISOString();
    const old = readRegistrations_(sh);
    const others = [];
    const oldMain = {};
    old.forEach(function (r) {
      if (r.edicion === main) oldMain[r.email] = true;
      else others.push(r);
    });
    let added = 0, ignored = 0;
    const mainRows = [];
    clean.forEach(function (c) {
      if (c.edicion !== main) { ignored++; return; }
      c.actualizado = now;
      if (!oldMain[c.email]) added++;
      delete oldMain[c.email];
      mainRows.push(c);
    });
    const removed = Object.keys(oldMain).length;
    const all = others.concat(mainRows).sort(function (a, b) {
      return a.edicion < b.edicion ? -1 : a.edicion > b.edicion ? 1 : a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0;
    });
    const last = sh.getLastRow();
    if (last > 1) sh.getRange(2, 1, last - 1, REG_HEADERS.length).clearContent();
    if (all.length) {
      sh.getRange(2, 1, all.length, REG_HEADERS.length).setNumberFormat('@').setValues(all.map(function (r) {
        return REG_HEADERS.map(function (h) { return r[h] == null ? '' : String(r[h]); });
      }));
    }
    return {
      edition: main, total: mainRows.length, added: added, removed: removed, ignored: ignored,
      invalid: invalid, duplicates: duplicates, editions: editionsSummary_(all)
    };
  });
}

function stats_(p) {
  const ss = spreadsheet_();
  const rows = readRegistrations_(registrationsSheet_(ss));
  return computeStats_(rows, p && p.edition ? String(p.edition) : '', Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'));
}

function dayNumber_(day) {
  return Math.round(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 86400000);
}

function ageAt_(birth, day) {
  if (!birth) return null;
  let a = Number(day.slice(0, 4)) - Number(birth.slice(0, 4));
  if (day.slice(5, 10) < birth.slice(5, 10)) a--;
  return a >= 14 && a <= 80 ? a : null;
}

function round1_(x) { return Math.round(x * 10) / 10; }
function pct_(n, d) { return d ? round1_(100 * n / d) : null; }

function countBy_(list, fn) {
  const out = {};
  list.forEach(function (x) { const k = fn(x); out[k] = (out[k] || 0) + 1; });
  return out;
}

function ranked_(counts, top) {
  const items = Object.keys(counts).map(function (k) { return { value: k, n: counts[k] }; })
    .sort(function (a, b) { return b.n - a.n || (a.value < b.value ? -1 : 1); });
  if (!top || items.length <= top) return items;
  const rest = items.slice(top - 1).reduce(function (n, x) { return n + x.n; }, 0);
  return items.slice(0, top - 1).concat([{ value: 'Otros', n: rest, other: true }]);
}

/** Una edición lista para comparar: una fila por correo, sexo deducido cuando falta. */
function season_(rows) {
  const seen = {};
  const list = rows.filter(function (r) {
    if (seen[r.email]) return false;
    seen[r.email] = true;
    return true;
  }).map(function (r) {
    return Object.assign({}, r, { day: r.fecha.slice(0, 10), sexSource: r.sexo ? 'perfil' : '' });
  });
  const byTeam = {};
  list.forEach(function (x) { (byTeam[x.equipo] = byTeam[x.equipo] || []).push(x); });
  list.forEach(function (x) {
    if (x.sexo) return;
    const c = x.categoria.toLowerCase();
    if (/masculino$/.test(c)) { x.sexo = 'Masculino'; x.sexSource = 'categoría'; }
    else if (/femenino$/.test(c)) { x.sexo = 'Femenino'; x.sexSource = 'categoría'; }
    else if (/mixto$/.test(c) && x.equipo) {
      const other = byTeam[x.equipo].filter(function (y) { return y !== x && y.sexSource === 'perfil'; })[0];
      if (other) { x.sexo = other.sexo === 'Masculino' ? 'Femenino' : 'Masculino'; x.sexSource = 'pareja'; }
    }
  });
  return list;
}

function ageStats_(list) {
  const ages = [];
  list.forEach(function (x) { const a = ageAt_(x.nacimiento, x.day); if (a !== null) ages.push(a); });
  ages.sort(function (a, b) { return a - b; });
  const bands = AGE_BANDS.map(function () { return 0; });
  ages.forEach(function (a) { bands[a < 25 ? 0 : a < 30 ? 1 : a < 35 ? 2 : a < 40 ? 3 : a < 45 ? 4 : 5]++; });
  const n = ages.length;
  return {
    n: n, missing: list.length - n,
    mean: n ? round1_(ages.reduce(function (s, a) { return s + a; }, 0) / n) : null,
    median: n ? (n % 2 ? ages[(n - 1) / 2] : (ages[n / 2 - 1] + ages[n / 2]) / 2) : null,
    min: n ? ages[0] : null, max: n ? ages[n - 1] : null, bands: bands
  };
}

/** Inscripciones acumuladas por día desde la apertura (primer día con 20 o más). */
function pace_(list, untilDay) {
  if (!list.length) return null;
  const perDay = countBy_(list, function (x) { return x.day; });
  const days = Object.keys(perDay).sort();
  const opening = days.filter(function (d) { return perDay[d] >= 20; })[0] || days[0];
  const start = dayNumber_(opening);
  const lastIdx = dayNumber_(days[days.length - 1]) - start;
  const end = Math.min(400, Math.max(lastIdx, untilDay ? dayNumber_(untilDay) - start : lastIdx));
  const cumulative = [];
  let before = 0;
  const perIdx = {};
  list.forEach(function (x) {
    const i = dayNumber_(x.day) - start;
    if (i < 0) before++; else perIdx[i] = (perIdx[i] || 0) + 1;
  });
  let acc = before;
  for (let i = 0; i <= Math.max(end, 0); i++) { acc += perIdx[i] || 0; cumulative.push(acc); }
  return { opening: opening, beforeOpening: before, firstDay: perDay[opening], cumulative: cumulative };
}

function computeStats_(rows, wanted, today) {
  const editions = editionsSummary_(rows);
  if (!editions.length) return { editions: [], empty: true };
  const ed = editions.some(function (e) { return e.edicion === wanted; }) ? wanted : editions[editions.length - 1].edicion;
  const prevEd = String(Number(ed) - 1);
  const latest = ed === editions[editions.length - 1].edicion;
  const cur = season_(rows.filter(function (r) { return r.edicion === ed; }));
  const prev = season_(rows.filter(function (r) { return r.edicion === prevEd; }));
  const hasPrev = prev.length > 0;

  // Repetidores: mismo correo o, si no, mismo nombre completo (al menos dos palabras).
  const prevByEmail = {}, prevByName = {};
  prev.forEach(function (x) {
    prevByEmail[x.email] = x;
    if (x.nombre && !prevByName[x.nombre]) prevByName[x.nombre] = x;
  });
  const pairs = [];
  let byEmail = 0, byName = 0;
  cur.forEach(function (x) {
    let p = prevByEmail[x.email];
    if (p) byEmail++;
    else if (x.nombre.split(' ').length >= 2 && prevByName[x.nombre]) { p = prevByName[x.nombre]; byName++; }
    if (p) { x.repeat = true; pairs.push([p, x]); }
  });
  const repeat = pairs.length;

  const categoryNames = Object.keys(countBy_(cur.concat(prev), function (x) { return x.categoria; })).sort();
  const categories = categoryNames.map(function (c) {
    const cc = cur.filter(function (x) { return x.categoria === c; });
    const pc = prev.filter(function (x) { return x.categoria === c; }).length;
    const r = cc.filter(function (x) { return x.repeat; }).length;
    const kept = pairs.filter(function (pr) { return pr[0].categoria === c; }).length;
    return { name: c, cur: cc.length, prev: pc, repeat: r, newcomers: cc.length - r, retention: pct_(kept, pc) };
  });

  const moves = { up: 0, down: 0, same: 0, master: 0, other: 0 };
  const transitions = {};
  let sameCategory = 0, captains = 0;
  const teamPairs = {};
  pairs.forEach(function (pr) {
    const a = level_(pr[0].categoria), b = level_(pr[1].categoria);
    const key = a + ' → ' + b;
    transitions[key] = (transitions[key] || 0) + 1;
    if (a === b) moves.same++;
    else if (a === 'Master' || b === 'Master') moves.master++;
    else if (!(a in LEVEL_ORDER) || !(b in LEVEL_ORDER)) moves.other++;
    else if (LEVEL_ORDER[b] > LEVEL_ORDER[a]) moves.up++;
    else moves.down++;
    if (pr[0].categoria === pr[1].categoria) sameCategory++;
    if (pr[1].capitan === '1') captains++;
    const tk = pr[0].equipo + '|' + pr[1].equipo;
    teamPairs[tk] = (teamPairs[tk] || 0) + 1;
  });
  const pairsTogether = Object.keys(teamPairs).filter(function (k) { return teamPairs[k] >= 2 && k.indexOf('|') > 0; }).length;

  function sexOf(list) {
    const c = countBy_(list, function (x) { return x.sexo || 'Sin dato'; });
    return {
      women: c.Femenino || 0, men: c.Masculino || 0, unknown: c['Sin dato'] || 0,
      inferred: list.filter(function (x) { return x.sexSource && x.sexSource !== 'perfil'; }).length
    };
  }
  function countriesOf(list) {
    const c = countBy_(list, function (x) { return x.pais || 'Sin indicar'; });
    return {
      top: ranked_(c, 8), distinct: Object.keys(c).filter(function (k) { return k !== 'Sin indicar'; }).length,
      foreign: list.filter(function (x) { return x.pais && x.pais !== 'Spain' && x.pais !== 'España'; }).length
    };
  }

  const boxKey = function (x) { return normName_(x.box); };
  const bc = countBy_(cur.filter(function (x) { return boxKey(x); }), boxKey);
  const bp = countBy_(prev.filter(function (x) { return boxKey(x); }), boxKey);
  const boxName = {};
  cur.concat(prev).forEach(function (x) { const k = boxKey(x); if (k && !boxName[k]) boxName[k] = x.box; });
  const boxTop = Object.keys(bc).sort(function (a, b) { return bc[b] - bc[a] || (a < b ? -1 : 1); }).slice(0, 12)
    .map(function (k) { return { name: boxName[k], cur: bc[k], prev: bp[k] || 0 }; });

  const levels = ['Escalado', 'Intermedio', 'RX', 'Master'].map(function (lv) {
    const a = ageStats_(cur.filter(function (x) { return level_(x.categoria) === lv; }));
    return { level: lv, mean: a.mean, n: a.n };
  }).filter(function (x) { return x.n; });

  const paceCur = pace_(cur, latest ? today : '');
  const pacePrev = pace_(prev, '');
  const elapsed = paceCur ? paceCur.cumulative.length - 1 : 0;

  return {
    edition: ed, previous: hasPrev ? prevEd : null, editions: editions, latest: latest,
    totals: {
      cur: cur.length, prev: prev.length,
      teamsCur: Object.keys(countBy_(cur, function (x) { return x.equipo; })).length,
      teamsPrev: Object.keys(countBy_(prev, function (x) { return x.equipo; })).length,
      repeat: repeat, repeatByEmail: byEmail, repeatByName: byName, newcomers: cur.length - repeat,
      repeatPct: pct_(repeat, cur.length), retention: hasPrev ? pct_(repeat, prev.length) : null,
      pairsTogether: pairsTogether, sameCategory: sameCategory, captainsRepeat: captains
    },
    categories: categories,
    moves: moves,
    transitions: ranked_(transitions, 0).map(function (t) { return { path: t.value, n: t.n }; }),
    sex: { cur: sexOf(cur), prev: sexOf(prev) },
    countries: { cur: countriesOf(cur), prev: countriesOf(prev) },
    ageBands: AGE_BANDS,
    age: {
      cur: ageStats_(cur), prev: ageStats_(prev),
      newcomers: ageStats_(cur.filter(function (x) { return !x.repeat; })),
      repeaters: ageStats_(cur.filter(function (x) { return x.repeat; })), byLevel: levels
    },
    boxes: {
      cur: Object.keys(bc).length, prev: Object.keys(bp).length,
      both: Object.keys(bc).filter(function (k) { return bp[k]; }).length,
      newBoxes: Object.keys(bc).filter(function (k) { return !bp[k]; }).length, top: boxTop
    },
    pace: {
      cur: paceCur, prev: pacePrev, elapsed: elapsed,
      prevAtSameDay: pacePrev ? pacePrev.cumulative[Math.min(elapsed, pacePrev.cumulative.length - 1)] : null
    }
  };
}

/* =====================================================================
   Pie de correo común e imágenes
   ===================================================================== */

function footer_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('FOOTER') || 'null') || { text: '', isHtml: false }; }
  catch (e) { return { text: '', isHtml: false }; }
}

function footerSave_(p) {
  const text = String(p.text || '');
  if (text.length > MAX_FOOTER) throw new Error('El pie de correo es demasiado largo.');
  const footer = { text: text, isHtml: !!p.isHtml, updated: new Date().toISOString() };
  PropertiesService.getScriptProperties().setProperty('FOOTER', JSON.stringify(footer));
  return { footer: footer };
}

function imageFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('IMAGE_FOLDER_ID');
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (e) {}
  }
  const folder = DriveApp.createFolder(IMAGE_FOLDER);
  props.setProperty('IMAGE_FOLDER_ID', folder.getId());
  return folder;
}

function imageUpload_(p) {
  const ext = IMAGE_TYPES[p.mime];
  if (!ext) throw new Error('Formato de imagen no admitido (usa JPG, PNG, GIF o WebP).');
  let bytes;
  try { bytes = Utilities.base64Decode(String(p.data || '')); } catch (e) { throw new Error('La imagen no es válida.'); }
  if (!bytes.length) throw new Error('La imagen está vacía.');
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error('La imagen pesa demasiado (máximo 3 MB).');
  const base = String(p.name || 'imagen').replace(/\.[^.]*$/, '').replace(/[^\w\- áéíóúñÁÉÍÓÚÑ]/g, '').trim().slice(0, 60) || 'imagen';
  const name = Utilities.formatDate(new Date(), TZ, 'yyyyMMdd-HHmmss') + ' ' + base + '.' + ext;
  const file = imageFolder_().createFile(Utilities.newBlob(bytes, p.mime, name));
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return { id: file.getId(), name: name, url: 'https://lh3.googleusercontent.com/d/' + file.getId() };
}

/* =====================================================================
   Envío paulatino (disparador cada 5 minutos)
   ===================================================================== */

function ensureTrigger_() {
  const exists = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'procesarCola'; });
  if (!exists) ScriptApp.newTrigger('procesarCola').timeBased().everyMinutes(TRIGGER_MINUTES).create();
}

function inWindow_(o) {
  const hour = Number(Utilities.formatDate(new Date(), TZ, 'H'));
  return hour >= o.windowStart && hour < o.windowEnd;
}

/** Correos a enviar en esta ejecución para repartir el cupo diario a lo largo de la franja. */
function perRun_(o) {
  const runs = Math.max(1, (o.windowEnd - o.windowStart) * 60 / TRIGGER_MINUTES);
  return Math.min(8, Math.max(1, Math.ceil(o.dailyCap / runs)));
}

function isQuotaError_(err) {
  return /too many times|quota|limit|l[ií]mite|rate|429|exceeded|superado/i.test(String(err && err.message || err));
}

/**
 * Ejecuta el disparador. No mantiene el bloqueo durante las esperas entre correos,
 * para que pausar o cancelar desde el Hub responda al momento; un indicador en
 * caché evita dos ejecuciones simultáneas.
 */
function procesarCola() {
  const cache = CacheService.getScriptCache();
  if (cache.get('running')) return;
  cache.put('running', '1', 360);
  try {
    runQueue_();
  } finally {
    cache.remove('running');
  }
}

/** Ejecuta fn con el bloqueo del script tomado durante poco tiempo. */
function locked_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return fn(); } finally { lock.releaseLock(); }
}

/** Actualiza la campaña releyendo su estado actual (puede haber cambiado desde el Hub). */
function updateCampaign_(ss, id, change) {
  return locked_(function () {
    const c = findCampaign_(ss, id);
    change(c);
    saveCampaign_(ss, c);
    return c;
  });
}

function runQueue_() {
  const started = Date.now();
  const ss = spreadsheet_();
  const c = campaigns_(ss).filter(function (x) { return x.estado === 'enviando'; })[0];
  if (!c) return;
  const o = cleanOptions_(JSON.parse(c.opciones || '{}'));
  if (!inWindow_(o) || quotaBlocked_()) return;
  let budget = Math.min(perRun_(o), o.dailyCap - sentToday_());
  if (o.engine === 'gmailapp') budget = Math.min(budget, MailApp.getRemainingDailyQuota());
  if (budget <= 0) {
    updateCampaign_(ss, c.id, function (x) {
      x.nota = 'Límite diario alcanzado: continúa mañana a partir de las ' + o.windowStart + ':00.';
    });
    return;
  }
  const queue = ss.getSheetByName('Cola');
  const values = queue.getDataRange().getValues();
  const pending = [];
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][0]) === String(c.id) && values[i][4] === 'pendiente') pending.push(i);
  }
  if (!pending.length) {
    updateCampaign_(ss, c.id, function (x) {
      if (x.estado === 'enviando') { x.estado = 'completada'; x.nota = 'Campaña terminada.'; }
    });
    return;
  }
  const template = { subject: c.asunto, text: c.texto, html: c.html };
  let sent = 0;
  let failed = 0;
  let note = '';
  for (let k = 0; k < pending.length && sent < budget; k++) {
    if (k > 0) {
      const wait = 1000 * (o.minDelay + Math.random() * (o.maxDelay - o.minDelay));
      if (Date.now() - started + wait > MAX_RUN_MS) break;
      Utilities.sleep(wait);
    }
    // Atiende pausas o cancelaciones hechas desde el Hub.
    if (findCampaign_(ss, c.id).estado !== 'enviando') break;
    const i = pending[k];
    const row = values[i];
    if (queue.getRange(i + 1, 5).getValue() !== 'pendiente') continue;
    let vars = {};
    try { vars = JSON.parse(row[3] || '{}'); } catch (e) {}
    const msg = build_(template, vars);
    try {
      send_(o.engine, row[2], msg.subject, msg.text, msg.html, c.remitente);
      locked_(function () { queue.getRange(i + 1, 5, 1, 4).setValues([['enviado', Number(row[5]) + 1, new Date().toISOString(), '']]); });
      sent++;
      addSentToday_(1);
    } catch (err) {
      if (isQuotaError_(err)) {
        blockToday_();
        note = 'Google ha limitado los envíos de hoy: continúa mañana. (' + String(err.message || err).slice(0, 150) + ')';
        break;
      }
      const attempts = Number(row[5]) + 1;
      const final = attempts >= MAX_ATTEMPTS;
      locked_(function () {
        queue.getRange(i + 1, 5, 1, 4).setValues([[final ? 'fallido' : 'pendiente', attempts, new Date().toISOString(),
          String(err && err.message || err).slice(0, 300)]]);
      });
      if (final) failed++;
    }
  }
  updateCampaign_(ss, c.id, function (x) {
    x.enviados = Number(x.enviados) + sent;
    x.fallidos = Number(x.fallidos) + failed;
    if (sent) x.ultimoEnvio = new Date().toISOString();
    x.nota = note;
  });
}

/* =====================================================================
   Composición y envío
   ===================================================================== */

function escapeHtml_(s) {
  return String(s).replace(/[&<>"']/g, function (ch) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
  });
}

function fill_(template, vars, escape) {
  return String(template || '').replace(/\{\{\s*([^{}]+?)\s*\}\}/g, function (all, key) {
    if (!Object.prototype.hasOwnProperty.call(vars, key)) return '';
    return escape ? escapeHtml_(vars[key]) : String(vars[key]);
  });
}

function build_(t, vars) {
  return {
    subject: fill_(t.subject, vars, false).replace(/[\r\n]+/g, ' ').trim(),
    text: fill_(t.text, vars, false),
    html: t.html ? fill_(t.html, vars, true) : ''
  };
}

function send_(engine, to, subject, text, html, fromName) {
  if (engine === 'gmailapi') return sendApi_(to, subject, text, html, fromName);
  const options = { from: ALIAS, name: fromName, replyTo: ALIAS };
  if (html) options.htmlBody = html;
  GmailApp.sendEmail(to, subject, text, options);
}

function b64Lines_(s) {
  return Utilities.base64Encode(s, Utilities.Charset.UTF_8).replace(/.{76}/g, '$&\r\n');
}

function encodeWord_(s) { return '=?UTF-8?B?' + Utilities.base64Encode(s, Utilities.Charset.UTF_8) + '?='; }

function sendApi_(to, subject, text, html, fromName) {
  const boundary = 'ssg_' + Utilities.getUuid().replace(/-/g, '');
  const headers = [
    'From: ' + encodeWord_(fromName) + ' <' + ALIAS + '>',
    'To: ' + to,
    'Reply-To: ' + ALIAS,
    'Subject: ' + encodeWord_(subject),
    'List-Unsubscribe: <mailto:' + ALIAS + '?subject=BAJA>',
    'MIME-Version: 1.0'
  ];
  let body;
  if (html) {
    headers.push('Content-Type: multipart/alternative; boundary="' + boundary + '"');
    body = ['--' + boundary, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64Lines_(text),
      '--' + boundary, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64Lines_(html),
      '--' + boundary + '--', ''].join('\r\n');
  } else {
    headers.push('Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64');
    body = b64Lines_(text);
  }
  const raw = Utilities.base64EncodeWebSafe(headers.join('\r\n') + '\r\n\r\n' + body, Utilities.Charset.UTF_8);
  Gmail.Users.Messages.send({ raw: raw }, 'me');
}
