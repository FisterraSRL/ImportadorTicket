import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { Workbook, SpreadsheetFile } from '@oai/artifact-tool';

const [source, destination, previews] = process.argv.slice(2);
const { fields, maxTickets, ticketColumns, priorities } = vm.runInNewContext(`${await fs.readFile(source, 'utf8')}\n({ fields, maxTickets, ticketColumns, priorities })`);
const workbook = Workbook.create();
const tickets = workbook.worksheets.add('Tickets');
const blue = '#254B67';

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

const lastRow = maxTickets + 5;
layout(tickets, `A1:K${lastRow}`, 'Importación de tickets a Finnegans',
  'Completá un ticket por fila. Propietario, empresa destino y códigos de transacción se completan en la página.',
  'Completá las ocho columnas y elegí la prioridad en el desplegable.');
headers(tickets, 'A5:H5', ticketColumns.map(({ header }) => header), blue);
const table = tickets.tables.add(`A5:H${lastRow}`, true, 'DetalleTickets');
table.style = 'TableStyleLight9';
table.showBandedRows = true;
table.showFilterButton = false;
for (const [i, { key, header }] of ticketColumns.entries()) {
  const col = String.fromCharCode(65 + i);
  const { type } = fields.find((field) => field.key === key);
  const width = ({ USR_Titulo: 27, Descripcion: 34 })[key] ?? Math.max(12, header.length + 3);
  tickets.getRange(`${col}:${col}`).format.columnWidth = width;
  tickets.getRange(`${col}6:${col}${lastRow}`).setNumberFormat(type === 'date' ? 'dd/mm/yyyy' : type === 'number' ? 'General' : '@');
}
tickets.getRange(`A6:H${lastRow}`).format.rowHeight = 19;
tickets.freezePanes.freezeRows(5);

const priorityRows = Object.entries(priorities).map(([label, code]) => [code, label]);
const priorityEnd = 7 + priorityRows.length;
for (const [col, width] of Object.entries({ I: 3, J: 10, K: 14 })) tickets.getRange(`${col}:${col}`).format.columnWidth = width;
headers(tickets, 'J7:K7', ['Código', 'Prioridad'], blue);
tickets.getRange(`J8:K${priorityEnd}`).values = priorityRows;
tickets.getRange(`J8:K${priorityEnd}`).format.fill = '#F1F6FA';
tickets.getRange(`J8:J${priorityEnd}`).format.horizontalAlignment = 'center';
tickets.getRange(`F6:F${lastRow}`).dataValidation = { rule: { type: 'list', formula1: `$K$8:$K$${priorityEnd}` } };

workbook.recalculate();
const image = await workbook.render({ sheetName: 'Tickets', range: 'A1:K13', scale: 1 });
await fs.writeFile(path.join(previews, 'Tickets.png'), new Uint8Array(await image.arrayBuffer()));
await (await SpreadsheetFile.exportXlsx(workbook)).save(destination);
