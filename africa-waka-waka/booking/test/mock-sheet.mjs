// node mock-sheet.mjs [port] : a stand-in for the hotel's Google Sheet web app, for tests only.
// It runs booking/google/Code.gs in the fake Apps Script (gas-fake.mjs) and answers the way Google does:
// POST /exec runs doPost and answers with a redirect to the result, which fetch follows by itself, and
// there is no CORS preflight (an OPTIONS request is refused), so the pages must send plain-text bodies.
// The /test/... addresses let the tests reset it, read the passcode and the sent emails, move its clock and age a hold.
import http from 'http';
import { makeGas, findRow } from './gas-fake.mjs';

const PORT = +process.argv[2] || 54322;
let gas, passcode;
// LEAKY=1: the worst case some people report, where a plain-text cell still turns a leading + or = into a formula
function reset() { gas = makeGas({ leaky: !!process.env.LEAKY }); gas.run('onOpen'); gas.run('setupSheet'); passcode = gas.passcode(); }
reset();
const results = new Map();
let n = 0;
const log = process.env.DEBUG ? (...a) => console.log(...a) : () => {};

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const send = (status, body, type = 'application/json', extra = {}) => {
    res.writeHead(status, { 'Content-Type': type, 'Access-Control-Allow-Origin': '*', ...extra });
    res.end(body);
  };
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    try {
      if (req.method === 'OPTIONS') { res.writeHead(405); return res.end(); }
      if (url.pathname === '/exec' && req.method === 'POST') {
        const out = gas.post(body), k = 'r' + (++n);
        log('POST', body.slice(0, 200), '->', out.text.slice(0, 200));
        results.set(k, out);
        return send(302, '', 'text/html; charset=UTF-8', { Location: '/echo?k=' + k });
      }
      if (url.pathname === '/echo' && req.method === 'GET') {
        const k = url.searchParams.get('k'), out = results.get(k);
        results.delete(k);
        return out ? send(200, out.text, out.mime + '; charset=utf-8') : send(404, 'gone', 'text/plain');
      }
      if (url.pathname === '/exec' && req.method === 'GET') return send(200, gas.get(), 'text/plain; charset=utf-8');
      if (url.pathname === '/test/ping') return send(200, '{"ok":true}');
      if (url.pathname === '/test/reset') { reset(); return send(200, '{"ok":true}'); }
      if (url.pathname === '/test/passcode') return send(200, JSON.stringify({ passcode }));
      if (url.pathname === '/test/new-passcode') { passcode = gas.run('newPasscode_'); return send(200, JSON.stringify({ passcode })); }
      if (url.pathname === '/test/skew') { gas.st.skew = +(JSON.parse(body || '{}').ms) || 0; return send(200, '{"ok":true}'); }
      if (url.pathname === '/test/mail') return send(200, JSON.stringify(gas.st.mail));
      if (url.pathname === '/test/logs') return send(200, JSON.stringify(gas.st.logs));
      if (url.pathname === '/test/tab') return send(200, JSON.stringify(gas.tab(url.searchParams.get('name') || 'Bookings')));
      if (url.pathname === '/test/age-hold') {  // the hold on this request ran out a minute ago
        const { ref } = JSON.parse(body || '{}'), at = findRow(gas, ref);
        if (!at) return send(404, '{"error":"no such ref"}');
        const t = new Date(Date.now() + gas.st.skew - 60e3).toISOString();
        gas.sheet('Bookings').getRange(at.row, at.col['Held until (GMT)']).setValue(t.slice(0, 10) + ' ' + t.slice(11, 19));
        return send(200, '{"ok":true}');
      }
      send(404, 'not found', 'text/plain');
    } catch (e) {
      send(500, JSON.stringify({ error: String((e && e.stack) || e) }));
    }
  });
}).listen(PORT, '127.0.0.1', () => console.log('stand-in Google Sheet web app on http://127.0.0.1:' + PORT + '/exec'));
