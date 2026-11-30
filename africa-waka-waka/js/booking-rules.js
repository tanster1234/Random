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
