/**
 * Dates as ZRA expects them: Zambian local time, whatever zone the server clock is in.
 */

const format = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lusaka',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** yyyyMMddHHmmss */
function zraDateTime(date = new Date()) {
  const p = Object.fromEntries(
    format.formatToParts(date instanceof Date ? date : new Date(date)).map((x) => [x.type, x.value])
  );
  return `${p.year}${p.month}${p.day}${p.hour}${p.minute}${p.second}`;
}

/** yyyyMMdd */
const zraDate = (date) => zraDateTime(date).slice(0, 8);

module.exports = { zraDateTime, zraDate };
