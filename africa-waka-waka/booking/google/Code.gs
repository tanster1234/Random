/* Africa Waka Waka: the website's booking requests, kept in this Google Sheet.
   Paste this whole file into Extensions > Apps Script, replacing what is there, then follow README.md (booking/google/).
   Made by booking/build.sh from js/booking-rules.js (the booking rules, the same code the website runs) and booking/google/server.js. */

/* ---------- Africa Waka Waka · the booking rules, in one place ----------
   Run by the reception page's demo and the booking drawer's demo in the browser (js/booking-store.js), and by the hotel's
   Google Sheet script (booking/google/Code.gs, built from this file and booking/google/server.js by booking/build.sh).
   Each call takes the state
     s = { rooms: [{ key, name, rate_usd, rooms, sleeps }], settings: { hold_hours, max_nights, counts_set_at }, bookings: [...] },
   checks its input, changes s in place and returns its answer, or throws an Error whose .code says why.

   A room is off sale on a night once confirmed bookings, plus requests still on hold, use every room of that type.
   Requests hold at most half the rooms of a type on a night (rounded down), so a one-room type is never held.
   The room counts below are the hotel's own (Tanmay, 30 Nov 2026), so they count from the start: COUNTS_FROM stands in for
   "saved" until reception saves counts on /admin. With settings.counts_set_at empty, nothing is ever shown as fully booked. */
var AWWRules = (function () {
  /* Rates confirmed by the hotel, September 2026. Rooms: 2 Deluxe, 2 Pool View and 1 Executive Suite, 5 in all (from the hotel
     through Tanmay, 30 Nov 2026; he called the first two "Deluxe Suites" and "Pool View Suites"). */
  var ROOMS = [
    { key: 'deluxe', name: 'Deluxe Single Room', rate_usd: 115, rooms: 2, sleeps: 2 },
    { key: 'balcony', name: 'Deluxe Single Room · Balcony, Pool View', rate_usd: 125, rooms: 2, sleeps: 2 },
    { key: 'suite', name: 'Executive Suite · Resort View', rate_usd: 145, rooms: 1, sleeps: 5 }
  ];
  var COUNTS_FROM = '2026-11-30T22:06:22.000Z';  /* when the hotel's counts came in: they count as saved from then */
  var MAX_NIGHTS = 60, DAYS_AHEAD = 548;  /* the booking drawer's own limits: 60 nights, 18 months ahead */
  var ADULTS = [1, 5], CHILDREN = [0, 4];
  /* who a booking came from. web = the website's booking drawer; the rest are added by reception */
  var SOURCES = ['web', 'phone', 'walk-in', 'booking.com', 'expedia', 'other'];
  var OTA = { 'booking.com': 'Booking.com', expedia: 'Expedia', other: 'another website' };

  function err(code, detail) { var e = new Error(code); e.code = code; if (detail != null) e.detail = detail; return e; }

  /* whole days as numbers, in UTC, so clocks and summer time never move a date */
  var ISO = /^\d{4}-\d{2}-\d{2}$/;
  function dn(s) { var p = String(s).split('-'); return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 864e5); }
  function nd(n) { return new Date(n * 864e5).toISOString().slice(0, 10); }
  function today() { return new Date().toISOString().slice(0, 10); }  /* Sierra Leone keeps GMT all year, so its date is the UTC date */

  function fresh() {
    return { rooms: ROOMS.map(function (r) { return { key: r.key, name: r.name, rate_usd: r.rate_usd, rooms: r.rooms, sleeps: r.sleeps }; }),
             settings: { hold_hours: 24, max_nights: MAX_NIGHTS, counts_set_at: COUNTS_FROM }, bookings: [] };
  }
  function room(s, key) { for (var i = 0; i < s.rooms.length; i++) if (s.rooms[i].key === key) return s.rooms[i]; return null; }
  function limited(s) { return !!s.settings.counts_set_at; }  /* counts saved: the website can say "fully booked" */
  function sleeps(r) { if (r.sleeps > 0) return r.sleeps; for (var i = 0; i < ROOMS.length; i++) if (ROOMS[i].key === r.key) return ROOMS[i].sleeps; return 5; }
  function holding(b, now) { return b.status === 'confirmed' || (b.status === 'pending' && !!b.hold_until && Date.parse(b.hold_until) > now); }
  function count(s, key, a, z, test) {  /* the most bookings passing test on any one night from a to z */
    var most = 0;
    for (var n = a; n < Math.max(z, a + 1); n++) {
      var c = 0;
      for (var i = 0; i < s.bookings.length; i++) {
        var b = s.bookings[i];
        if (b.room === key && dn(b.check_in) <= n && dn(b.check_out) > n && test(b)) c++;
      }
      if (c > most) most = c;
    }
    return most;
  }
  function taken(s, key, a, z, skip) { var now = Date.now(); return count(s, key, a, z, function (b) { return b.id !== skip && holding(b, now); }); }
  function held(s, key, a, z) {
    var now = Date.now();
    return count(s, key, a, z, function (b) { return b.status === 'pending' && b.hold_until && Date.parse(b.hold_until) > now; });
  }
  /* nights a type is over its count, for a warning when reception records a booking that came from another website */
  function overNights(s, key, a, z) {
    var r = room(s, key), out = [];
    if (!r || !limited(s)) return out;
    for (var n = a; n < z; n++) if (taken(s, key, n, n + 1) > r.rooms) out.push(nd(n));
    return out;
  }
  /* the same number however it is written: 090 417 670, +232 90 417670 and 0023290417670 */
  function phoneKey(v) {
    var d = String(v || '').replace(/\D/g, '');
    if (/^00/.test(d)) d = d.slice(2); else if (/^0\d{8}$/.test(d)) d = '232' + d.slice(1); else if (/^\d{8}$/.test(d)) d = '232' + d;
    return d;
  }
  var EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
  /* staff: reception may record a stay that has already begun (a guest from Booking.com who arrived last night) */
  function checkDates(s, ci, co, staff) {
    if (!ISO.test(ci || '') || !ISO.test(co || '') || dn(co) <= dn(ci) || nd(dn(ci)) !== ci || nd(dn(co)) !== co) throw err('bad_dates');
    var t = dn(today());
    if (staff ? dn(co) <= t || dn(ci) < t - 60 : dn(ci) < t) throw err('past_dates');
    if (dn(co) - dn(ci) > (s.settings.max_nights || MAX_NIGHTS)) throw err('too_long');
    if (dn(ci) > t + DAYS_AHEAD) throw err('too_far');
  }
  function line(v, max, code) {  /* one line of text, or null */
    v = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
    if (!v) return null;
    if (v.length > max || /[\u0000-\u001f\u007f<>{}]/.test(v)) throw err(code);
    return v;
  }
  function cleanName(v) { v = line(v, 80, 'bad_name'); if (!v) throw err('bad_name'); return v; }
  function cleanPhone(v) {
    v = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
    if (!v) return null;
    var d = v.replace(/\D/g, '');
    if (!/^\+?[0-9 ().-]+$/.test(v) || d.length < 7 || d.length > 15 || v.length > 32) throw err('bad_phone');
    return v;
  }
  function cleanEmail(v, required) {
    v = String(v == null ? '' : v).trim();
    if (!v) { if (required) throw err('bad_email'); return null; }
    if (v.length > 120 || !EMAIL.test(v)) throw err('bad_email');
    return v;
  }
  function cleanNote(v, max) {
    v = String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    if (!v) return null;
    if (v.length > (max || 600) || /[<>\u0000-\u0009\u000b-\u001f\u007f]/.test(v)) throw err('bad_note');
    return v;
  }
  function party(r, adults, children) {
    var a = +adults, c = +(children || 0);
    if (!(a >= ADULTS[0] && a <= ADULTS[1]) || a % 1 || !(c >= CHILDREN[0] && c <= CHILDREN[1]) || c % 1) throw err('bad_guests');
    if (r && a + c > sleeps(r)) throw err('too_many_guests', { room: r.name, sleeps: sleeps(r) });
    return { adults: a, children: c, guests: a + c };
  }
  function newRef(s) {
    var A = 'ACDEFGHJKMNPQRTUVWXY34679', r;
    do { r = 'AWW-'; for (var i = 0; i < 6; i++) r += A.charAt(Math.floor(Math.random() * A.length)); }
    while (s.bookings.some(function (b) { return b.ref === r; }));
    return r;
  }
  function uid() { return 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
  function bjson(s, b) {
    var r = room(s, b.room), n = dn(b.check_out) - dn(b.check_in);
    return { id: b.id, ref: b.ref, room: b.room, room_name: r ? r.name : b.room, check_in: b.check_in, check_out: b.check_out,
      nights: n, guests: b.guests, adults: b.adults, children: b.children, name: b.name, phone: b.phone, email: b.email,
      arrival: b.arrival, flight: b.flight, pickup: !!b.pickup, note: b.note, ota_ref: b.ota_ref,
      rate_usd: b.rate_usd, total_usd: Math.round(b.rate_usd * n * 100) / 100, source: b.source, status: b.status, payment_status: b.payment_status,
      hold_until: b.hold_until, created_at: b.created_at, decided_at: b.decided_at,
      rooms_left: !r ? 0 : limited(s) ? r.rooms - taken(s, b.room, dn(b.check_in), dn(b.check_out), b.id) : null };
  }

  /* reception's view. from: the calendar's first night, from today to as far ahead as guests can book; none means today */
  function overview(s, days, from) {
    var t = today(), tn = dn(t), d = Math.min(Math.max(+days || 14, 1), 62), nights = [];
    var f = ISO.test(from || '') ? Math.min(Math.max(dn(from), tn), tn + DAYS_AHEAD) : tn;
    for (var i = 0; i < d; i++) {
      var left = {}, booked = {};
      s.rooms.forEach(function (r) { booked[r.key] = taken(s, r.key, f + i, f + i + 1); left[r.key] = r.rooms - booked[r.key]; });
      nights.push({ date: nd(f + i), left: left, booked: booked });
    }
    /* ties keep the order the bookings were made in (a sheet keeps times to the second) */
    var at = s.bookings.map(function (b, i) { return { b: b, i: i }; });
    var req = at.filter(function (x) { return x.b.status === 'pending'; })
      .sort(function (x, y) { return x.b.created_at < y.b.created_at ? 1 : x.b.created_at > y.b.created_at ? -1 : y.i - x.i; })
      .map(function (x) { return x.b; });
    var waiting = req.length;
    req = req.slice(0, 100);
    var up = at.filter(function (x) { return x.b.status === 'confirmed' && dn(x.b.check_out) > tn; })
      .sort(function (x, y) {
        var a = x.b, b = y.b;
        return a.check_in < b.check_in ? -1 : a.check_in > b.check_in ? 1 : a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : x.i - y.i;
      })
      .map(function (x) { return x.b; }).slice(0, 300);
    return {
      today: t, now: new Date().toISOString(), days_ahead: DAYS_AHEAD,
      settings: { hold_hours: s.settings.hold_hours, max_nights: s.settings.max_nights, counts_set_at: s.settings.counts_set_at },
      rooms: s.rooms.map(function (r) { return { key: r.key, name: r.name, rate_usd: r.rate_usd, rooms: r.rooms, sleeps: sleeps(r) }; }),
      requests: req.map(function (b) { return bjson(s, b); }),
      requests_total: waiting,
      upcoming: up.map(function (b) { return bjson(s, b); }),
      nights: nights
    };
  }
  /* the booking drawer: what is left of each type for these dates (left is null while the counts aren't set) */
  function availability(s, ci, co) {
    checkDates(s, ci, co);
    var on = limited(s);
    return { nights: dn(co) - dn(ci), counts_set: on, rooms: s.rooms.map(function (r) {
      return { key: r.key, name: r.name, rate_usd: r.rate_usd, sleeps: sleeps(r), left: on ? Math.max(r.rooms - taken(s, r.key, dn(ci), dn(co)), 0) : null };
    }) };
  }
  /* a guest's request from the booking drawer */
  function request(s, o) {
    o = o || {};
    checkDates(s, o.check_in, o.check_out);
    var r = room(s, o.room); if (!r) throw err('no_room');
    var p = party(r, o.adults, o.children), name = cleanName(o.name), email = cleanEmail(o.email, true), phone = cleanPhone(o.phone);
    var arrival = String(o.arrival == null ? '' : o.arrival).trim() || null;
    if (arrival && !/^([01]\d|2[0-3]):[0-5]\d$/.test(arrival)) throw err('bad_note');
    var flight = line(o.flight, 20, 'bad_note'), note = cleanNote(o.note, 600);
    var since = Date.now() - 864e5, mail = email.toLowerCase(), digits = phone ? phoneKey(phone) : null;
    var waiting = s.bookings.filter(function (b) { return b.status === 'pending' && Date.parse(b.created_at) > since; });
    if (waiting.length >= 300) throw err('busy');
    if (waiting.filter(function (b) { return String(b.email || '').toLowerCase() === mail || (digits && b.phone && phoneKey(b.phone) === digits); }).length >= 3) throw err('too_many');
    var a = dn(o.check_in), z = dn(o.check_out), on = limited(s);
    if (on && r.rooms - taken(s, r.key, a, z) < 1) throw err('sold_out');
    var hold = +s.settings.hold_hours || 0;
    var until = on && hold > 0 && held(s, r.key, a, z) < Math.floor(r.rooms / 2) ? new Date(Date.now() + hold * 3600e3).toISOString() : null;
    var b = { id: uid(), ref: newRef(s), room: r.key, check_in: o.check_in, check_out: o.check_out, guests: p.guests, adults: p.adults, children: p.children,
      name: name, phone: phone, email: email, arrival: arrival, flight: flight, pickup: !!o.pickup, note: note, ota_ref: null,
      rate_usd: r.rate_usd, source: 'web', status: 'pending', payment_status: 'unpaid',
      hold_until: until, created_at: new Date().toISOString(), decided_at: null };
    s.bookings.push(b);
    return { ref: b.ref, room: r.key, room_name: r.name, nights: z - a, rate_usd: r.rate_usd, total_usd: r.rate_usd * (z - a), hold_until: until };
  }
  /* reception: confirm or decline a request, or cancel a confirmed booking */
  function decide(s, id, action) {
    var b = null;
    for (var i = 0; i < s.bookings.length; i++) if (s.bookings[i].id === id) b = s.bookings[i];
    if (!b) throw err('not_found');
    var now = new Date().toISOString(), r = room(s, b.room);
    if (action === 'confirm') {
      if (b.status !== 'pending') throw err('not_pending');
      if (!r || (limited(s) && r.rooms - taken(s, b.room, dn(b.check_in), dn(b.check_out), b.id) < 1)) throw err('sold_out');
      b.status = 'confirmed'; b.hold_until = null; b.decided_at = now;
    } else if (action === 'decline') {
      if (b.status !== 'pending') throw err('not_pending');
      b.status = 'declined'; b.hold_until = null; b.decided_at = now;
    } else if (action === 'cancel') {
      if (b.status !== 'confirmed') throw err('not_confirmed');
      b.status = 'cancelled'; b.decided_at = now;
    } else throw err('server');
    return bjson(s, b);
  }
  /* reception: the real room counts and how long a request holds its room */
  function setRooms(s, counts, holdHours) {
    var tn = dn(today());
    counts = counts && typeof counts === 'object' ? counts : {};
    Object.keys(counts).forEach(function (k) {
      var v = counts[k];
      if ((typeof v !== 'number' && typeof v !== 'string') || !/^[0-9]{1,3}$/.test(String(v)) || +v > 500) throw err('bad_count');
      var r = room(s, k); if (!r) throw err('no_room');
      var peak = 0, peakDay = null, per = {};
      s.bookings.forEach(function (b) {
        if (b.room !== k || b.status !== 'confirmed' || dn(b.check_out) <= tn) return;
        for (var n = Math.max(dn(b.check_in), tn); n < dn(b.check_out); n++) per[n] = (per[n] || 0) + 1;
      });
      Object.keys(per).map(Number).sort(function (a, b) { return a - b; }).forEach(function (n) { if (per[n] > peak) { peak = per[n]; peakDay = n; } });
      if (peak > +v) throw err('below_booked', { room: r.name, date: nd(peakDay), booked: peak });
    });
    if (holdHours != null && (!(+holdHours >= 0 && +holdHours <= 168) || +holdHours % 1)) throw err('bad_hold');
    Object.keys(counts).forEach(function (k) { room(s, k).rooms = +counts[k]; });
    if (holdHours != null) {
      s.settings.hold_hours = +holdHours;
      s.bookings.forEach(function (b) {  /* a shorter hold time shortens the holds already running */
        if (b.status !== 'pending' || !b.hold_until) return;
        var cap = Date.parse(b.created_at) + holdHours * 3600e3;
        if (cap < Date.parse(b.hold_until)) b.hold_until = new Date(cap).toISOString();
      });
    }
    s.settings.counts_set_at = new Date().toISOString();
    return overview(s, 14);
  }
  /* reception: a booking made by phone, at the desk, or on Booking.com, Expedia or another website. It is confirmed at once.
     A booking from another website has already been sold there, so it is saved even when the room type is full here;
     the answer then lists the nights that are over, so reception can move someone. */
  function addBooking(s, o) {
    o = o || {};
    checkDates(s, o.check_in, o.check_out, true);
    var src = String(o.source || 'phone');
    if (SOURCES.indexOf(src) < 1) throw err('bad_source');
    var ota = !!OTA[src];
    var r = room(s, o.room); if (!r) throw err('no_room');
    var p = party(null, o.adults == null ? o.guests : o.adults, o.children);  /* reception can seat more than the website offers */
    var name = cleanName(o.name), phone = cleanPhone(o.phone), email = cleanEmail(o.email, false), note = cleanNote(o.note, 300);
    var ref = line(o.ota_ref, 40, 'bad_ota_ref');
    if (ota && src !== 'other' && !ref) throw err('bad_ota_ref');
    if (ref) {
      var same = s.bookings.filter(function (b) { return b.source === src && b.ota_ref && b.ota_ref.toLowerCase() === ref.toLowerCase() && b.status !== 'cancelled' && b.status !== 'declined'; })[0];
      if (same) throw err('duplicate', { ref: same.ref, name: same.name });
    }
    var a = dn(o.check_in), z = dn(o.check_out);
    if (!ota && limited(s) && r.rooms - taken(s, r.key, a, z) < 1) throw err('sold_out');
    var rate = r.rate_usd, paid = String(o.total_usd == null ? '' : o.total_usd).replace(/[$,\s]/g, '');
    if (paid !== '') {
      if (!/^\d{1,6}(\.\d{1,2})?$/.test(paid)) throw err('bad_total');
      rate = Math.round(+paid / (z - a) * 100) / 100;
    }
    var now = new Date().toISOString();
    var b = { id: uid(), ref: newRef(s), room: r.key, check_in: o.check_in, check_out: o.check_out, guests: p.guests, adults: p.adults, children: p.children,
      name: name, phone: phone, email: email, arrival: null, flight: null, pickup: false, note: note, ota_ref: ref,
      rate_usd: rate, source: src, status: 'confirmed', payment_status: 'unpaid',
      hold_until: null, created_at: now, decided_at: now };
    s.bookings.push(b);
    var out = bjson(s, b);
    out.over = overNights(s, r.key, a, z);
    return out;
  }

  return { ROOMS: ROOMS, COUNTS_FROM: COUNTS_FROM, SOURCES: SOURCES, OTA: OTA, MAX_NIGHTS: MAX_NIGHTS, DAYS_AHEAD: DAYS_AHEAD, ADULTS: ADULTS, CHILDREN: CHILDREN,
    fresh: fresh, err: err, dn: dn, nd: nd, today: today, room: room, phoneKey: phoneKey, bjson: bjson, limited: limited,
    availability: availability, request: request, overview: overview, decide: decide, setRooms: setRooms, addBooking: addBooking };
})();

/* ================= Africa Waka Waka · the booking service: this spreadsheet, answering the website =================
   The booking drawer asks it which rooms are free and sends it requests. The reception page (/admin on the website) signs in
   with the reception passcode to confirm or decline requests, add phone, walk-in, Booking.com and Expedia bookings and set
   the room counts. The emails to the hotel and to the guest are still sent by book.php on the website; this script can send
   an alert as well (Settings tab, Alert email). Everything is kept in three tabs:
     Bookings  one row per request or booking (columns are found by their heading, so they can be moved or added to)
     Rooms     each room type, its price a night and how many rooms the hotel has
     Settings  hold hours, when the counts were saved, who gets the alert emails, the reception page's address
   Setup, updates and limits: README.md next to this file. */

var TABS = { bookings: 'Bookings', rooms: 'Rooms', settings: 'Settings' };
var COLS = [
  ['ref', 'Ref'], ['status', 'Status'], ['room', 'Room'], ['check_in', 'Check-in'], ['check_out', 'Check-out'], ['nights', 'Nights'],
  ['adults', 'Adults'], ['children', 'Children'], ['name', 'Name'], ['phone', 'Phone'], ['email', 'Email'], ['source', 'Source'],
  ['ota_ref', 'Booking.com / Expedia number'], ['pickup', 'Airport pickup'], ['arrival', 'Flight lands'], ['flight', 'Flight'], ['note', 'Note'],
  ['payment_status', 'Payment'], ['rate_usd', 'Price a night ($)'], ['total_usd', 'Total ($)'],
  ['hold_until', 'Held until (GMT)'], ['created_at', 'Received (GMT)'], ['decided_at', 'Answered (GMT)'], ['id', 'ID']
];
var NUMBER_COLS = { nights: 1, adults: 1, children: 1, rate_usd: 1, total_usd: 1 };  /* every other column holds text, exactly as written */
var ROOM_COLS = [['key', 'Key'], ['name', 'Room'], ['rate_usd', 'Price a night ($)'], ['rooms', 'Rooms'], ['sleeps', 'Sleeps']];
var SETTINGS = [
  ['hold_hours', 'Hold hours', 24, 'How long a new request keeps its room off sale while reception decides. Set on the reception page.'],
  ['counts_set_at', 'Room counts saved (GMT)', AWWRules.COUNTS_FROM.slice(0, 10) + ' ' + AWWRules.COUNTS_FROM.slice(11, 19), 'When the room counts on the Rooms tab were last saved. Empty = the website never shows a room as fully booked.'],
  ['alert_email', 'Alert email', 'off', 'book.php on the website already emails each request to the hotel. To get an extra alert from this sheet, put addresses here (separate several with commas). off = no extra alert.'],
  ['reception_page', 'Reception page', 'https://africawakawaka.com/admin/', 'The link in the alert emails.']
];
var STATUSES = ['pending', 'confirmed', 'declined', 'cancelled'], PAYMENTS = ['unpaid', 'deposit', 'paid'], SOURCES = AWWRules.SOURCES;
var SOURCE_ALIAS = { 'booking': 'booking.com', 'bookingcom': 'booking.com', 'booking .com': 'booking.com', 'hotels.com': 'expedia', 'walkin': 'walk-in', 'walk in': 'walk-in' };
var AUTO = '0.###############';  /* the sheet's own "automatic" number format */
var SESSION_DAYS = 30;
var MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/* ---------- the website's calls ---------- */
function doGet() {
  return ContentService.createTextOutput('Africa Waka Waka bookings: this address works. Put it in booking-config.js on the website.');
}
function doPost(e) {
  var out;
  try {
    var raw = (e && e.postData && e.postData.contents) || '';
    if (raw.length > 8000) throw AWWRules.err('server');
    var q = JSON.parse(raw || '{}');
    var a = q && q.args && typeof q.args === 'object' && !Array.isArray(q.args) ? q.args : {};
    out = { ok: answer_(String((q && q.a) || ''), a, q && q.token) };
  } catch (x) {
    if (!x || !x.code) console.error('booking service: ' + (x && x.stack || x));
    out = { error: (x && x.code) || 'server' };
    if (x && x.detail != null) out.detail = x.detail;
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}
function answer_(action, a, token) {
  var R = AWWRules;
  switch (action) {
    case 'availability': return R.availability(read_().s, a.check_in, a.check_out);
    case 'request':
      var made = null, mail = null;
      made = change_(function (s, st) { var r = R.request(s, a); mail = alertFor_(st, s, s.bookings[s.bookings.length - 1]); return r; });
      if (mail) sendAlert_(mail);  /* after the lock is let go: email is the slow part */
      return made;
    case 'signIn': return signIn_(a.passcode);
    case 'overview': staff_(token); return R.overview(read_().s, a.days, a.from);
    case 'decide': staff_(token); return change_(function (s) { return R.decide(s, String(a.id || ''), a.action); });
    case 'setRooms': staff_(token); return change_(function (s) { return R.setRooms(s, a.counts, a.hold_hours == null ? null : a.hold_hours); });
    case 'addBooking': staff_(token); return change_(function (s) { return R.addBooking(s, a); });
  }
  throw R.err('server');
}

/* ---------- reading and writing the tabs ---------- */
function book_() {
  /* this script's own spreadsheet, by the ID that "Set up this sheet" saved: Google gives a web app no active spreadsheet
     (getActiveSpreadsheet works only from the sheet's menu, the script editor and triggers) */
  var id = prop_('aww_sheet'), ss = null;
  try { ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet(); } catch (e) { ss = null; }
  if (!ss) {
    console.error(id ? 'The booking spreadsheet ' + id + ' could not be opened. In the spreadsheet, choose Bookings > Set up this sheet again.'
      : 'The booking sheet is not set up. In the spreadsheet, choose Bookings > Set up this sheet.');
    throw AWWRules.err('server');
  }
  return ss;
}
function tab_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh) { console.error('The ' + name + ' tab is missing. Choose Bookings > Set up this sheet.'); throw AWWRules.err('server'); }
  return sh;
}
function isDate_(v) { return Object.prototype.toString.call(v) === '[object Date]'; }
function heads_(row) {
  var h = {};
  (row || []).forEach(function (v, i) { var k = String(v).trim().toLowerCase(); if (k && !(k in h)) h[k] = i; });
  return h;
}
function cols_(row, list, tabName) {
  var h = heads_(row), c = {};
  list.forEach(function (x) {
    var i = h[x[1].toLowerCase()];
    if (i == null) { console.error('The ' + tabName + ' tab has no "' + x[1] + '" column. Choose Bookings > Set up this sheet.'); throw AWWRules.err('server'); }
    c[x[0]] = i;
  });
  return c;
}
/* a date cell as 2026-12-23, or null. Besides a real date, it reads the ways a date gets typed into a plain-text cell:
   2026-12-23, 23/12/2026 or 23.12.26 (day first, as in Sierra Leone), 23 Dec 2026, Dec 23, 2026, with or without a weekday */
function day_(v, tz) {
  if (isDate_(v)) return isNaN(v.getTime()) ? null : Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  if (typeof v === 'number') return v > 36000 && v < 80000 && v % 1 === 0 ? AWWRules.nd(v - 25569) : null;  /* a date as Sheets counts days */
  v = String(v == null ? '' : v).trim().toLowerCase().replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+/, '');
  var x, y, m, d;
  if ((x = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v))) { y = +x[1]; m = +x[2]; d = +x[3]; }
  else if ((x = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4}|\d{2})$/.exec(v))) { d = +x[1]; m = +x[2]; y = +x[3]; }
  else if ((x = /^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})\.?,?\s+(\d{4}|\d{2})$/.exec(v))) { d = +x[1]; m = month_(x[2]); y = +x[3]; }
  else if ((x = /^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4}|\d{2})$/.exec(v))) { m = month_(x[1]); d = +x[2]; y = +x[3]; }
  else return null;
  if (y < 100) y += 2000;
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 2000 && y <= 2200)) return null;
  var iso = y + '-' + ('0' + m).slice(-2) + '-' + ('0' + d).slice(-2);
  return AWWRules.nd(AWWRules.dn(iso)) === iso ? iso : null;  /* 31/02 is not a date */
}
function month_(w) {
  for (var i = 0; i < 12; i++) if (MONTHS[i].indexOf(w) === 0 && w.length >= 3) return i + 1;
  return 0;
}
function iso_(v) {  /* a time cell (GMT) as an ISO time, or null */
  if (isDate_(v)) return isNaN(v.getTime()) ? null : v.toISOString();
  v = String(v == null ? '' : v).trim();
  if (!v) return null;
  var m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?Z?$/.exec(v);
  if (m) return m[1] + 'T' + m[2] + ':' + m[3] + ':' + (m[4] || '00') + '.' + ((m[5] || '') + '000').slice(0, 3) + 'Z';
  return null;
}
function stamp_(iso) { return iso ? String(iso).slice(0, 10) + ' ' + String(iso).slice(11, 19) : ''; }
function word_(v, list, alias) {
  v = String(v == null ? '' : v).trim().toLowerCase();
  if (alias && alias[v]) v = alias[v];
  return list.indexOf(v) >= 0 ? v : null;
}
function rows_(sh, n) { if (sh.getMaxRows() < n) sh.insertRowsAfter(sh.getMaxRows(), n - sh.getMaxRows()); }  /* make sure row n exists */
function hex_(bytes) { return bytes.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join(''); }
function sha_(text) { return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text), Utilities.Charset.UTF_8)); }

/* everything the rules need, from the three tabs; st also remembers where each booking came from, to write back only what changed */
function read_(ss) {
  ss = ss || book_();
  var tz = ss.getSpreadsheetTimeZone() || 'Africa/Freetown';
  var st = { ss: ss, s: { rooms: [], settings: { hold_hours: 24, max_nights: AWWRules.MAX_NIGHTS, counts_set_at: null }, bookings: [] } };

  var rs = tab_(ss, TABS.rooms), rv = rs.getDataRange().getValues(), rc = cols_(rv[0], ROOM_COLS.slice(0, 4), TABS.rooms);
  rc.sleeps = heads_(rv[0]).sleeps;  /* optional: without it, each type sleeps what the website says */
  st.rooms = { sheet: rs, col: rc, row: {}, was: {} };
  for (var i = 1; i < rv.length; i++) {
    var key = String(rv[i][rc.key]).trim().toLowerCase();
    if (!key || st.rooms.row[key]) continue;
    var n = Math.floor(+rv[i][rc.rooms]), rate = +rv[i][rc.rate_usd], sl = rc.sleeps == null ? 0 : Math.floor(+rv[i][rc.sleeps]);
    st.s.rooms.push({ key: key, name: String(rv[i][rc.name]).trim() || key, rate_usd: rate >= 0 ? rate : 0, rooms: n >= 0 ? n : 0, sleeps: sl > 0 ? sl : 0 });
    st.rooms.row[key] = i + 1; st.rooms.was[key] = n >= 0 ? n : 0;
  }

  var ts = tab_(ss, TABS.settings), tv = ts.getDataRange().getValues(), labels = {};
  st.settings = { sheet: ts, row: {}, was: {} };
  for (var j = 0; j < tv.length; j++) labels[String(tv[j][0]).trim().toLowerCase()] = j;
  SETTINGS.forEach(function (x) {
    var at = labels[x[1].toLowerCase()];
    if (at == null) return;
    st.settings.row[x[0]] = at + 1;
    var v = tv[at][1];
    if (x[0] === 'hold_hours') { var h = String(v).trim() === '' ? 24 : +v; st.s.settings.hold_hours = h >= 0 && h <= 168 && h % 1 === 0 ? h : 24; }
    else if (x[0] === 'counts_set_at') st.s.settings.counts_set_at = iso_(v);
    else st.settings[x[0]] = String(v == null ? '' : v).trim();
  });
  st.settings.was = { hold_hours: st.s.settings.hold_hours, counts_set_at: st.s.settings.counts_set_at };

  var bs = tab_(ss, TABS.bookings), bv = bs.getDataRange().getValues(), bc = cols_(bv[0], COLS, TABS.bookings);
  st.bookings = { sheet: bs, col: bc, width: Math.max(bv[0].length, 1), values: bv, rows: [], was: [], loaded: 0, last: lastOwn_(bv, own_(bc)) };
  var byName = {};
  st.s.rooms.forEach(function (r) { byName[r.key] = r.key; byName[r.name.toLowerCase()] = r.key; });
  for (var k = 1; k < bv.length; k++) {
    var row = bv[k], get = function (c) { return row[bc[c]]; };
    var status = word_(get('status'), STATUSES, { canceled: 'cancelled' });
    var ci = day_(get('check_in'), tz), co = day_(get('check_out'), tz);
    if (!status || !ci || !co || AWWRules.dn(co) <= AWWRules.dn(ci)) {  /* blank or unreadable rows count for nothing */
      if (status && String(get('check_in')).trim() + String(get('check_out')).trim())
        console.warn('Bookings row ' + (k + 1) + ' counts for nothing: its dates can\'t be read. Type them like 2026-11-28 or 28/11/2026, with check-out after check-in.');
      continue;
    }
    var roomText = String(get('room')).trim(), roomKey = byName[roomText.toLowerCase()] || roomText;
    var ad = Math.max(1, Math.floor(+get('adults')) || 1), ch = Math.max(0, Math.floor(+get('children')) || 0);
    var b = {
      id: String(get('id')).trim(), ref: String(get('ref')).trim(), room: roomKey, check_in: ci, check_out: co,
      adults: ad, children: ch, guests: ad + ch, name: String(get('name')).trim(),
      phone: String(get('phone')).trim() || null, email: String(get('email')).trim() || null, note: String(get('note')).trim() || null,
      ota_ref: String(get('ota_ref')).trim() || null, pickup: /^(yes|y|true|1)$/i.test(String(get('pickup')).trim()),
      arrival: String(get('arrival')).trim() || null, flight: String(get('flight')).trim() || null,
      rate_usd: +get('rate_usd') >= 0 && String(get('rate_usd')).trim() !== '' ? +get('rate_usd') : (AWWRules.room(st.s, roomKey) || { rate_usd: 0 }).rate_usd,
      source: word_(get('source'), SOURCES, SOURCE_ALIAS) || 'phone', status: status, payment_status: word_(get('payment_status'), PAYMENTS) || 'unpaid',
      hold_until: status === 'pending' ? iso_(get('hold_until')) : null, created_at: iso_(get('created_at')), decided_at: iso_(get('decided_at'))
    };
    /* a row typed in by hand has no ID: give it one from its contents, the same on every call until the row changes */
    if (!b.id) b.id = 'm' + sha_([b.ref, b.name, b.room, ci, co, b.status, b.created_at].join('|')).slice(0, 15);
    st.s.bookings.push(b); st.bookings.rows.push(k + 1); st.bookings.was.push(JSON.stringify(cells_(st.s, b)));
  }
  st.bookings.loaded = st.s.bookings.length;
  return st;
}
function cells_(s, b) {  /* a booking as the Bookings tab shows it */
  var n = AWWRules.dn(b.check_out) - AWWRules.dn(b.check_in), r = AWWRules.room(s, b.room), out = {};
  COLS.forEach(function (x) {
    var k = x[0], v;
    if (k === 'room') v = r ? r.name : b.room;
    else if (k === 'nights') v = n;
    else if (k === 'total_usd') v = Math.round(b.rate_usd * n * 100) / 100;
    else if (k === 'pickup') v = b.pickup ? 'yes' : (b.source === 'web' ? 'no' : '');
    else if (k === 'hold_until' || k === 'created_at' || k === 'decided_at') v = stamp_(b[k]);
    else v = b[k] == null ? '' : b[k];
    out[k] = NUMBER_COLS[k] ? v : String(v);
  });
  return out;
}
function write_(st) {
  var s = st.s, B = st.bookings, sh = B.sheet;
  /* only this script's own columns are written, so columns the hotel adds (formulas too) are left alone */
  var runs = [];
  COLS.map(function (x) { return [B.col[x[0]], x[0]]; }).sort(function (a, b) { return a[0] - b[0]; }).forEach(function (p) {
    var last = runs[runs.length - 1];
    if (last && last.start + last.keys.length === p[0]) last.keys.push(p[1]); else runs.push({ start: p[0], keys: [p[1]] });
  });
  /* the booking rows that change, and where each one is now: people can sort, insert or delete rows while the script works,
     so every row is found again first, and nothing at all is written if one has gone */
  var todo = [];
  for (var i = 0; i < s.bookings.length; i++) {
    var c = cells_(s, s.bookings[i]);
    if (i >= B.loaded) todo.push({ c: c, row: 0 });
    else if (JSON.stringify(c) !== B.was[i]) todo.push({ c: c, row: B.rows[i] });
  }
  if (todo.length) {
    var now = sh.getDataRange().getValues(), own = own_(B.col);
    todo.forEach(function (t) {
      if (!t.row) return;
      var was = B.values[t.row - 1];
      if (same_(now[t.row - 1], was, own)) return;
      t.row = 0;
      for (var r = 1; r < now.length && !t.row; r++) if (same_(now[r], was, own)) t.row = r + 1;
      if (!t.row) throw AWWRules.err('sheet_changed');
    });
    B.last = lastOwn_(now, own);
  }
  s.rooms.forEach(function (r) {
    var at = st.rooms.row[r.key];
    if (at && st.rooms.was[r.key] !== r.rooms) st.rooms.sheet.getRange(at, st.rooms.col.rooms + 1).setValue(r.rooms);
  });
  ['hold_hours', 'counts_set_at'].forEach(function (k) {
    var now = s.settings[k], at = st.settings.row[k];
    if (now === st.settings.was[k]) return;
    if (!at) {
      at = st.settings.sheet.getLastRow() + 1; rows_(st.settings.sheet, at);
      st.settings.sheet.getRange(at, 1).setValue(SETTINGS.filter(function (x) { return x[0] === k; })[0][1]);
    }
    var cell = st.settings.sheet.getRange(at, 2);
    if (k === 'counts_set_at') { cell.setNumberFormat('@'); cell.setValue(stamp_(now)); } else cell.setValue(now);
  });
  var wrote = [];
  var put = function (row, c) {
    runs.forEach(function (r) {
      var rg = sh.getRange(row, r.start + 1, 1, r.keys.length);
      rg.setNumberFormats([r.keys.map(function (k) { return NUMBER_COLS[k] ? AUTO : '@'; })]);  /* text stays text: +232..., 2026-12-23 */
      rg.setValues([r.keys.map(function (k) { return c[k]; })]);
    });
    wrote.push({ row: row, c: c });
  };
  todo.forEach(function (t) {
    var row = t.row;
    if (!row) {  /* a new booking goes under the last row the script's columns use (a formula column the hotel fills down doesn't count) */
      row = ++B.last;
      if (row > sh.getMaxRows()) grow_(sh, B.col);
    }
    put(row, t.c);
  });
  if (wrote.length) recheck_(sh, runs, wrote);
}
function own_(col) { return COLS.map(function (x) { return col[x[0]]; }); }  /* the script's own columns, by index */
function lastOwn_(values, own) {  /* the last row (1-based) with anything in the script's own columns; 1 is the heading */
  for (var r = values.length - 1; r > 0; r--) if (own.some(function (c) { var v = values[r][c]; return v !== '' && v != null; })) return r + 1;
  return 1;
}
function same_(a, b, own) {
  if (!a || !b) return false;
  var key = function (v) { return isDate_(v) ? 'd' + v.getTime() : String(v == null ? '' : v); };
  return own.every(function (c) { return key(a[c]) === key(b[c]); });
}
function grow_(sh, col) {  /* 100 more rows, with the same formats, drop-downs and colours */
  var from = sh.getMaxRows() + 1;
  sh.insertRowsAfter(sh.getMaxRows(), 100);
  dress_(sh, col, from, 100);
}
/* A plain-text cell keeps what is written as text. Should a value still come back changed (a "+232..." number turned into
   a formula error, say), it is written again behind an apostrophe, which tells Sheets "this is text" and is not kept. */
function recheck_(sh, runs, wrote) {
  SpreadsheetApp.flush();
  var width = Math.max.apply(null, runs.map(function (r) { return r.start + r.keys.length; }));
  wrote.forEach(function (w) {
    var got = sh.getRange(w.row, 1, 1, width).getValues()[0], again = [];
    runs.forEach(function (r) {
      r.keys.forEach(function (k, j) {
        var want = w.c[k], col = r.start + j;
        if (NUMBER_COLS[k] || want === '' || got[col] === want) return;
        sh.getRange(w.row, col + 1).setValue("'" + want);
        again.push(COLS.filter(function (x) { return x[0] === k; })[0][1]);
      });
    });
    if (again.length) console.warn('Bookings row ' + w.row + ': ' + again.join(', ') + ' written again as text.');
  });
}
/* a change: one at a time, so two guests can never take the last room together */
function change_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw AWWRules.err('busy');  /* well inside the page's 60 seconds, with the rest of the call */
  try {
    var st = read_(), out = fn(st.s, st);
    write_(st);
    SpreadsheetApp.flush();
    return out;
  } finally {
    lock.releaseLock();
  }
}

/* ---------- script properties, kept in the script cache too: reading a property counts against a daily quota
   (50,000 on a free account, so a flood of calls could use it up), reading the cache doesn't ---------- */
function prop_(k) {
  var c = CacheService.getScriptCache(), v = c.get('prop_' + k);
  if (v !== null) return v === '-' ? null : v;  /* '-' marks a property that isn't set yet */
  v = PropertiesService.getScriptProperties().getProperty(k);
  c.put('prop_' + k, v == null ? '-' : v, 21600);
  return v;
}
function setProps_(o) {
  PropertiesService.getScriptProperties().setProperties(o);
  var c = CacheService.getScriptCache();
  Object.keys(o).forEach(function (k) { c.put('prop_' + k, String(o[k]), 21600); });
}

/* ---------- reception's passcode ---------- */
function norm_(code) { return String(code == null ? '' : code).toUpperCase().replace(/[^A-Z0-9]/g, ''); }
function newPasscode_() {
  var A = 'ACDEFGHJKMNPQRTUVWXY34679', code = '';
  while (code.length < 12) {
    var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid(), Utilities.Charset.UTF_8);
    for (var i = 0; i < bytes.length && code.length < 12; i++) { var v = bytes[i] & 255; if (v < 250) code += A.charAt(v % 25); }
  }
  savePasscode_(code);
  return code.slice(0, 4) + '-' + code.slice(4, 8) + '-' + code.slice(8, 12);
}
function savePasscode_(code) {  /* only a salted hash is kept */
  var salt = Utilities.getUuid();
  setProps_({
    aww_pass: salt + ':' + sha_(salt + norm_(code)),
    aww_secret: sha_(Utilities.getUuid() + Utilities.getUuid())  /* a new secret signs every device out */
  });
}
function sig_(exp) {
  var secret = prop_('aww_secret');
  if (!secret) throw AWWRules.err('expired');
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(String(exp), secret)).replace(/=+$/, '');
}
function signIn_(code) {
  /* no lock-out after wrong tries: anyone could set one off to keep reception out, and a 12-character code from 25 letters
     and digits (about 6 x 10^16 codes) can't be guessed at the pace one Google account's scripts run. A passcode the hotel
     sets itself (Bookings > Set reception passcode) is only as safe as it is hard to guess, which that dialog says. */
  var p = String(prop_('aww_pass') || '').split(':');
  if (p.length !== 2 || !norm_(code) || sha_(p[0] + norm_(code)) !== p[1]) throw AWWRules.err('bad_login');
  var exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  return { token: exp + '.' + sig_(exp), expires_at: exp };
}
function staff_(token) {
  var m = /^(\d{9,11})\.([A-Za-z0-9_-]{20,})$/.exec(String(token || ''));
  if (!m || +m[1] * 1000 < Date.now() || sig_(m[1]) !== m[2]) throw AWWRules.err('expired');
}

/* ---------- the email for each new request ---------- */
var WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function niceDay_(v) { var d = new Date(AWWRules.dn(v) * 864e5); return WD[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MO[d.getUTCMonth()]; }
function niceTime_(iso) {
  var d = new Date(iso);
  return WD[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MO[d.getUTCMonth()] + ', ' + ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2);
}
function alertTo_(st, forTest) {
  var to = String(st.settings.alert_email || '').trim();
  if (/^(off|no|none)$/i.test(to)) to = forTest ? '' : null;
  if (to === '') { try { to = Session.getEffectiveUser().getEmail(); } catch (e) { to = ''; } }
  return to || '';
}
function alertFor_(st, s, b) {
  var to = alertTo_(st);
  if (!to || !b) return null;
  var r = AWWRules.room(s, b.room), name = r ? r.name : b.room, n = AWWRules.dn(b.check_out) - AWWRules.dn(b.check_in);
  var page = String(st.settings.reception_page || '').trim();
  var body = [
    b.name + ' asks for the ' + name + ' for ' + b.adults + (b.adults === 1 ? ' adult' : ' adults') +
      (b.children ? ' and ' + b.children + (b.children === 1 ? ' child' : ' children') : '') + ', ' + niceDay_(b.check_in) + ' to ' +
      niceDay_(b.check_out) + ' (' + n + (n === 1 ? ' night' : ' nights') + ').',
    'Total: $' + b.rate_usd * n + ' ($' + b.rate_usd + ' a night).',
    '',
    'Email: ' + b.email
  ];
  if (b.phone) body.push('Phone: ' + b.phone);
  if (b.pickup) body.push('Airport pickup: yes' + (b.arrival ? ', lands ' + b.arrival : '') + (b.flight ? ', flight ' + b.flight : ''));
  if (b.note) body.push('', 'Note: ' + b.note);
  body.push('', b.hold_until ? 'The room is held for them until ' + niceTime_(b.hold_until) + ' GMT.' : 'This request does not hold a room.');
  body.push(/^https:\/\//.test(page) ? 'Confirm or decline it on the reception page: ' + page : 'Confirm or decline it on the reception page.');
  body.push('', 'Reference: ' + b.ref);
  var mail = { to: to, subject: 'Booking request ' + b.ref + ': ' + name + ', ' + niceDay_(b.check_in) + ' to ' + niceDay_(b.check_out),
    body: body.join('\n'), name: 'Africa Waka Waka website' };
  if (b.email) mail.replyTo = b.email;
  return mail;
}
function sendAlert_(mail) {
  try {
    if (MailApp.getRemainingDailyQuota() < 1) { console.warn('No alert email for ' + mail.subject + ': the daily email limit is used up.'); return; }
    MailApp.sendEmail(mail);
  } catch (e) {
    console.error('Alert email not sent: ' + e);  /* the request itself is saved either way */
  }
}

/* ---------- the Bookings menu in the sheet ---------- */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Bookings')
    .addItem('Set up this sheet', 'setupSheet')
    .addItem('New reception passcode', 'newReceptionPasscode')
    .addItem('Set reception passcode', 'setReceptionPasscode')
    .addItem('Send a test alert email', 'testAlertEmail')
    .addToUi();
}
function tell_(title, text, ask) {
  try {
    var ui = SpreadsheetApp.getUi();
    return ui.alert(title, text, ask ? ui.ButtonSet.YES_NO : ui.ButtonSet.OK) === (ask ? ui.Button.YES : ui.Button.OK);
  } catch (e) {
    console.log(title + ': ' + text);  /* run from the script editor: the message is in the execution log */
    return true;
  }
}
function setupSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), props = PropertiesService.getScriptProperties();
  setProps_({ aww_sheet: ss.getId() });  /* how the web app finds this spreadsheet (see book_) */
  ss.setSpreadsheetTimeZone('Africa/Freetown');  /* Lungi's time: GMT all year */
  setupTabs_(ss);
  if (!props.getProperty('aww_pass')) {
    var code = newPasscode_();
    tell_('Booking sheet ready', 'Reception passcode: ' + code + '\n\nWrite it down now: it is shown only this once. Reception types it on the reception page to sign in. ' +
      'If it is lost, choose Bookings > New reception passcode.\n\nNext: Deploy > New deployment > Web app (see the README).');
  } else {
    tell_('Booking sheet checked', 'The tabs are set up. The reception passcode has not changed.');
  }
}
function newReceptionPasscode() {
  if (!tell_('New reception passcode?', 'Every phone or computer signed in with the current passcode is signed out.', true)) return;
  tell_('New reception passcode', newPasscode_() + '\n\nWrite it down now: it is shown only this once.');
}
var MIN_PASS = 8;
function setReceptionPasscode() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('Set reception passcode', 'Type the passcode reception will sign in with: at least ' + MIN_PASS + ' letters and numbers. ' +
    'Capitals, spaces and dashes don\'t matter.\n\nPick one a stranger can\'t guess, so not the hotel\'s name or a phone number: ' +
    'whoever signs in sees guests\' names and numbers, and wrong tries don\'t lock anyone out. Every phone or computer signed in now is signed out.',
    ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var code = norm_(r.getResponseText());
  if (code.length < MIN_PASS) { tell_('Passcode not changed', 'It needs at least ' + MIN_PASS + ' letters and numbers. The old passcode still works.'); return; }
  savePasscode_(code);
  tell_('Reception passcode set', 'Reception now signs in with the passcode you typed. Every phone or computer that was signed in has been signed out.');
}
function testAlertEmail() {
  var st = read_(SpreadsheetApp.getActiveSpreadsheet()), to = alertTo_(st, true);
  if (MailApp.getRemainingDailyQuota() < 1) {
    tell_('No email sent', 'This Google account has used up its emails for today (Google allows about 100 a day). Try again tomorrow.');
    return;
  }
  MailApp.sendEmail({ to: to, subject: 'Test: booking alerts reach this address', name: 'Africa Waka Waka website',
    body: 'Each booking request from the website will send an email like this one to ' + to + '.' });
  tell_('Test email sent', 'Sent to ' + to + '. If it does not arrive, look in Spam, or change "Alert email" on the Settings tab.');
}
/* the Bookings rows from..from+n-1: plain text or number formats, drop-downs, and the status colours over the whole tab */
function dress_(sh, col, from, n) {
  COLS.forEach(function (x) {
    var body = sh.getRange(from, col[x[0]] + 1, n, 1);
    body.setNumberFormat(NUMBER_COLS[x[0]] ? AUTO : '@');
    var list = x[0] === 'status' ? STATUSES : x[0] === 'payment_status' ? PAYMENTS : x[0] === 'source' ? SOURCES : x[0] === 'pickup' ? ['yes', 'no'] : null;
    if (list) body.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(list, true).setAllowInvalid(false).build());
  });
  var range = sh.getRange(2, col.status + 1, Math.max(sh.getMaxRows() - 1, 1), 1), look = {
    pending: ['#FCEFC7', null], confirmed: ['#D9EFDF', null], declined: [null, '#8A8F98'], cancelled: [null, '#8A8F98']
  };
  var theirs = sh.getConditionalFormatRules().filter(function (r) { return !ours_(r); });  /* the hotel's own highlighting stays */
  sh.setConditionalFormatRules(theirs.concat(STATUSES.map(function (k) {
    var b = SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(k).setRanges([range]);
    if (look[k][0]) b.setBackground(look[k][0]);
    if (look[k][1]) b.setFontColor(look[k][1]);
    return b.build();
  })));
}
function ours_(rule) {  /* one of the status colours this script sets (text equal to a status, on one column) */
  var c = rule.getBooleanCondition(), rs = rule.getRanges();
  return !!c && c.getCriteriaType() === SpreadsheetApp.BooleanCriteria.TEXT_EQUAL_TO && STATUSES.indexOf(String(c.getCriteriaValues()[0])) >= 0 &&
    rs.length === 1 && rs[0].getNumColumns() === 1;
}
/* real dates typed into the date and time columns become text first: making a date cell plain text would leave the date
   as it is shown, which depends on the sheet's language settings */
function textDates_(sh, col, tz) {
  var n = sh.getLastRow() - 1;
  if (n < 1) return;
  ['check_in', 'check_out', 'hold_until', 'created_at', 'decided_at'].forEach(function (k) {
    var rg = sh.getRange(2, col[k] + 1, n, 1), v = rg.getValues(), hit = false;
    v = v.map(function (r) {
      var x = r[0];
      if (k.indexOf('check') === 0) { if ((isDate_(x) || typeof x === 'number') && day_(x, tz)) { hit = true; return [day_(x, tz)]; } return r; }
      if (isDate_(x) && !isNaN(x.getTime())) { hit = true; return [Utilities.formatDate(x, 'GMT', 'yyyy-MM-dd HH:mm:ss')]; }
      return r;
    });
    if (hit) { rg.setNumberFormat('@'); rg.setValues(v); }
  });
}
function setupTabs_(ss) {
  var R = AWWRules;
  var bs = ss.getSheetByName(TABS.bookings);
  if (!bs) {  /* a new spreadsheet's empty first tab becomes Bookings */
    var blank = ss.getSheets().filter(function (x) { return !x.getLastRow() && !x.getLastColumn(); })[0];
    bs = blank ? blank.setName(TABS.bookings) : ss.insertSheet(TABS.bookings);
  }
  var head = bs.getLastColumn() ? bs.getRange(1, 1, 1, bs.getLastColumn()).getValues()[0] : [];
  var h = heads_(head);
  if (bs.getLastRow() > 0 && !COLS.some(function (x) { return h[x[1].toLowerCase()] != null; })) { bs.insertRowBefore(1); head = []; h = {}; }
  COLS.forEach(function (x) {
    if (h[x[1].toLowerCase()] == null) { head.push(x[1]); h[x[1].toLowerCase()] = head.length - 1; }
  });
  rows_(bs, 2);
  bs.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
  bs.setFrozenRows(1);
  var col = {};
  COLS.forEach(function (x) { col[x[0]] = h[x[1].toLowerCase()]; });
  textDates_(bs, col, ss.getSpreadsheetTimeZone() || 'Africa/Freetown');
  dress_(bs, col, 2, Math.max(bs.getMaxRows() - 1, 1));

  var rs = ss.getSheetByName(TABS.rooms) || ss.insertSheet(TABS.rooms);
  if (rs.getLastRow() < 2) {
    rows_(rs, 1 + R.ROOMS.length);
    rs.getRange(1, 1, 1, ROOM_COLS.length).setValues([ROOM_COLS.map(function (x) { return x[1]; })]).setFontWeight('bold');
    rs.getRange(2, 1, R.ROOMS.length, 5).setValues(R.ROOMS.map(function (r) { return [r.key, r.name, r.rate_usd, r.rooms, r.sleeps]; }));
    rs.setFrozenRows(1);
  }

  var ts = ss.getSheetByName(TABS.settings) || ss.insertSheet(TABS.settings);
  var tv = ts.getLastRow() ? ts.getRange(1, 1, ts.getLastRow(), 1).getValues() : [], have = {};
  tv.forEach(function (r) { have[String(r[0]).trim().toLowerCase()] = true; });
  if (!ts.getLastRow()) { ts.getRange(1, 1, 1, 3).setValues([['Setting', 'Value', 'What it does']]).setFontWeight('bold'); ts.setFrozenRows(1); }
  SETTINGS.forEach(function (x) {
    if (have[x[1].toLowerCase()]) return;
    var at = ts.getLastRow() + 1;
    rows_(ts, at);
    ts.getRange(at, 2).setNumberFormat(x[0] === 'hold_hours' ? AUTO : '@');
    ts.getRange(at, 1, 1, 3).setValues([[x[1], x[2], x[3]]]);
  });
}
