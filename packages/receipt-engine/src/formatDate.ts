const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function toDate(value: string | Date): Date {
  return value instanceof Date ? value : new Date(value);
}

// Receipts show Zambian time, whatever clock the server printing them is set to.
const lusaka = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lusaka',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function lusakaParts(value: string | Date): Record<string, string> {
  return Object.fromEntries(lusaka.formatToParts(toDate(value)).map((p) => [p.type, p.value]));
}

export function formatReceiptDate(value: string | Date): string {
  const p = lusakaParts(value);
  return `${p.day}-${MONTHS[Number(p.month) - 1]}-${p.year}`;
}

export function formatReceiptTime(value: string | Date): string {
  const p = lusakaParts(value);
  return `${p.hour}:${p.minute}:${p.second}`;
}

export function formatInvoiceNo(fiscalInvcNo: number | null | undefined): string | null {
  if (fiscalInvcNo == null || !Number.isFinite(fiscalInvcNo)) return null;
  return `INV-${String(Math.floor(fiscalInvcNo)).padStart(6, '0')}`;
}
