const $ = (id) => document.getElementById(id);
const form = $('import-form');
const settings = $('file-settings');
const review = $('review');
const send = $('send');
const requiresFinnegansFrame = document.body.hasAttribute('data-finnegans-frame');
const accessKey = requiresFinnegansFrame ? getFrameAccessKey() : null;
for (const [field, value] of Object.entries(transactionCodes)) $(field).value = value;
const ownerCatalog = { id: 'owner', single: 'propietario', plural: 'propietarios', route: '/api/owners' };
const companyCatalog = { id: 'company', single: 'empresa', plural: 'empresas', route: '/api/companies' };
const catalogs = [ownerCatalog, companyCatalog];
for (const catalog of catalogs) {
  catalog.input = $(catalog.id);
  catalog.list = $(`${catalog.id}-options`);
  catalog.retry = $(`retry-${catalog.id}`);
  catalog.options = [];
  catalog.matches = [];
  catalog.active = -1;
  catalog.loading = true;
}
const started = new Set();
let pending;
let sending = false;

function message(id, text, error = false) {
  $(id).textContent = text;
  $(id).dataset.tone = error ? 'error' : '';
}

function apiFetch(path, options = {}) {
  const headers = new Headers(options.headers);
  if (accessKey) headers.set('Authorization', `Bearer ${accessKey}`);
  return fetch(path, { ...options, headers });
}

function getFrameAccessKey() {
  const key = new URLSearchParams(window.location.hash.slice(1)).get('access');
  return window.parent !== window && /^[A-Za-z0-9_-]{24,128}$/.test(key ?? '') ? key : null;
}

async function initializeCatalogs() {
  if (requiresFinnegansFrame) {
    settings.disabled = true;
    if (!accessKey) {
      message('frame-status', 'Abrí el importador desde el menú de Finnegans.');
      return;
    }
    message('frame-status', 'Validando el acceso desde Finnegans…');
    try {
      const response = await apiFetch('/api/access');
      if (!response.ok) throw new Error((await response.json()).message || 'No se pudo habilitar el importador.');
    } catch (error) {
      message('frame-status', error.message, true);
      return;
    }
    settings.disabled = false;
    message('frame-status', '');
  }
  for (const catalog of catalogs) loadCatalog(catalog);
}

function resetReview() {
  pending = null;
  review.hidden = true;
  $('validation-errors').hidden = true;
  message('review-message', '');
}

settings.addEventListener('input', resetReview);
window.addEventListener('beforeunload', (event) => { if (sending) event.preventDefault(); });

function searchable(value) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function selectedCode(catalog) {
  return catalog.manual ? catalog.input.value.trim() : catalog.selected?.code;
}

function validateChoice(catalog) {
  const needsChoice = !catalog.manual && !catalog.selected && catalog.input.value.trim();
  catalog.input.setCustomValidity(needsChoice ? 'Elegí una opción de la lista.' : '');
}

function catalogCount(catalog, length) {
  return `${length.toLocaleString('es-AR')} ${length === 1 ? catalog.single : catalog.plural} de Finnegans.`;
}

function closeOptions(catalog) {
  catalog.active = -1;
  catalog.list.hidden = true;
  catalog.input.setAttribute('aria-expanded', 'false');
  catalog.input.removeAttribute('aria-activedescendant');
  if (!catalog.manual && !catalog.loading) message(`${catalog.id}-status`, catalogCount(catalog, catalog.options.length));
}

function highlightOption(catalog, index, scroll = false) {
  catalog.list.children[catalog.active]?.removeAttribute('data-active');
  catalog.active = index;
  const option = catalog.list.children[index];
  option.setAttribute('data-active', '');
  catalog.input.setAttribute('aria-activedescendant', option.id);
  if (scroll) option.scrollIntoView({ block: 'nearest' });
}

function showOptions(catalog) {
  if (catalog.manual || catalog.loading) return;
  const query = catalog.selected ? '' : searchable(catalog.input.value.trim());
  catalog.matches = catalog.options.filter((item) => item.search.includes(query));
  catalog.active = -1;
  catalog.input.removeAttribute('aria-activedescendant');
  const items = catalog.matches.map((item, i) => {
    const option = document.createElement('li');
    option.id = `${catalog.id}-option-${i}`;
    option.dataset.index = i;
    option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', String(item === catalog.selected));
    option.textContent = item.label;
    return option;
  });
  if (!items.length) {
    const empty = document.createElement('li');
    empty.setAttribute('role', 'presentation');
    empty.textContent = 'Sin coincidencias';
    items.push(empty);
  }
  catalog.list.replaceChildren(...items);
  catalog.list.scrollTop = 0;
  catalog.list.hidden = false;
  catalog.input.setAttribute('aria-expanded', 'true');
  const length = catalog.matches.length;
  message(`${catalog.id}-status`, length ? catalogCount(catalog, length) : `No hay ${catalog.plural} que coincidan con la búsqueda.`);
  if (query && length === 1) highlightOption(catalog, 0);
}

function chooseOption(catalog, index) {
  const option = catalog.matches[index];
  if (!option) return;
  const changed = selectedCode(catalog) !== option.code;
  catalog.selected = option;
  catalog.input.value = option.label;
  validateChoice(catalog);
  closeOptions(catalog);
  if (changed) resetReview();
}

async function loadCatalog(catalog) {
  catalog.loading = true;
  catalog.input.disabled = true;
  catalog.retry.hidden = true;
  $('review-excel').disabled = true;
  const statusId = `${catalog.id}-status`;
  message(statusId, `Consultando ${catalog.plural} en Finnegans…`);
  const previous = selectedCode(catalog);
  try {
    const response = await apiFetch(catalog.route);
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.message || `No se pudo cargar el catálogo de ${catalog.plural}.`);
    if (!result.options.length) throw new Error(`Finnegans no devolvió ${catalog.plural} para seleccionar.`);
    catalog.options = result.options.map(({ code, name, alias }) => {
      const label = name && name !== code ? `${name} (${code})` : code;
      return { code, label, search: searchable(alias ? `${label} ${alias}` : label) };
    });
    catalog.manual = false;
    catalog.selected = catalog.options.find((item) => item.code === previous);
    if (catalog.selected) catalog.input.value = catalog.selected.label;
    if (previous !== selectedCode(catalog)) resetReview();
    catalog.input.placeholder = 'Buscá por nombre o código';
    catalog.input.setAttribute('aria-autocomplete', 'list');
    message(statusId, catalogCount(catalog, catalog.options.length));
  } catch (error) {
    catalog.manual = true;
    catalog.selected = undefined;
    catalog.input.value = previous ?? '';
    catalog.input.placeholder = 'Ingresá el código';
    catalog.input.setAttribute('aria-autocomplete', 'none');
    closeOptions(catalog);
    message(statusId, `${error.message} Ingresá el código en este campo.`, true);
    catalog.retry.hidden = false;
  } finally {
    catalog.loading = false;
    catalog.input.disabled = false;
    validateChoice(catalog);
    $('review-excel').disabled = catalogs.some((item) => item.loading);
  }
}

for (const catalog of catalogs) {
  catalog.input.addEventListener('focus', () => {
    if (catalog.selected) catalog.input.select();
    showOptions(catalog);
  });
  catalog.input.addEventListener('click', () => { if (catalog.list.hidden) showOptions(catalog); });
  catalog.input.addEventListener('input', () => {
    catalog.selected = undefined;
    validateChoice(catalog);
    showOptions(catalog);
  });
  catalog.input.addEventListener('blur', () => closeOptions(catalog));
  catalog.input.addEventListener('keydown', (event) => {
    if (catalog.manual || catalog.loading || event.isComposing) return;
    if (event.key === 'Escape' && !catalog.list.hidden) {
      event.preventDefault();
      closeOptions(catalog);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (catalog.list.hidden) showOptions(catalog);
      const length = catalog.matches.length;
      if (!length) return;
      const down = event.key === 'ArrowDown';
      const index = catalog.active < 0 ? (down ? 0 : length - 1) : (catalog.active + (down ? 1 : -1) + length) % length;
      highlightOption(catalog, index, true);
    } else if (event.key === 'Enter' && !catalog.list.hidden) {
      event.preventDefault();
      chooseOption(catalog, catalog.active);
    }
  });
  catalog.list.addEventListener('mousedown', (event) => event.preventDefault());
  catalog.list.addEventListener('click', (event) => {
    const option = event.target.closest('[data-index]');
    if (option) chooseOption(catalog, Number(option.dataset.index));
  });
  catalog.retry.addEventListener('click', () => loadCatalog(catalog));
}

initializeCatalogs();

function elements(element, tag) {
  return [...element.getElementsByTagNameNS('*', tag)];
}

async function xml(zip, path, optional = false) {
  const entry = zip.file(path);
  if (!entry && optional) return null;
  if (!entry) throw new Error('El archivo no contiene un libro Excel válido.');
  const text = await entry.async('string');
  if (text.length > 12_000_000 || /<!DOCTYPE/i.test(text)) throw new Error('El contenido del Excel excede el tamaño admitido.');
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (elements(doc, 'parsererror').length) throw new Error('No se pudo leer el contenido del Excel.');
  return doc;
}

function strings(element) {
  return elements(element, 't').filter((node) => node.parentElement?.localName !== 'rPh').map((node) => node.textContent).join('');
}

function cellValue(cell, shared) {
  const type = cell.getAttribute('t');
  const raw = elements(cell, 'v')[0]?.textContent;
  if (type === 'inlineStr') return strings(cell);
  if (type === 'e' || (raw == null && elements(cell, 'f').length)) throw new Error('Hay una fórmula sin un valor válido. Reemplazala por su valor.');
  if (raw == null || raw === '') return null;
  if (type === 's') {
    const result = shared[Number(raw)];
    if (result === undefined) throw new Error('No se pudo leer el texto de una celda.');
    return result;
  }
  if (type === 'd') return raw.replace(/T00:00:00(?:\.0+)?Z?$/, '');
  if (type === 'b') return raw === '1';
  return type == null || type === 'n' ? Number(raw) : raw;
}

async function readWorkbook(bytes, owner, company) {
  let zip;
  try { zip = await JSZip.loadAsync(bytes); }
  catch { throw new Error('No se pudo abrir el archivo. Guardalo como .xlsx y volvé a intentarlo.'); }
  const [book, rels, text] = await Promise.all([
    xml(zip, 'xl/workbook.xml'), xml(zip, 'xl/_rels/workbook.xml.rels'), xml(zip, 'xl/sharedStrings.xml', true),
  ]);
  const sheet = elements(book, 'sheet').find((node) => node.getAttribute('name') === 'Tickets');
  if (!sheet) throw new Error('No se encontró la hoja Tickets. Usá la plantilla de esta página.');
  const relationId = [...sheet.attributes].find((attr) => attr.localName === 'id')?.value;
  const rel = elements(rels, 'Relationship').find((node) => node.getAttribute('Id') === relationId);
  const target = rel?.getAttribute('Target');
  if (!target || rel.getAttribute('TargetMode') === 'External') throw new Error('No se encontró el contenido de la hoja Tickets.');
  const path = new URL(target, 'https://workbook.invalid/xl/workbook.xml').pathname.slice(1);
  const worksheet = await xml(zip, path);
  const date1904 = ['1', 'true'].includes(elements(book, 'workbookPr')[0]?.getAttribute('date1904'));
  const shared = text ? elements(text, 'si').map(strings) : [];
  const allRows = elements(worksheet, 'row');
  const header = allRows.find((row) => row.getAttribute('r') === '5');
  if (!header) throw new Error('No se encontraron los encabezados en la fila 5.');

  const columns = new Map();
  const headerKey = (value) => searchable(String(value ?? '')).replace(/\s/g, '');
  const keys = new Map(fields.map((field) => [headerKey(field.key), field.key]));
  for (const { key, header } of ticketColumns) keys.set(headerKey(header), key);
  for (const cell of elements(header, 'c')) {
    const key = keys.get(headerKey(cellValue(cell, shared)));
    if (!key) continue;
    if ([...columns.values()].includes(key)) throw new Error(`El encabezado ${key} aparece más de una vez.`);
    columns.set(cell.getAttribute('r').match(/^[A-Z]+/)?.[0], key);
  }
  const missing = fields.filter((field) => field.required && ![...columns.values()].includes(field.key));
  if (missing.length) throw new Error(`Faltan columnas en la plantilla: ${missing.map((field) => field.key).join(', ')}.`);

  const tickets = [];
  const errors = [];
  const references = new Set();
  let filled = 0;
  for (const row of allRows) {
    const number = Number(row.getAttribute('r'));
    if (number <= 5) continue;
    try {
      const values = {};
      for (const cell of elements(row, 'c')) {
        const key = columns.get(cell.getAttribute('r')?.match(/^[A-Z]+/)?.[0]);
        if (key) values[key] = cellValue(cell, shared);
      }
      if (Object.values(values).every((v) => v == null || String(v).trim() === '')) continue;
      if (++filled > maxTickets) throw new Error(`El archivo supera los ${maxTickets} tickets por lote.`);
      const ticket = buildTicket(values, owner, company, date1904);
      if (ticket.IdentificacionExterna) {
        if (references.has(ticket.IdentificacionExterna)) throw new Error('IdentificacionExterna está repetida en este Excel.');
        references.add(ticket.IdentificacionExterna);
      }
      tickets.push({ row: number, ticket, status: 'Pendiente' });
    } catch (error) {
      errors.push(`Fila ${number}. ${error.message}`);
      if (errors.length >= 20 || filled > maxTickets) break;
    }
  }
  return { tickets, errors };
}

function openTicketDialog(title, data, description = '') {
  $('ticket-dialog-title').textContent = title;
  const note = $('ticket-dialog-message');
  note.textContent = description;
  note.hidden = !description;
  const content = $('ticket-dialog-content');
  content.textContent = data ? JSON.stringify(data, null, 2) : '';
  content.hidden = !data;
  content.scrollTop = 0;
  $('ticket-dialog').showModal();
}

function ticketAction(label, row, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'button secondary ticket-action';
  button.textContent = label;
  button.setAttribute('aria-label', `${label} de la fila ${row}`);
  button.setAttribute('aria-haspopup', 'dialog');
  button.addEventListener('click', onClick);
  return button;
}

function renderTickets(records) {
  const rows = records.map((item) => {
    const tr = document.createElement('tr');
    const { ticket } = item;
    const values = [item.row, ticket.USR_Titulo, ticket.OrganizacionCodigo, ticket.ProductosItems[0].ProductoID, ticket.ProductosItems[0].Cantidad];
    for (const value of values) {
      const td = document.createElement('td');
      td.textContent = value;
      tr.append(td);
    }
    const result = document.createElement('td');
    item.statusCell = document.createElement('span');
    item.statusCell.className = 'ticket-status';
    result.append(item.statusCell);

    const actions = document.createElement('td');
    const buttons = document.createElement('div');
    buttons.className = 'ticket-actions';
    const jsonButton = ticketAction('Ver JSON', item.row, () => openTicketDialog(`JSON de la fila ${item.row}`, ticket));
    item.errorButton = ticketAction('Ver error', item.row, () => {
      openTicketDialog(`Error de la fila ${item.row}`, item.response, item.detail);
    });
    item.errorButton.classList.add('error-action');
    buttons.append(jsonButton, item.errorButton);
    actions.append(buttons);
    tr.append(result, actions);
    status(item, item.status);
    return tr;
  });
  $('rows').replaceChildren(...rows);
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const file = $('file').files[0];
  resetReview();
  message('review-message', 'Leyendo el Excel…');
  settings.disabled = true;
  try {
    if (!file?.name.toLowerCase().endsWith('.xlsx') || file.size > 5_000_000) throw new Error('Elegí un archivo .xlsx de hasta 5 MB.');
    const ownerCode = normalizeValue(ownerField, selectedCode(ownerCatalog));
    const company = normalizeValue({ key: 'EmpresaCodigo', type: 'code', required: true }, selectedCode(companyCatalog));
    const bytes = await file.arrayBuffer();
    const { tickets, errors } = await readWorkbook(bytes, ownerCode, company);
    if (errors.length) {
      const list = $('validation-errors');
      list.replaceChildren(...errors.map((error) => {
        const li = document.createElement('li');
        li.textContent = error;
        return li;
      }));
      list.hidden = false;
      message('review-message', 'Corregí las filas indicadas y volvé a cargar el archivo.', true);
      return;
    }
    if (!tickets.length) throw new Error('El Excel no contiene tickets para enviar.');
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const key = `${ownerCode}/${company}/${[...new Uint8Array(digest)].join('.')}`;
    pending = { owner: ownerCode, company, filename: file.name, tickets, key };
    renderTickets(tickets);
    $('summary').textContent = `${tickets.length} ${tickets.length === 1 ? 'ticket' : 'tickets'} · Propietario ${ownerCode} · Empresa ${company}`;
    send.disabled = started.has(key);
    message('send-message', send.disabled ? 'Ya se inició un envío para este archivo y destino en esta pestaña. Revisá el resultado antes de volver a importar.' : '', send.disabled);
    $('report').hidden = true;
    review.hidden = false;
    message('review-message', 'Excel validado. Revisá la vista previa.');
  } catch (error) { message('review-message', error.message, true); }
  finally { settings.disabled = false; }
});

function status(item, label) {
  item.status = label;
  item.statusCell.textContent = label;
  item.statusCell.dataset.status = label.toLowerCase();
  item.errorButton.hidden = label !== 'Error';
}

function recordTicketResponse(item, result, httpStatus) {
  item.response = result.finnegans
    ? { origen: 'Finnegans', ...result.finnegans, estado: result.state }
    : { origen: 'Importador', httpStatus, estado: result.state, mensaje: result.message || 'Finnegans no devolvió una respuesta.' };
}

send.addEventListener('click', async () => {
  if (!pending || sending || started.has(pending.key)) return;
  const batch = pending;
  if (!window.confirm(`¿Enviar ${batch.tickets.length} ticket(s) a la empresa ${batch.company} en Finnegans?`)) return;
  sending = true;
  settings.disabled = true;
  send.disabled = true;
  started.add(batch.key);
  let sent = 0;
  let sendingRow;
  try {
    for (const item of batch.tickets) {
      sendingRow = item.row;
      message('send-message', `Enviando ${sent + 1} de ${batch.tickets.length}…`);
      try {
        const response = await apiFetch('/api/tickets', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(item.ticket),
        });
        let result;
        try { result = await response.json(); }
        catch {
          result = { state: 'uncertain', message: 'El importador no pudo leer la respuesta del servidor.' };
        }
        recordTicketResponse(item, result, response.status);
        if (!response.ok || !result.ok) {
          throw new Error(result.message || 'No se pudo confirmar la respuesta de Finnegans.');
        }
        item.reference = result.reference;
        status(item, 'Enviado');
        sent++;
      } catch (error) {
        item.detail = error.message;
        if (!item.response) recordTicketResponse(item, { state: 'uncertain', message: error.message });
        status(item, 'Error');
        throw error;
      }
    }
    message('send-message', `Finnegans aceptó ${sent} de ${batch.tickets.length} tickets.`);
  } catch {
    message('send-message', `Envío detenido en la fila ${sendingRow}. ${sent} de ${batch.tickets.length} enviados.`, true);
  } finally {
    sending = false;
    settings.disabled = false;
    $('report').hidden = false;
  }
});

$('report').addEventListener('click', () => {
  if (!pending) return;
  const { owner, company, filename, tickets } = pending;
  const result = { owner, company, filename, tickets: tickets.map(({ row, status, reference, detail, response }) => ({ row, status, reference, detail, response })) };
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' }));
  link.download = 'resultado-finnegans.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});
