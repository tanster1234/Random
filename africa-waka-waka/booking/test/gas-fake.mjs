// gas-fake.mjs: just enough of Google Apps Script to run booking/google/Code.gs in Node, for tests only.
// One spreadsheet whose tabs are grids of cells, each with a value and a number format. Like Sheets, a cell that is not
// formatted as plain text ('@') turns typed text into a number, a date or a formula: '2026-12-23' becomes a date,
// '076100001' the number 76100001 and '+232 76 100 001' an #ERROR!. Also LockService, CacheService, PropertiesService,
// Utilities, MailApp, ContentService, Session, the sheet's menu and alerts, and a clock that tests can move (st.skew).
import vm from 'vm';
import fs from 'fs';
import crypto from 'crypto';

export const CODE = new URL('../google/Code.gs', import.meta.url);
const AUTO = '0.###############';
const isDate = (v) => Object.prototype.toString.call(v) === '[object Date]';

export function makeGas(opts = {}) {
  const st = { skew: 0, quota: opts.quota ?? 100, mail: [], props: new Map(), cache: new Map(), alerts: [], menus: [], logs: [],
    lock: false, ui: opts.ui !== false, web: false, propReads: 0, answer: 'YES', user: opts.user || 'royal.hotel@example.com', writes: 0 };
  const now = () => Date.now() + st.skew;
  let tz = 'America/New_York';  // a new spreadsheet takes its owner's zone until setup sets Makeni's

  function parts(date, zone) {
    const f = new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    const o = {};
    for (const p of f.formatToParts(date)) o[p.type] = p.value;
    return o;
  }
  function zoned(y, M, d, H = 0, m = 0, s = 0) {  // the instant a clock in the sheet's zone shows that time
    const guess = Date.UTC(y, M - 1, d, H, m, s), p = parts(new Date(guess), tz);
    const shown = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    return new Date(guess - (shown - guess));
  }
  function typed(v, fmt) {  // what the sheet keeps when v is written into a cell with that format
    if (isDate(v)) return new Date(v.getTime());
    if (typeof v !== 'string') return v;
    if (v[0] === "'") return v.slice(1);  // a leading apostrophe means "this is text": Sheets keeps what follows, not the mark
    // plain text keeps a string as written; opts.leaky is the worst case some people report, where a leading = or + still becomes a formula
    if (fmt === '@' && !(opts.leaky && /^[=+]./.test(v))) return v;
    if (/^[=+]./.test(v)) return '#ERROR!';
    if (/^-?\d+(\.\d+)?$/.test(v)) return +v;
    let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (m) return zoned(+m[1], +m[2], +m[3]);
    m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))?$/.exec(v);
    if (m) return zoned(+m[1], +m[2], +m[3], +m[4], +m[5], +(m[6] || 0));
    return v;
  }

  class Range {
    constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
    each(fn) { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) fn(i, j); }
    fits(a, what) {
      if (!Array.isArray(a) || a.length !== this.nr || a.some((row) => !Array.isArray(row) || row.length !== this.nc))
        throw new Error(`The number of rows or columns in the ${what} does not match the range (${this.nr}x${this.nc}).`);
    }
    getValues() {
      return Array.from({ length: this.nr }, (_, i) => Array.from({ length: this.nc }, (_, j) => {
        const v = this.sh.peek(this.r + i, this.c + j).v;
        return isDate(v) ? new Date(v.getTime()) : v;
      }));
    }
    getValue() { return this.getValues()[0][0]; }
    getCell(r, c) { if (r < 1 || c < 1 || r > this.nr || c > this.nc) throw new Error('Cell reference out of range'); return new Range(this.sh, this.r + r - 1, this.c + c - 1, 1, 1); }
    setValues(vals) {
      this.fits(vals, 'data');
      this.each((i, j) => { const cell = this.sh.cell(this.r + i, this.c + j); cell.v = typed(vals[i][j], cell.f); });
      st.writes++;
      return this;
    }
    setValue(v) { return this.setValues(Array.from({ length: this.nr }, () => Array.from({ length: this.nc }, () => v))); }
    setNumberFormat(f) { this.each((i, j) => { this.sh.cell(this.r + i, this.c + j).f = f; }); return this; }
    setNumberFormats(fs) { this.fits(fs, 'formats'); this.each((i, j) => { this.sh.cell(this.r + i, this.c + j).f = fs[i][j]; }); return this; }
    getNumberFormat() { return this.sh.peek(this.r, this.c).f; }
    getNumberFormats() { return Array.from({ length: this.nr }, (_, i) => Array.from({ length: this.nc }, (_, j) => this.sh.peek(this.r + i, this.c + j).f)); }
    setDataValidation(rule) { this.each((i, j) => this.sh.dv.set((this.r + i) + ',' + (this.c + j), rule)); return this; }
    getDataValidation() { return this.sh.dv.get(this.r + ',' + this.c) || null; }
    setFontWeight() { return this; }
    setBackground() { return this; }
    setFontColor() { return this; }
    getRow() { return this.r + 1; }
    getColumn() { return this.c + 1; }
    getNumRows() { return this.nr; }
    getNumColumns() { return this.nc; }
  }
  class Sheet {
    constructor(name) { this.name = name; this.rows = []; this.maxRows = opts.maxRows || 1000; this.maxCols = 26; this.frozen = 0; this.cf = []; this.dv = new Map(); }
    cell(r, c) {
      while (this.rows.length <= r) this.rows.push([]);
      const row = this.rows[r];
      while (row.length <= c) row.push(null);
      if (!row[c]) row[c] = { v: '', f: AUTO };
      return row[c];
    }
    peek(r, c) { const row = this.rows[r]; return (row && row[c]) || { v: '', f: AUTO }; }
    filled(x) { return x && x.v !== '' && x.v != null; }
    getName() { return this.name; }
    setName(n) { this.name = n; return this; }
    getLastRow() { for (let r = this.rows.length - 1; r >= 0; r--) if ((this.rows[r] || []).some((x) => this.filled(x))) return r + 1; return 0; }
    getLastColumn() { let m = 0; this.rows.forEach((row) => (row || []).forEach((x, c) => { if (this.filled(x)) m = Math.max(m, c + 1); })); return m; }
    getMaxRows() { return this.maxRows; }
    getMaxColumns() { return this.maxCols; }
    getRange(r, c, nr = 1, nc = 1) {
      if (typeof r !== 'number') throw new Error('the fake only takes row and column numbers');
      if (r < 1 || c < 1 || nr < 1 || nc < 1 || r + nr - 1 > this.maxRows || c + nc - 1 > this.maxCols)
        throw new Error('The coordinates of the range are outside the dimensions of the sheet.');
      return new Range(this, r - 1, c - 1, nr, nc);
    }
    getDataRange() { return new Range(this, 0, 0, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)); }
    setFrozenRows(n) { this.frozen = n; return this; }
    getFrozenRows() { return this.frozen; }
    insertRowsAfter(after, n) {  // new rows take the formats of the row above them, as in Sheets
      while (this.rows.length < after) this.rows.push([]);
      const above = this.rows[after - 1] || [];
      const add = Array.from({ length: n }, () => above.map((x) => ({ v: '', f: (x && x.f) || AUTO })));
      this.rows.splice(after, 0, ...add);
      this.maxRows += n;
      return this;
    }
    insertRowBefore(before) { while (this.rows.length < before - 1) this.rows.push([]); this.rows.splice(before - 1, 0, []); this.maxRows += 1; return this; }
    deleteRow(r) { this.rows.splice(r - 1, 1); this.maxRows -= 1; return this; }
    setConditionalFormatRules(rules) { this.cf = rules; return this; }
    getConditionalFormatRules() { return this.cf; }
  }
  const sheets = [new Sheet('Sheet1')];
  const ss = {
    getId: () => 'fake-spreadsheet', getName: () => 'Africa Waka Waka bookings', getUrl: () => 'https://docs.google.com/spreadsheets/d/fake-spreadsheet',
    getSheetByName: (n) => sheets.find((s) => s.name === n) || null,
    getSheets: () => sheets.slice(),
    insertSheet: (n) => {
      if (sheets.some((s) => s.name === n)) throw new Error('A sheet with the name "' + n + '" already exists.');
      const s = new Sheet(n); sheets.push(s); return s;
    },
    getSpreadsheetTimeZone: () => tz,
    setSpreadsheetTimeZone: (z) => { tz = z; },
  };
  const Button = { OK: 'OK', YES: 'YES', NO: 'NO', CANCEL: 'CANCEL', CLOSE: 'CLOSE' }, ButtonSet = { OK: 'OK', YES_NO: 'YES_NO', OK_CANCEL: 'OK_CANCEL' };
  const ui = {
    Button, ButtonSet,
    alert: (title, text, set) => { st.alerts.push({ title, text, set }); return set === 'YES_NO' ? st.answer : 'OK'; },
    prompt: (title, text, set) => {  // st.reply = { button, text }: what the person types and presses
      st.alerts.push({ title, text, set, prompt: true });
      const r = st.reply || { button: 'CANCEL', text: '' };
      return { getSelectedButton: () => r.button, getResponseText: () => r.text };
    },
    createMenu: (name) => {
      const m = { name, items: [] };
      const api = { addItem: (caption, fn) => { m.items.push([caption, fn]); return api; }, addSeparator: () => api, addToUi: () => { st.menus.push(m); } };
      return api;
    },
  };
  const builder = (keys) => {
    const rule = {}, b = { build: () => ({ ...rule }) };
    for (const k of keys) b[k] = (...a) => { rule[k] = a.length > 1 ? a : a[0]; return b; };
    return b;
  };
  const colourRule = () => {  // a conditional format rule, read back the way Google's ConditionalFormatRule is
    const r = { text: null, background: null, color: null, ranges: [] }, b = {
      whenTextEqualTo: (t) => { r.text = t; return b; }, setBackground: (c) => { r.background = c; return b; },
      setFontColor: (c) => { r.color = c; return b; }, setRanges: (rs) => { r.ranges = rs; return b; },
      build: () => ({ ...r, getRanges: () => r.ranges,
        getBooleanCondition: () => (r.text == null ? null : { getCriteriaType: () => 'TEXT_EQUAL_TO', getCriteriaValues: () => [r.text] }) }),
    };
    return b;
  };
  const SpreadsheetApp = {
    // as Google documents it: a web app (doGet, doPost) has no active spreadsheet and no UI; it opens its sheet by ID
    getActiveSpreadsheet: () => (st.web ? null : ss), getActive: () => (st.web ? null : ss),
    openById: (id) => { if (id === ss.getId()) return ss; throw new Error('Unexpected error while getting the method or property openById on object SpreadsheetApp.'); },
    flush: () => {},
    getUi: () => { if (!st.ui || st.web) throw new Error('Cannot call SpreadsheetApp.getUi() from this context.'); return ui; },
    newDataValidation: () => builder(['requireValueInList', 'setAllowInvalid']),
    newConditionalFormatRule: colourRule,
    BooleanCriteria: { TEXT_EQUAL_TO: 'TEXT_EQUAL_TO', TEXT_CONTAINS: 'TEXT_CONTAINS' },
  };
  const LockService = {
    getScriptLock: () => {
      let mine = false;
      return {
        tryLock: () => { if (st.lock) return false; st.lock = mine = true; return true; },
        waitLock: () => { if (st.lock) throw new Error('Lock timeout'); st.lock = mine = true; },
        releaseLock: () => { if (mine) st.lock = mine = false; },
        hasLock: () => mine,
      };
    },
  };
  const CacheService = {
    getScriptCache: () => ({
      get: (k) => { const e = st.cache.get(k); return e && e.exp > now() ? e.v : null; },
      put: (k, v, ttl = 600) => { st.cache.set(k, { v: String(v), exp: now() + Math.min(ttl, 21600) * 1000 }); },
      remove: (k) => { st.cache.delete(k); },
    }),
  };
  const props = {
    getProperty: (k) => { st.propReads++; return st.props.has(k) ? st.props.get(k) : null; },
    setProperty: (k, v) => { st.props.set(k, String(v)); return props; },
    setProperties: (o) => { for (const [k, v] of Object.entries(o)) st.props.set(k, String(v)); return props; },
    deleteProperty: (k) => { st.props.delete(k); return props; },
    getProperties: () => Object.fromEntries(st.props),
    getKeys: () => [...st.props.keys()],
  };
  const signed = (buf) => [...buf].map((b) => (b > 127 ? b - 256 : b));
  const bytes = (v) => (Array.isArray(v) ? Buffer.from(v.map((b) => b & 255)) : Buffer.from(String(v), 'utf8'));
  const Utilities = {
    DigestAlgorithm: { SHA_256: 'sha256', SHA_1: 'sha1', MD5: 'md5' }, Charset: { UTF_8: 'utf8', US_ASCII: 'ascii' },
    computeDigest: (alg, v) => signed(crypto.createHash(alg).update(bytes(v)).digest()),
    computeHmacSha256Signature: (v, key) => signed(crypto.createHmac('sha256', bytes(key)).update(bytes(v)).digest()),
    base64EncodeWebSafe: (v) => bytes(v).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
    base64Encode: (v) => bytes(v).toString('base64'),
    getUuid: () => crypto.randomUUID(),
    formatDate: (d, zone, fmt) => {
      const p = parts(d, zone);
      return fmt.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour).replace('mm', p.minute).replace('ss', p.second);
    },
    sleep: () => {},
  };
  const MailApp = {
    getRemainingDailyQuota: () => st.quota,
    sendEmail: (a, subject, body) => {
      const m = typeof a === 'object' ? { ...a } : { to: a, subject, body };
      if (st.quota < 1) throw new Error('Service invoked too many times for one day: email.');
      st.quota--; st.mail.push(m);
    },
  };
  const ContentService = {
    MimeType: { JSON: 'application/json', TEXT: 'text/plain' },
    createTextOutput: (s = '') => {
      const o = { content: String(s), mime: 'text/plain', setMimeType: (m) => { o.mime = m; return o; }, getContent: () => o.content, getMimeType: () => o.mime };
      return o;
    },
  };
  const Session = {
    getEffectiveUser: () => ({ getEmail: () => st.user }), getActiveUser: () => ({ getEmail: () => st.user }),
    getScriptTimeZone: () => 'America/New_York',  // the script's own zone is not Makeni's: nothing may depend on it
  };
  const say = (kind) => (...a) => st.logs.push([kind, a.join(' ')]);
  const con = { log: say('log'), info: say('info'), warn: say('warn'), error: say('error') };

  const ctx = vm.createContext({ SpreadsheetApp, LockService, CacheService, PropertiesService: { getScriptProperties: () => props }, Utilities, MailApp,
    ContentService, Session, Logger: { log: say('log') }, console: con, __skew: () => st.skew });
  vm.runInContext(`(() => { const D = Date, skew = __skew;
    class FakeDate extends D { constructor(...a) { if (a.length) super(...a); else super(D.now() + skew()); } static now() { return D.now() + skew(); } }
    globalThis.Date = FakeDate; })();`, ctx);
  vm.runInContext(fs.readFileSync(CODE, 'utf8'), ctx, { filename: 'Code.gs' });

  const passcodes = () => st.alerts.map((a) => a.text).join('\n').match(/\b[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}\b/g) || [];
  return {
    st, ss, ctx,
    run: (name, ...args) => ctx[name](...args),
    post: (body) => {
      st.web = true;
      let out;
      try { out = ctx.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body), type: 'text/plain' }, parameter: {} }); } finally { st.web = false; }
      let json = null; try { json = JSON.parse(out.getContent()); } catch { /* not JSON */ }
      return { mime: out.getMimeType(), text: out.getContent(), json };
    },
    get: () => { st.web = true; try { return ctx.doGet({ parameter: {} }).getContent(); } finally { st.web = false; } },
    tab: (name) => { const s = ss.getSheetByName(name); return s ? s.getDataRange().getValues() : null; },
    sheet: (name) => ss.getSheetByName(name),
    passcode: () => passcodes().pop() || null,
    setTz: (z) => { tz = z; },
    tz: () => tz,
    zoned,
  };
}

// a booking row by its Ref, as { row (1-based), col (heading -> 1-based column), values }
export function findRow(gas, ref) {
  const v = gas.tab('Bookings'), col = {};
  v[0].forEach((h, i) => { col[h] = i + 1; });
  for (let i = 1; i < v.length; i++) if (v[i][col.Ref - 1] === ref) return { row: i + 1, col, values: v[i] };
  return null;
}
