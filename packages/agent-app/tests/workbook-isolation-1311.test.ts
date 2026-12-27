// A few kilobytes of xlsx can describe billions of cells. The reader runs in its own process with a memory and time limit, so such a file ends
// that process with a plain message and never the app, or a server that other people are using.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import {readWorkbookBytes, WORKBOOK_LIMITS} from '../src/runtime/workbook-preview.ts';

const SHEET='xl/worksheets/sheet1.xml', BOOK='xl/workbook.xml';
async function workbook(edit?:(part:string,xml:string)=>string, rows=1):Promise<Buffer> {
  const book=new ExcelJS.Workbook(), sheet=book.addWorksheet('a');
  for(let i=0;i<rows;i++)sheet.addRow([`Chair ${i}`,i*3.5,`INV-${i}`,'PO-118']);
  sheet.getColumn(1).width=20; sheet.mergeCells('E1:F1');
  const zip=await JSZip.loadAsync(await book.xlsx.writeBuffer() as unknown as Buffer);
  if(edit)for(const part of [SHEET,BOOK])zip.file(part,edit(part,await zip.file(part)!.async('string')));
  return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
}
const swap=(from:string|RegExp,to:string)=>{let done=false;return {edit:(_:string,xml:string)=>{const next=xml.replace(from,to);if(next!==xml)done=true;return next;},applied:()=>done};};

// Spec: MUS-SPEC-13-1311X (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311x)
test('A small spreadsheet that describes billions of cells is refused with a plain message and the process that opened it carries on',async()=>{
  const hostile={merge:swap('mergeCell ref="E1:F1"','mergeCell ref="A1:XFD1048576"'),columns:swap('<col min="1" max="1"','<col min="1" max="900000000"'),
    'far column':swap('<col min="1" max="1"','<col min="900000000" max="900000001"'),'named range':swap('</sheets>','</sheets><definedNames><definedName name="n">a!$A$1:$XFD$1048576</definedName></definedNames>')};
  const files=await Promise.all(Object.entries(hostile).map(async([name,{edit,applied}])=>{const bytes=await workbook(edit);assert.ok(applied(),`${name}: the file was changed`);assert.ok(bytes.length<20_000,`${name}: ${bytes.length} bytes`);return bytes;}));
  // All at once, with an ordinary file waiting behind them: it opens as soon as a place is free.
  const [plain,...refused]=await Promise.allSettled([readWorkbookBytes(await workbook()),...files.map(bytes=>readWorkbookBytes(bytes))]);
  for(const [i,result] of refused.entries()) {
    assert.equal(result.status,'rejected',Object.keys(hostile)[i]);
    assert.match((result as PromiseRejectedResult).reason.message,/too large or too unusual to preview\. Download it/,Object.keys(hostile)[i]);
  }
  assert.equal(plain!.status,'fulfilled');
  assert.deepEqual((await readWorkbookBytes(await workbook())).sheets[0]!.rows[0]!.slice(0,4),['Chair 0','0','INV-0','PO-118'],'the next file opens');
  // An ordinary large sheet fits well inside the same limits.
  const large=await readWorkbookBytes(await workbook(undefined,20_000));
  assert.deepEqual([large.sheets[0]!.rows.length,large.limited],[2000,true]);
  assert.ok(WORKBOOK_LIMITS.running<=4,'only a few run at once');
});
