// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
/** Splits CSV text into rows. Handles quoted cells, doubled quotes and line breaks inside quotes. */
export const parseCsv = (text) => {
  const rows = [[]];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (src[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === ',') {
      rows[rows.length - 1].push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      rows[rows.length - 1].push(cell);
      cell = '';
      rows.push([]);
    } else cell += ch;
  }
  rows[rows.length - 1].push(cell);
  return rows.filter((r) => r.some((c) => c !== ''));
};

const show = (value) => {
  if (value === null || value === undefined) return '';
  // The file has no time zone, so the reader gives the written time as UTC.
  if (value instanceof Date) return value.toISOString().replace('T', ' ').replace(/( 00:00)?:\d\d\.\d{3}Z$/, '');
  return String(value);
};

/** Every row as wide as the widest one, so the table has a column for every cell. */
const square = (rows) => {
  const width = Math.max(0, ...rows.map((r) => r.length));
  return rows.map((r) => Array.from({ length: width }, (_, i) => show(r[i])));
};

/** The sheets of an uploaded .xlsx or .csv file, for a preview: [{ name, rows }]. */
export const readSheets = async (buffer, ext) => {
  if (ext === 'csv') return [{ name: 'Sheet 1', rows: square(parseCsv(new TextDecoder().decode(buffer))) }];
  if (ext === 'xls') throw new Error('Old Excel files (.xls) cannot be shown here. Download the file to open it.');
  const { default: readXlsx } = await import('read-excel-file/browser');
  const sheets = await readXlsx(buffer);
  return sheets.map(({ sheet, data }) => ({ name: sheet, rows: square(data.filter((r) => r.some((c) => c !== null && c !== ''))) }));
};
