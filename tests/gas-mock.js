// Simulação mínima dos serviços do Google Apps Script, usada apenas pelos testes locais.
const fs = require('fs');
const vm = require('vm');
const crypto = require('crypto');
const path = require('path');

const TZ = 'America/Sao_Paulo';
function fmtDate(date, tz, pattern) {
  const parts = {};
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
    .formatToParts(date).forEach(p => parts[p.type] = p.value);
  if (parts.hour === '24') parts.hour = '00';
  return pattern.replace('yyyy', parts.year).replace('MM', parts.month).replace('dd', parts.day)
    .replace('HH', parts.hour).replace('mm', parts.minute).replace('ss', parts.second);
}

function createEnv(opts) {
  opts = opts || {};
  const state = { sent: [], props: {}, cache: {}, sheets: {}, order: [], activeUser: opts.activeUser || '' };
  const OWNER = 'owner@clinica.com';

  function display(v, fmt) {
    if (Object.prototype.toString.call(v) === '[object Date]') {
      if (fmt === 'dd/MM/yyyy') return fmtDate(v, TZ, 'dd/MM/yyyy');
      if (fmt === 'dd/MM/yyyy HH:mm') return fmtDate(v, TZ, 'dd/MM/yyyy HH:mm');
      return fmtDate(v, TZ, 'dd/MM/yyyy HH:mm:ss');
    }
    if (v === null || v === undefined) return '';
    return String(v);
  }
  function storeVal(v) {
    if (typeof v === 'string' && v.startsWith("'")) return v.slice(1); // Sheets oculta o apóstrofo
    if (typeof v === 'string' && v.startsWith('=')) throw new Error('FORMULA INJETADA: ' + v);
    return v;
  }

  class Sheet {
    constructor(name) { this.name = name; this.data = []; this.fmt = []; this.maxCols = 26; this.maxRows = 1000; this.protections = []; this.hidden = new Set(); this.charts = []; this.merges = []; }
    getName() { return this.name; }
    getLastRow() { for (let r = this.data.length - 1; r >= 0; r--) if ((this.data[r] || []).some(v => v !== '' && v != null)) return r + 1; return 0; }
    getLastColumn() { let m = 0; this.data.forEach(row => { for (let c = (row || []).length - 1; c >= 0; c--) if (row[c] !== '' && row[c] != null) { m = Math.max(m, c + 1); break; } }); return m; }
    getMaxColumns() { return this.maxCols; }
    getMaxRows() { return this.maxRows; }
    insertRowsAfter(a, n) { this.maxRows += n; }
    setHiddenGridlines() { return this; }
    hideSheet() { this.isHidden = true; return this; }
    isSheetHidden() { return !!this.isHidden; }
    getIndex() { return state.order.indexOf(this.name) + 1; }
    showSheet() { this.isHidden = false; return this; }
    getCharts() { return this.charts.slice(); }
    insertChart(c) { this.charts.push(c); }
    updateChart(c) { this.charts = this.charts.map(x => (x.id === c.id ? c : x)); }
    newChart() { return new ChartBuilder(); }
    insertColumnsAfter(a, n) { this.maxCols += n; }
    getRange(r, c, nr, nc) { return new Range(this, r, c, nr || 1, nc || 1); }
    hideColumns(c) { this.hidden.add(c); }
    setFrozenRows() { return this; } setRowHeight() { return this; } setColumnWidth() { return this; }
    getProtections() { return this.protections; }
    protect() { const p = new Protection(); this.protections.push(p); return p; }
  }
  class Protection {
    constructor() { this.editors = [OWNER, 'other@x.com']; this.warning = false; }
    setDescription() { return this; } setWarningOnly(w) { this.warning = w; return this; }
    addEditor() { return this; } getEditors() { return this.editors.map(e => ({ getEmail: () => e })); }
    removeEditors(list) { const rm = list.map(u => u.getEmail()); this.editors = this.editors.filter(e => !rm.includes(e)); return this; }
    canDomainEdit() { return false; } setDomainEdit() { return this; }
  }
  let chartSeq = 0;
  class ChartBuilder {
    constructor(base) { this.c = base ? JSON.parse(JSON.stringify({ id: base.id, type: base.type, opts: base.opts, pos: base.pos })) : { id: ++chartSeq, opts: {} }; this.c.ranges = base ? base.ranges.slice() : []; }
    setChartType(t) { this.c.type = t; return this; } addRange(r) { this.c.ranges.push(r); return this; } clearRanges() { this.c.ranges = []; return this; }
    setNumHeaders() { return this; } setPosition(r, c) { this.c.pos = [r, c]; return this; } setOption(k, v) { this.c.opts[k] = v; return this; }
    build() { const c = this.c; return { id: c.id, type: c.type, ranges: c.ranges, opts: c.opts, pos: c.pos,
      getOptions: () => ({ get: k => c.opts[k] }), getRanges: () => c.ranges, modify: () => new ChartBuilder(c) }; }
  }
  const colL = n => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
  class Range {
    constructor(sheet, r, c, nr, nc) { Object.assign(this, { sheet, r, c, nr, nc }); }
    _cells(fn) { const out = []; for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) row.push(fn(this.r - 1 + i, this.c - 1 + j)); out.push(row); } return out; }
    _ensure(i) { while (this.sheet.data.length <= i) this.sheet.data.push([]); while (this.sheet.fmt.length <= i) this.sheet.fmt.push([]); }
    getValues() { return this._cells((i, j) => { const v = (this.sheet.data[i] || [])[j]; return v === undefined ? '' : v; }); }
    getValue() { return this.getValues()[0][0]; }
    getDisplayValues() { return this._cells((i, j) => display((this.sheet.data[i] || [])[j], (this.sheet.fmt[i] || [])[j])); }
    setValues(vals) {
      if (vals.length !== this.nr || vals[0].length !== this.nc) throw new Error(`setValues dimensões ${vals.length}x${vals[0].length} != ${this.nr}x${this.nc}`);
      vals.forEach((row, i) => row.forEach((v, j) => { this._ensure(this.r - 1 + i); this.sheet.data[this.r - 1 + i][this.c - 1 + j] = storeVal(v); }));
      return this;
    }
    setValue(v) { return this.setValues([[v]]); }
    setNumberFormat(f) { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) { this._ensure(this.r - 1 + i); this.sheet.fmt[this.r - 1 + i][this.c - 1 + j] = f; } return this; }
    setNumberFormats(fs) { fs.forEach((row, i) => row.forEach((f, j) => { this._ensure(this.r - 1 + i); this.sheet.fmt[this.r - 1 + i][this.c - 1 + j] = f; })); return this; }
    setFontWeight() { return this; } setFontColor() { return this; } setBackground() { return this; } setVerticalAlignment() { return this; } setWrap() { return this; }
    clearContent() { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) { this._ensure(this.r - 1 + i); this.sheet.data[this.r - 1 + i][this.c - 1 + j] = ''; } return this; }
    getRow() { return this.r; }
    getA1Notation() { return colL(this.c) + this.r + ':' + colL(this.c + this.nc - 1) + (this.r + this.nr - 1); }
    merge() { this.sheet.merges.push(this.getA1Notation()); return this; }
    clear() { this.clearContent(); for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) { this._ensure(this.r - 1 + i); this.sheet.fmt[this.r - 1 + i][this.c - 1 + j] = undefined; } return this; }
    setFontSize() { return this; } setHorizontalAlignment() { return this; } setBorder() { return this; }
    createTextFinder(text) {
      const self = this; let entire = false;
      const tf = { matchEntireCell(v) { entire = v; return tf; }, matchCase() { return tf; },
        findNext() {
          const vals = self.getDisplayValues();
          for (let i = 0; i < vals.length; i++) for (let j = 0; j < vals[i].length; j++) {
            if (entire ? vals[i][j] === text : vals[i][j].includes(text)) return new Range(self.sheet, self.r + i, self.c + j, 1, 1);
          }
          return null;
        } };
      return tf;
    }
  }
  const ss = {
    getId: () => 'SS1', getName: () => 'Agendas',
    getSheetByName: n => state.sheets[n] || null,
    insertSheet: n => { const s = new Sheet(n); state.sheets[n] = s; state.order.push(n); return s; },
    getSheets: () => state.order.map(n => state.sheets[n]),
    deleteSheet: s => { delete state.sheets[s.name]; state.order = state.order.filter(n => n !== s.name); },
    setSpreadsheetTimeZone: () => {},
    setActiveSheet: s => { state.active = s.name; return s; },
    moveActiveSheet: pos => { state.order = state.order.filter(n => n !== state.active); state.order.splice(pos - 1, 0, state.active); },
    toast: () => {},
    getEditors: () => [OWNER].map(e => ({ getEmail: () => e }))
  };
  ss.insertSheet('Página1');

  const toBytes = b => Array.from(b).map(x => (x > 127 ? x - 256 : x));
  const ctx = {
    console,
    Charts: { ChartType: { BAR: 'BAR', COLUMN: 'COLUMN' } },
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, openById: () => ss, flush: () => {}, ProtectionType: { SHEET: 'SHEET' }, BorderStyle: { SOLID: 'SOLID' },
      getUi: () => { if (!state.activeUser) throw new Error('sem UI'); return { showModalDialog: (h, title) => { state.dialog = { html: h.html || h.getContent(), title, w: h.w, h: h.h }; }, alert: () => {}, ButtonSet: { OK: 'OK' } }; } },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => (k in state.props ? state.props[k] : null), setProperty: (k, v) => { state.props[k] = String(v); },
      deleteProperty: k => { delete state.props[k]; }, getProperties: () => Object.assign({}, state.props) }) },
    CacheService: { getScriptCache: () => ({
      get: k => (state.cache[k] && state.cache[k].exp > Date.now() ? state.cache[k].v : null),
      put: (k, v, s) => { if (String(v).length > 100000) throw new Error('cache > 100KB'); state.cache[k] = { v: String(v), exp: Date.now() + (s || 600) * 1000 }; },
      remove: k => { delete state.cache[k]; } }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock: () => {}, releaseLock: () => {} }) },
    Session: { getScriptTimeZone: () => TZ, getActiveUser: () => ({ getEmail: () => state.activeUser }), getEffectiveUser: () => ({ getEmail: () => OWNER }) },
    Utilities: {
      formatDate: fmtDate, getUuid: () => crypto.randomUUID(), sleep: () => {},
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, val) => toBytes(crypto.createHash('sha256').update(typeof val === 'string' ? Buffer.from(val, 'utf8') : Buffer.from(val.map(x => x & 0xff))).digest()),
      base64Encode: b => Buffer.from(b.map(x => x & 0xff)).toString('base64'),
      newBlob: s => ({ getBytes: () => toBytes(Buffer.from(s, 'utf8')) })
    },
    MailApp: { sendEmail: o => { if (opts.failMail) throw new Error('Falha SMTP simulada'); state.sent.push(o); }, getRemainingDailyQuota: () => 100 },
    ScriptApp: { getService: () => ({ getUrl: () => 'http://localhost:8787/exec' }) },
    ContentService: { MimeType: { CSV: 'text/csv' }, createTextOutput: t => { const o = { text: t, setMimeType() { return o; }, downloadAsFile(n) { o.file = n; return o; } }; return o; } },
    HtmlService: {
      XFrameOptionsMode: { DEFAULT: 'DEFAULT' },
      createHtmlOutputFromFile: name => ({ getContent: () => fs.readFileSync(path.join(opts.srcDir, name + '.html'), 'utf8') }),
      createHtmlOutput: html => { const o = { html, setTitle() { return o; }, addMetaTag() { return o; }, setWidth() { return o; }, setHeight() { return o; }, getContent: () => html }; return o; },
      createTemplateFromFile: name => {
        const src = fs.readFileSync(path.join(opts.srcDir, name + '.html'), 'utf8');
        const t = { evaluate() {
          const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
          const out = src.replace(/<\?!=\s*([\s\S]*?)\s*;?\s*\?>/g, (m, expr) => String(vm.runInContext(expr, context)))
            .replace(/<\?=\s*([\s\S]*?)\s*;?\s*\?>/g, (m, expr) => esc(vm.runInContext(expr, context)));
          const o = { html: out, setTitle() { return o; }, addMetaTag() { return o; }, setXFrameOptionsMode() { return o; }, setWidth(w) { o.w = w; return o; }, setHeight(h) { o.h = h; return o; }, getContent: () => out };
          return o;
        } };
        return new Proxy(t, { set(target, k, v) { context[k] = v; return true; }, get(target, k) { return target[k]; } });
      }
    }
  };
  const context = vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(opts.srcDir, 'Code.gs'), 'utf8'), context, { filename: 'Code.gs' });
  return { ctx: context, state, ss, run: (code) => vm.runInContext(code, context) };
}
module.exports = { createEnv, fmtDate };
