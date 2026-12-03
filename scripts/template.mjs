import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { Workbook, SpreadsheetFile } from '@oai/artifact-tool';

const [source, destination, previews] = process.argv.slice(2);
const { fields, maxTickets } = vm.runInNewContext(`${await fs.readFile(source, 'utf8')}\n({ fields, maxTickets })`);
const workbook = Workbook.create();
const tickets = workbook.worksheets.add('Tickets');
const guide = workbook.worksheets.add('Campos');
const types = { code: 'Código', text: 'Texto', date: 'Fecha', integer: 'Entero', number: 'Número' };
const blue = '#254B67';
const green = '#32705B';
const letters = (i) => i < 26 ? String.fromCharCode(65 + i) : `A${String.fromCharCode(65 + i - 26)}`;

function layout(sheet, area, title, note, bottom) {
  sheet.showGridLines = false;
  sheet.getRange(area).format.font.name = 'Arial';
  sheet.getRange(area).format.font.size = 10;
  sheet.getRange(area).format.font.color = '#173249';
  sheet.getRange(area).format.verticalAlignment = 'center';
  sheet.getRange('A2').values = [[title]];
  sheet.getRange('A2').format.font.size = 16;
  sheet.getRange('A2').format.font.bold = true;
  sheet.getRange('A2').format.rowHeight = 28;
  sheet.getRange('A3').values = [[note]];
  sheet.getRange('A3').format.rowHeight = 20;
  sheet.getRange('A4').values = [[bottom]];
  sheet.getRange('A4').format.font.italic = true;
  sheet.getRange('A4').format.rowHeight = 20;
}

function headers(sheet, range, values, color) {
  const header = sheet.getRange(range);
  header.values = [values];
  header.format.fill = color;
  header.format.font.color = '#FFFFFF';
  header.format.font.bold = true;
  header.format.rowHeight = 26;
  header.format.horizontalAlignment = 'center';
}

const lastColumn = letters(fields.length - 1);
const lastRow = maxTickets + 5;
layout(tickets, `A1:${lastColumn}${lastRow}`, 'Importación de tickets a Finnegans',
  'Completá un ticket por fila. Propietario, empresa destino y códigos de transacción se completan en la página.',
  'Las primeras nueve columnas son obligatorias. En Campos podés consultar el formato y los valores predeterminados.');
const firstOptional = fields.findIndex((field) => !field.required);
headers(tickets, `A5:${letters(firstOptional - 1)}5`, fields.slice(0, firstOptional).map(({ key }) => key), blue);
headers(tickets, `${letters(firstOptional)}5:${lastColumn}5`, fields.slice(firstOptional).map(({ key }) => key), green);
const table = tickets.tables.add(`A5:${lastColumn}${lastRow}`, true, 'DetalleTickets');
table.style = 'TableStyleLight9';
table.showBandedRows = true;
table.showFilterButton = false;
for (const [i, field] of fields.entries()) {
  const col = letters(i);
  const width = ({ USR_Titulo: 28, Descripcion: 38, DataXML: 29 })[field.key] ?? Math.max(12, field.key.length + 4);
  tickets.getRange(`${col}:${col}`).format.columnWidth = width;
  tickets.getRange(`${col}6:${col}${lastRow}`).setNumberFormat(field.type === 'date' ? 'dd/mm/yyyy' : field.type === 'integer' ? '0' : field.type === 'number' ? 'General' : '@');
}
tickets.getRange(`A6:${lastColumn}${lastRow}`).format.rowHeight = 19;
tickets.freezePanes.freezeRows(5);

layout(guide, `A1:D${fields.length + 5}`, 'Campos del archivo',
  'Cada fila de Tickets genera un JSON. ProductoID y Cantidad forman un elemento de ProductosItems.',
  'PersonaCodigo identifica al responsable si lo completás. ContactoCodigo identifica al contacto.');
headers(guide, 'A5:D5', ['Columna', 'Formato', 'Carga', 'Si se deja vacío'], blue);
for (const [col, width] of Object.entries({ A: 32, B: 15, C: 16, D: 28 })) guide.getRange(`${col}:${col}`).format.columnWidth = width;
const guideRows = fields.map((field) => [field.key, types[field.type], field.required ? 'Obligatoria' : 'Opcional', field.required ? 'Error de validación' : field.fallback === undefined ? 'Se omite del JSON' : field.fallback === null ? 'null' : field.fallback === '' ? 'Texto vacío' : field.fallback]);
const guideRange = guide.getRange(`A6:D${fields.length + 5}`);
guideRange.values = guideRows;
guideRange.format.rowHeight = 19;
for (let row = 7; row <= fields.length + 5; row += 2) guide.getRange(`A${row}:D${row}`).format.fill = '#F1F6FA';
guide.freezePanes.freezeRows(5);

workbook.recalculate();
for (const [sheetName, range] of [['Tickets', 'A1:I12'], ['Campos', 'A1:D16']]) {
  const image = await workbook.render({ sheetName, range, scale: 1 });
  await fs.writeFile(path.join(previews, `${sheetName}.png`), new Uint8Array(await image.arrayBuffer()));
}
await (await SpreadsheetFile.exportXlsx(workbook)).save(destination);
