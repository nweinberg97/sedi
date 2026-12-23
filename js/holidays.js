// Sedi — public holidays and well-known days, worked out on this device by rule (no network, no lists to fetch).
// Canada or the US, picked from the device's time zone and language; BC gets BC Day. The major Jewish holidays
// come from the browser's own Hebrew calendar, so they're right every year without a list.

const pad = n => String(n).padStart(2, '0');
const key = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
/** The nth weekday (0=Sun) of a month; n = -1 for the last one. */
function nth(y, m, dow, n) {
  if (n < 0) { const last = new Date(y, m, 0); const d = last.getDate() - ((last.getDay() - dow + 7) % 7); return d; }
  const first = new Date(y, m - 1, 1).getDay();
  return 1 + ((dow - first + 7) % 7) + (n - 1) * 7;
}
/** Easter Sunday (Gregorian, anonymous algorithm). */
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(y, month - 1, day);
}
const CA_ZONES = /^America\/(Vancouver|Edmonton|Calgary|Regina|Winnipeg|Toronto|Montreal|Halifax|Moncton|St_Johns|Whitehorse|Yellowknife|Iqaluit|Dawson_Creek|Fort_Nelson|Creston|Swift_Current|Glace_Bay|Goose_Bay|Rankin_Inlet|Resolute|Cambridge_Bay|Inuvik|Atikokan|Thunder_Bay|Nipigon|Rainy_River|Blanc-Sablon|Dawson)$/;

export function holidayRegion() {
  let tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { /* no Intl */ }
  const lang = (navigator.language || '').toUpperCase();
  if (CA_ZONES.test(tz) || lang.endsWith('-CA')) return { country: 'CA', bc: /Vancouver|Dawson_Creek|Fort_Nelson|Creston/.test(tz) };
  if (/^America\//.test(tz) || /^Pacific\/Honolulu$/.test(tz) || lang.endsWith('-US')) return { country: 'US', bc: false };
  return null;
}

// The big ones, by Hebrew date. Each begins at sundown the evening before the day shown, as calendars show them.
const JEWISH = [['Tishri', 1, 'Rosh Hashanah'], ['Tishri', 10, 'Yom Kippur'], ['Tishri', 15, 'Sukkot'], ['Tishri', 23, 'Simchat Torah'],
  ['Kislev', 25, 'Hanukkah'], ['Adar', 14, 'Purim'], ['Adar II', 14, 'Purim'], ['Nisan', 15, 'Passover'], ['Sivan', 6, 'Shavuot']];
function jewishFor(y, add) {
  let f;
  try { f = new Intl.DateTimeFormat('en-u-ca-hebrew', { month: 'long', day: 'numeric', timeZone: 'UTC' }); } catch { return; }
  if (f.resolvedOptions().calendar !== 'hebrew') return;
  for (let t = Date.UTC(y, 0, 1); t < Date.UTC(y + 1, 0, 1); t += 864e5) {
    const parts = f.formatToParts(new Date(t + 432e5));
    const month = parts.find(p => p.type === 'month')?.value, day = +parts.find(p => p.type === 'day')?.value;
    const hit = JEWISH.find(([m, d]) => m === month && d === day);
    if (hit) { const dt = new Date(t); add(dt.getUTCMonth() + 1, dt.getUTCDate(), hit[2], false, 'Begins at sundown the evening before'); }
  }
}

const cache = new Map();
/** Map of date key → [{ name, off, note }] for one year. off: a day most people have off work. */
export function holidaysFor(y, region = holidayRegion(), { jewish = true } = {}) {
  const ck = `${y}:${region?.country}:${region?.bc}:${jewish}`;
  if (cache.has(ck)) return cache.get(ck);
  const out = new Map();
  const add = (m, d, name, off = false, note = '') => { const k = key(y, m, d); out.set(k, [...(out.get(k) || []), { name, off, note }]); };
  if (jewish) jewishFor(y, add);
  if (!region) { cache.set(ck, out); return out; }
  const ez = easter(y), em = ez.getMonth() + 1, ed = ez.getDate();
  const gf = new Date(y, em - 1, ed - 2), emon = new Date(y, em - 1, ed + 1);
  add(1, 1, 'New Year’s Day', true);
  add(2, 14, 'Valentine’s Day');
  add(3, 17, 'St. Patrick’s Day');
  add(gf.getMonth() + 1, gf.getDate(), 'Good Friday', region.country === 'CA');
  add(em, ed, 'Easter Sunday');
  add(5, nth(y, 5, 0, 2), 'Mother’s Day');
  add(6, nth(y, 6, 0, 3), 'Father’s Day');
  add(10, 31, 'Halloween');
  add(12, 24, 'Christmas Eve');
  add(12, 25, 'Christmas Day', true);
  add(12, 31, 'New Year’s Eve');
  if (region.country === 'CA') {
    add(2, nth(y, 2, 1, 3), 'Family Day', true);
    if (!region.bc) add(emon.getMonth() + 1, emon.getDate(), 'Easter Monday');
    const vd = 24 - ((new Date(y, 4, 24).getDay() - 1 + 7) % 7); add(5, vd, 'Victoria Day', true); // the Monday on or before May 24
    add(7, 1, 'Canada Day', true);
    add(8, nth(y, 8, 1, 1), region.bc ? 'BC Day' : 'Civic Holiday', true);
    add(9, nth(y, 9, 1, 1), 'Labour Day', true);
    add(9, 30, 'Truth and Reconciliation Day', region.bc);
    add(10, nth(y, 10, 1, 2), 'Thanksgiving', true);
    add(11, 11, 'Remembrance Day', true);
    add(12, 26, 'Boxing Day');
  } else {
    add(1, nth(y, 1, 1, 3), 'Martin Luther King Jr. Day', true);
    add(2, nth(y, 2, 1, 3), 'Presidents’ Day', true);
    add(5, nth(y, 5, 1, -1), 'Memorial Day', true);
    add(6, 19, 'Juneteenth', true);
    add(7, 4, 'Independence Day', true);
    add(9, nth(y, 9, 1, 1), 'Labor Day', true);
    add(10, nth(y, 10, 1, 2), 'Indigenous Peoples’ Day');
    add(11, 11, 'Veterans Day', true);
    add(11, nth(y, 11, 4, 4), 'Thanksgiving', true);
  }
  cache.set(ck, out);
  return out;
}
/** Holidays on one date key ('2026-12-25'), or []. */
export function holidaysOn(k) {
  if (!k) return [];
  return holidaysFor(+k.slice(0, 4)).get(k) || [];
}
