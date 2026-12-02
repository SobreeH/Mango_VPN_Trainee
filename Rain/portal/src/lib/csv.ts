const FORMULA_PREFIX_PATTERN = /^[=+\-@\t\r]/;

/**
 * Escapes a single cell value according to RFC 4180 CSV rules.
 * Values starting with a spreadsheet formula trigger get a leading `'` to prevent CSV injection.
 */
export function escapeCsv(val: unknown): string {
  if (val === null || val === undefined) return '';
  let str = typeof val === 'object' ? JSON.stringify(val) : String(val);
  if (FORMULA_PREFIX_PATTERN.test(str)) {
    str = `'${str}`;
  }
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generates a UTF-8 CSV file from headers and rows and triggers a browser download.
 */
export function downloadCsv(filename: string, headers: string[], rows: unknown[][]): void {
  const csvContent = [
    headers.map(escapeCsv).join(','),
    ...rows.map((row) => row.map(escapeCsv).join(',')),
  ].join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
