export type ObdCode = { code: string; description: string; system: string };
export type ObdReport = { vin: string; km: number | null; codes: ObdCode[] };
type Cell = { page: number; x: number; y: number; text: string };

/** Text pieces of a PDF with their positions, in reading order. */
export async function pdfCells(pdf: any): Promise<Cell[]> {
  const cells: Cell[] = [];
  for (let page = 1; page <= pdf.numPages; page++)
    for (const item of (await (await pdf.getPage(page)).getTextContent()).items)
      if (typeof item.str === 'string') cells.push({ page, x: item.transform[4], y: item.transform[5], text: item.str });
  return cells;
}

/** Reads a scanner report. Returns null for a PDF without text, such as a scanned page. */
export async function readReport(file: File): Promise<ObdReport | null> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
  const cells = await pdfCells(await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise);
  return cells.some(c => c.text.trim()) ? parseCells(cells) : null;
}

export function parseCells(cells: Cell[]): ObdReport {
  let text = '';
  cells.forEach((c, i) => {
    const last = cells[i - 1];
    if (last && (last.page !== c.page || Math.abs(last.y - c.y) > 2)) text += '\n';
    text += c.text + ' ';
  });
  const report = parseReport(text);
  const table = tableCodes(cells);
  return table.length ? { ...report, codes: table } : report;
}

/**
 * Reads the "DTC | Description | State | System" table. Its codes can have any form,
 * such as VW's 5 digits (01064), so they are recognised by their column.
 */
function tableCodes(cells: Cell[]): ObdCode[] {
  const all = cells.filter(c => c.text.trim()).map(c => ({ ...c, text: c.text.trim() }));
  const rows: { page: number; y: number; code: string; parts: string[][] }[] = [];
  let columns: number[] | null = null;
  for (let i = 0; i < all.length; i++) {
    const c = all[i];
    if (['DTC', 'Description', 'State', 'System'].every((name, n) => all[i + n]?.text === name)) {
      columns = all.slice(i, i + 4).map(h => h.x);
      i += 3;
      continue;
    }
    if (!columns) continue;
    const column = columns.filter(x => x <= c.x + 5).length - 1;
    if (column === 0 && /^(?=.*\d)[0-9A-Z]{4,8}(-[0-9A-Z]{1,3})?$/i.test(c.text)) rows.push({ page: c.page, y: c.y, code: c.text.toUpperCase(), parts: [[], [], []] });
    else {
      const row = rows[rows.length - 1];
      // wrapped lines stay close to their code; anything further away is not part of the row
      if (row && column > 0 && row.page === c.page && Math.abs(row.y - c.y) < 40) row.parts[column - 1].push(c.text);
    }
  }
  const unique = new Map<string, ObdCode>();
  for (const { code, parts } of rows) {
    const [description, state, system] = parts.map(p => p.join(' ').replace(/\s+/g, ' '));
    if (!unique.has(code + system)) unique.set(code + system, { code, description: [description, state].filter(Boolean).join(' – '), system });
  }
  return [...unique.values()];
}

const CODE = /\b([PBCU][0-3][0-9A-F]{3})(?:-[0-9A-F]{2})?\b/;
const MILEAGE = /(?:odometer|mileage|kilomet\w*|km[ -]?stand|laufleistung)[^\d\n]{0,30}(\d[\d.,' \u00a0\u202f]*)\s*(km|mi(?:les)?\b)?/i;

/** General reader: finds VIN, mileage and fault codes in the text of a scanner report. */
export function parseReport(text: string): ObdReport {
  const vins = text.toUpperCase().match(/\b(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-HJ-NPR-Z0-9]{17}\b/g) || [];
  const labelled = text.toUpperCase().match(/VIN[^A-Z0-9]{0,10}([A-HJ-NPR-Z0-9]{17})\b/)?.[1];
  // "km since codes were cleared" is not the car's mileage
  const found = text.split('\n').filter(line => !/since|cleared|with mil|mil on/i.test(line)).join('\n').match(MILEAGE);
  // "123.456", "123,456" and "123 456" are thousands; a short last group is a decimal
  const digits = found ? Number(found[1].trim().replace(/[.,]\d{1,2}$/, '').replace(/\D/g, '')) : 0;
  const km = digits ? Math.round(/^mi/i.test(found![2] || '') ? digits * 1.609344 : digits) : null;
  const codes = new Map<string, string>();
  for (const line of text.split('\n')) {
    const match = line.toUpperCase().match(CODE);
    if (!match) continue;
    const description = line.slice(match.index! + match[0].length).replace(/^[\s:|–-]+/, '').replace(/\s+/g, ' ').trim().slice(0, 200);
    line.toUpperCase().match(new RegExp(CODE, 'g'))!.map(c => c.slice(0, 5)).forEach((code, i) => {
      if (!codes.get(code)) codes.set(code, i ? '' : CODE.test(description.toUpperCase()) ? '' : description);
    });
  }
  return { vin: labelled || vins[0] || '', km: km && km < 3_000_000 ? km : null, codes: [...codes].map(([code, description]) => ({ code, description, system: '' })) };
}
