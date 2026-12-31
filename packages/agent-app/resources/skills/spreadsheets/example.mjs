// Starting point for a new .xlsx: two sheets, live formulas (also across sheets), number formats, a frozen header,
// column widths, a total row, a native Excel chart and an optional picture. Copy it into the working folder, change the content and run it
// with the command office_setup gave you:  <node> make-xlsx.mjs out.xlsx [chart.png]
import ExcelJS from 'exceljs';
// Muster's chart writer: adds native, editable Excel charts to a file exceljs saved (exceljs writes no charts).
import { addCharts } from 'muster-xlsx-charts';

const [out = 'workbook.xlsx', imagePath] = process.argv.slice(2);
const workbook = new ExcelJS.Workbook();
workbook.creator = 'Muster';
// Excel and LibreOffice recalculate every formula when the file opens, so a cached value cannot stay stale there.
workbook.calcProperties = { fullCalcOnLoad: true };

const sales = workbook.addWorksheet('Sales', { views: [{ state: 'frozen', ySplit: 1 }] });
sales.columns = [
  { header: 'Month', key: 'month', width: 14 },
  { header: 'Units', key: 'units', width: 10, style: { numFmt: '#,##0' } },
  { header: 'Price', key: 'price', width: 12, style: { numFmt: '"$"#,##0.00' } },
  { header: 'Revenue', key: 'revenue', width: 14, style: { numFmt: '"$"#,##0.00' } },
  { header: 'Share', key: 'share', width: 10, style: { numFmt: '0.0%' } },
];
const months = [['Jan', 120, 9.5], ['Feb', 135, 9.5], ['Mar', 160, 9.75]];
// Each formula cell also gets its result, computed here from the same data: previews, other apps and office_verify
// read that cached value, and Excel recalculates it on open anyway.
const revenues = months.map(([, units, price]) => units * price);
const totalUnits = months.reduce((sum, [, units]) => sum + units, 0);
const totalRevenue = revenues.reduce((sum, value) => sum + value, 0);
months.forEach(([month, units, price], index) => {
  const row = index + 2;
  // A formula cell is { formula, result } (no leading "=").
  sales.addRow({ month, units, price, revenue: { formula: `B${row}*C${row}`, result: revenues[index] }, share: { formula: `D${row}/$D$${months.length + 2}`, result: revenues[index] / totalRevenue } });
});
const totalRow = months.length + 2;
sales.addRow({ month: 'Total', units: { formula: `SUM(B2:B${totalRow - 1})`, result: totalUnits }, revenue: { formula: `SUM(D2:D${totalRow - 1})`, result: totalRevenue } });
sales.getRow(1).font = { name: 'Calibri', bold: true, color: { argb: 'FFFFFFFF' } };
sales.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3864' } };
sales.getRow(totalRow).font = { name: 'Calibri', bold: true };
sales.getRow(totalRow).border = { top: { style: 'thin' } };

const summary = workbook.addWorksheet('Summary');
summary.columns = [{ width: 22 }, { width: 16 }];
const best = months[revenues.indexOf(Math.max(...revenues))][0];
summary.addRow(['Total revenue', { formula: `Sales!D${totalRow}`, result: totalRevenue }]).getCell(2).numFmt = '"$"#,##0.00';
summary.addRow(['Average units', { formula: `AVERAGE(Sales!B2:B${totalRow - 1})`, result: totalUnits / months.length }]).getCell(2).numFmt = '0.0';
summary.addRow(['Best month', { formula: `INDEX(Sales!A2:A${totalRow - 1},MATCH(MAX(Sales!D2:D${totalRow - 1}),Sales!D2:D${totalRow - 1},0))`, result: best }]);
summary.getColumn(1).font = { name: 'Calibri', bold: true }; // a font without a name falls back to a serif in some apps

if (imagePath) {
  // A picture (a logo, a photo). Charts are native charts, added below.
  const image = workbook.addImage({ filename: imagePath, extension: 'png' });
  summary.addImage(image, { tl: { col: 3, row: 0 }, ext: { width: 120, height: 80 } });
}

// Print setup, so a render (and a printout) fits the columns on one page width.
for (const sheet of workbook.worksheets) sheet.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };

await workbook.xlsx.writeFile(out);

// Charts go in after the last exceljs save: saving with exceljs again would drop them. Each series points at a sheet
// range, so the chart follows the cells when someone edits them.
await addCharts(out, [{
  type: 'column', sheet: 'Summary', title: 'Revenue by month', position: { from: 'A5', width: 480, height: 280 },
  series: [{ name: 'Sales!$D$1', categories: `Sales!$A$2:$A$${totalRow - 1}`, values: `Sales!$D$2:$D$${totalRow - 1}` }],
  xAxisTitle: 'Month', yAxisTitle: 'Revenue', numberFormat: '"$"#,##0', legend: false,
}]);
console.log(`Wrote ${out}`);
