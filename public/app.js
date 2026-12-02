const $ = (id) => document.getElementById(id);
const form = $('import-form');
const settings = $('file-settings');
const review = $('review');
const send = $('send');
const manualCode = ':manual:';
const ownerCatalog = { id: 'owner', single: 'propietario', plural: 'propietarios', prompt: 'Elegí un propietario', route: '/api/owners' };
const companyCatalog = { id: 'company', single: 'empresa', plural: 'empresas', prompt: 'Elegí una empresa', route: '/api/companies' };
const catalogs = [ownerCatalog, companyCatalog];
for (const catalog of catalogs) {
  catalog.select = $(catalog.id);
  catalog.search = $(`${catalog.id}-search`);
  catalog.code = $(`${catalog.id}-code`);
  catalog.retry = $(`retry-${catalog.id}`);
  catalog.options = [];
  catalog.loading = true;
}
const started = new Set();
let pending;
let sending = false;

function message(id, text, error = false) {
  $(id).textContent = text;
  $(id).dataset.tone = error ? 'error' : '';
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
  return catalog.select.value === manualCode ? catalog.code.value.trim() : catalog.select.value;
}

function showOptions(catalog, selected = catalog.select.value) {
  const query = searchable(catalog.search.value.trim());
  const matches = catalog.options.filter((item) => item.search.includes(query));
  const choices = matches.some((item) => item.code === selected) ? matches : [
    ...catalog.options.filter((item) => item.code === selected), ...matches,
  ];
  catalog.select.replaceChildren(new Option(catalog.prompt, ''), ...choices.map((item) => new Option(item.label, item.code)));
  catalog.select.value = selected;
  const count = matches.length === 1 ? catalog.single : catalog.plural;
  message(`${catalog.id}-status`, matches.length === 0 ? `No hay ${catalog.plural} que coincidan con la búsqueda.` : `${matches.length.toLocaleString('es-AR')} ${count} de Finnegans.`);
}

async function loadCatalog(catalog) {
  catalog.loading = true;
  catalog.retry.hidden = true;
  $('review-excel').disabled = true;
  const statusId = `${catalog.id}-status`;
  const manual = $(`manual-${catalog.id}`);
  message(statusId, `Consultando ${catalog.plural} en Finnegans…`);
  try {
    const response = await fetch(catalog.route);
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.message || `No se pudo cargar el catálogo de ${catalog.plural}.`);
    if (!result.options.length) throw new Error(`Finnegans no devolvió ${catalog.plural} para seleccionar.`);
    catalog.options = result.options.map(({ code, name }) => {
      const label = name && name !== code ? `${name} (${code})` : code;
      return { code, label, search: searchable(label) };
    });
    const previous = selectedCode(catalog);
    const selected = catalog.options.some((item) => item.code === previous) ? previous : '';
    showOptions(catalog, selected);
    manual.hidden = true;
    catalog.code.required = false;
    if (previous !== selected) resetReview();
    catalog.search.disabled = false;
  } catch (error) {
    catalog.select.replaceChildren(new Option('Ingreso manual de código', manualCode));
    catalog.select.value = manualCode;
    manual.hidden = false;
    catalog.code.required = true;
    message(statusId, `${error.message} Podés ingresar el código de ${catalog.single}.`, true);
    catalog.retry.hidden = false;
  } finally {
    catalog.loading = false;
    catalog.select.disabled = false;
    $('review-excel').disabled = catalogs.some((item) => item.loading);
  }
}

for (const catalog of catalogs) {
  catalog.search.addEventListener('input', (event) => {
    event.stopPropagation();
    showOptions(catalog);
  });
  catalog.retry.addEventListener('click', () => loadCatalog(catalog));
  loadCatalog(catalog);
}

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
  const keys = new Map(fields.map((field) => [field.key.toLowerCase(), field.key]));
  for (const cell of elements(header, 'c')) {
    const key = keys.get(String(cellValue(cell, shared) ?? '').trim().toLowerCase());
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

function renderTickets(records) {
  const rows = records.map((item) => {
    const tr = document.createElement('tr');
    const { ticket } = item;
    const values = [item.row, ticket.USR_Titulo, ticket.OrganizacionCodigo, ticket.ProductosItems[0].ProductoID, ticket.ProductosItems[0].Cantidad, item.status];
    item.statusCell = document.createElement('td');
    values.forEach((value, i) => {
      const td = i === values.length - 1 ? item.statusCell : document.createElement('td');
      td.textContent = value;
      tr.append(td);
    });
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
    const ownerCode = normalizeValue({ key: 'PropietarioCodigo', type: 'code', required: true }, selectedCode(ownerCatalog));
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

function status(item, label, error = false) {
  item.status = label;
  item.statusCell.textContent = label;
  item.statusCell.dataset.tone = error ? 'error' : '';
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
  try {
    for (const item of batch.tickets) {
      status(item, 'Enviando');
      message('send-message', `Enviando ${sent + 1} de ${batch.tickets.length}…`);
      try {
        const response = await fetch('/api/tickets', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(item.ticket),
        });
        const result = await response.json();
        if (!response.ok || !result.ok) {
          status(item, result.state === 'rejected' ? 'Rechazado' : result.state === 'not_sent' ? 'Sin enviar' : 'Sin confirmar', true);
          throw new Error(result.message || 'No se pudo confirmar la respuesta de Finnegans.');
        }
        item.reference = result.reference;
        status(item, result.reference ? `Aceptado · ${result.reference}` : 'Aceptado');
        sent++;
      } catch (error) {
        if (item.status === 'Enviando') status(item, 'Sin confirmar', true);
        item.detail = error.message;
        throw new Error(`Fila ${item.row}. ${error.message}`);
      }
    }
    message('send-message', `Finnegans aceptó ${sent} de ${batch.tickets.length} tickets.`);
  } catch (error) {
    message('send-message', `Envío detenido. ${sent} de ${batch.tickets.length} aceptados. ${error.message}`, true);
  } finally {
    sending = false;
    settings.disabled = false;
    $('report').hidden = false;
  }
});

$('report').addEventListener('click', () => {
  if (!pending) return;
  const { owner, company, filename, tickets } = pending;
  const result = { owner, company, filename, tickets: tickets.map(({ row, status, reference, detail }) => ({ row, status, reference, detail })) };
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' }));
  link.download = 'resultado-finnegans.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});
