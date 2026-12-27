/**
 * dist/runtime/workbook-reader.cjs: reads one .xlsx from standard input and writes its preview as JSON to standard output.
 * Started by workbook-preview.ts with a small heap and a time limit, so a file that would exhaust memory ends this process only.
 */
import {parseWorkbook} from './workbook-parse.ts';

async function main():Promise<void> {
  const chunks:Buffer[]=[];
  for await(const chunk of process.stdin)chunks.push(chunk as Buffer);
  let answer:object;
  try {answer={workbook:await parseWorkbook(Buffer.concat(chunks))};}
  catch(error) {answer={error:(error instanceof Error ? error.message : String(error)).slice(0,300)};}
  process.stdout.write(JSON.stringify(answer));
}
void main();
