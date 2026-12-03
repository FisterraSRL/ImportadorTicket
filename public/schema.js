const fields = [
  { key: 'Fecha', type: 'date', required: true },
  { key: 'OrganizacionCodigo', type: 'code', required: true },
  { key: 'ContactoCodigo', type: 'code', required: true },
  { key: 'USR_Titulo', type: 'text', required: true },
  { key: 'Descripcion', type: 'text', required: true },
  { key: 'OriginacionID', type: 'code', required: true },
  { key: 'Prioridad', type: 'integer', required: true },
  { key: 'ProductoID', type: 'code', required: true },
  { key: 'Cantidad', type: 'number', required: true },
  { key: 'TransaccionSubtipoCodigo', type: 'code', fallback: 'ticket2026' },
  { key: 'TransaccionTipoCodigo', type: 'code', fallback: 'CASOTEAMPLACE' },
  { key: 'EstadoCodigo', type: 'code', fallback: 'ACTIVA' },
  { key: 'BPMProcesoCodigo', type: 'code', fallback: 'ticket2026' },
  { key: 'EstadoFirma', type: 'integer', fallback: 1 },
  { key: 'FechaFinalizacionCaso', type: 'date', fallback: null },
  { key: 'FechaUltimaActividad', type: 'date', fallback: null },
  { key: 'FechaFin', type: 'date', fallback: null },
  { key: 'USR_Diagnostico', type: 'text', fallback: '' },
  { key: 'USR_NumeroCasoFinneg', type: 'text', fallback: '' },
  { key: 'USR_EstadoCaso', type: 'integer', fallback: null },
  { key: 'USR_HoraFinTarea', type: 'text', fallback: '' },
  { key: 'USR_Tarea', type: 'text', fallback: '' },
  { key: 'Evaluacion', type: 'integer', fallback: null },
  { key: 'USR_CantidadHoras', type: 'text', fallback: '' },
  { key: 'ProxPaso', type: 'integer', fallback: null },
  { key: 'USR_FechaFinTarea', type: 'date', fallback: null },
  { key: 'PersonaCodigo', type: 'code' },
  { key: 'IdentificacionExterna', type: 'text' },
  { key: 'Nombre', type: 'text' },
  { key: 'DataXML', type: 'text' },
];

const maxTickets = 200;
const ownerField = { key: 'PropietarioCodigo', type: 'owner-code', required: true };
const internalCode = /^[\p{L}\p{N}_.-]{1,80}$/u;
const ownerEmail = /^[a-z0-9_.+%-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;

function normalizeDate(value, date1904 = false) {
  let iso = String(value);
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < 0 || value > 2958465 || (!date1904 && value === 60)) return null;
    const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, value < 60 ? 31 : 30);
    iso = new Date(epoch + value * 86400000).toISOString().slice(0, 10);
  } else {
    const local = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(iso);
    if (local) iso = `${local[3]}-${local[2].padStart(2, '0')}-${local[1].padStart(2, '0')}`;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(iso) ? iso : null;
}

function normalizeValue(field, raw, date1904) {
  const value = typeof raw === 'string' ? raw.trim() : raw;
  if (value == null || value === '') {
    if (field.required) throw new Error(`Falta ${field.key}.`);
    return field.fallback;
  }
  if (field.type === 'date') {
    const iso = normalizeDate(value, date1904);
    if (iso) return iso;
    throw new Error(`${field.key} debe ser una fecha válida.`);
  }
  if (field.type === 'integer' || field.type === 'number') {
    const number = typeof value === 'number' ? value : /^[+-]?\d+(?:[.,]\d+)?$/.test(value) ? Number(value.replace(',', '.')) : NaN;
    if (Number.isFinite(number) && (field.type === 'number' || Number.isSafeInteger(number))) return number;
    throw new Error(`${field.key} debe ser ${field.type === 'integer' ? 'un número entero' : 'un número'}.`);
  }
  if (field.type === 'code' || field.type === 'owner-code') {
    const code = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
    if (typeof code === 'string' && (internalCode.test(code) || (field.type === 'owner-code' && code.length <= 254 && ownerEmail.test(code)))) return code;
    throw new Error(`${field.key} debe contener un código interno de Finnegans.`);
  }
  if ((typeof value === 'string' || typeof value === 'number') && String(value).length <= 12000) return String(value);
  throw new Error(`${field.key} debe ser texto de hasta 12.000 caracteres.`);
}

function buildTicket(values, owner, company, date1904 = false) {
  const ticket = {
    PropietarioCodigo: normalizeValue(ownerField, owner),
    EmpresaCodigo: normalizeValue({ key: 'EmpresaCodigo', type: 'code', required: true }, company),
  };
  const items = {};
  for (const field of fields) {
    const value = normalizeValue(field, values[field.key], date1904);
    if (value === undefined) continue;
    const target = field.key === 'ProductoID' || field.key === 'Cantidad' ? items : ticket;
    target[field.key] = value;
  }
  if (ticket.TransaccionTipoCodigo !== 'CASOTEAMPLACE') throw new Error('TransaccionTipoCodigo debe ser CASOTEAMPLACE.');
  ticket.ProductosItems = [items];
  return ticket;
}
