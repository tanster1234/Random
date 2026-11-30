/* ---------- Africa Waka Waka · bookings: the same calls in two homes ----------
   sheet: the hotel's own Google Sheet, through the small script in booking/google/Code.gs. Turned on by putting the script's
          web app address in booking-config.js; reception signs in on /admin with the reception passcode.
   demo:  this browser's storage, so the drawer and the reception page can be tried together on one device before the sheet
          exists; reception signs in with admin / admin.
   Both run the same rules (AWWRules, js/booking-rules.js, loaded just before this). With no sheet set, the booking drawer
   keeps sending requests by email through book.php, exactly as before; only the reception page runs the demo. */
var AWWStore = (function () {
  var R = AWWRules;
  var CFG = window.AWW_BOOKING || {};
  var SHEET = String(CFG.sheet || '').trim();
  var sheet = /^https:\/\/script\.google\.com\/(macros|a\/macros\/[a-z0-9.-]+)\/s\/[A-Za-z0-9_-]{20,}\/exec$/.test(SHEET) ||
    /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/[A-Za-z0-9_\/-]*$/.test(SHEET);  /* the second form is for the tests' stand-in */
  var MSG = {
    sold_out: 'That room is fully booked on at least one of those nights.',
    bad_dates: 'Check-out has to be after check-in.',
    past_dates: 'Those dates have passed.',
    too_long: 'Stays can be up to ' + R.MAX_NIGHTS + ' nights. For a longer stay, please call the hotel.',
    too_far: 'Requests can be made up to 18 months ahead.',
    bad_guests: 'Pick 1 to 5 adults and up to 4 children.',
    too_many_guests: 'That room doesn’t sleep that many guests.',
    bad_name: 'Please write the name (letters, no symbols like < or >).',
    bad_phone: 'That phone number looks incomplete. Write it with the country code, or leave it empty.',
    bad_email: 'That email address looks incomplete.',
    bad_note: 'Keep the note shorter, without < or >.',
    bad_source: 'Pick where the booking came from.',
    bad_ota_ref: 'Add the booking number from Booking.com or Expedia (up to 40 letters and numbers).',
    bad_total: 'Write the total as a number, like 345 or 345.50.',
    duplicate: 'That booking number is already saved.',
    no_room: 'That room type is not available.',
    busy: 'Reception has a lot of requests right now. Please call the hotel.',
    too_many: 'You already have three requests waiting. Reception will reply soon.',
    bad_login: 'That passcode is not right.',
    bad_demo_login: 'Wrong username or password.',
    sheet_changed: 'Someone was changing the booking sheet at that moment. Please try again.',
    expired: 'Please sign in again.',
    not_pending: 'This request was already answered.',
    not_confirmed: 'Only confirmed bookings can be cancelled.',
    not_found: 'That booking no longer exists.',
    bad_count: 'Room counts go from 0 to 500.',
    bad_hold: 'Hold time goes from 0 to 168 hours.',
    below_booked: 'There are more rooms booked than that.',
    network: 'No connection. Check the internet and try again.',
    server: 'Something went wrong. Please try again.'
  };
  function err(code, detail, status) { var e = new Error(code); e.code = code; if (detail != null) e.detail = detail; if (status) e.status = status; return e; }
  function load(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function save(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode: keep it in memory */ } }

  var dn = R.dn, nd = R.nd, today = R.today;

  function niceDate(v) { var p = String(v).split('-'); return new Date(+p[0], +p[1] - 1, +p[2], 12).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }); }
  function message(e) {
    var c = e && e.code, m = MSG[c] || MSG.server;
    if (c === 'bad_login' && !sheet) m = MSG.bad_demo_login;
    if (c === 'below_booked' && e.detail && e.detail.date) {
      m = e.detail.booked + ' × ' + e.detail.room + ' already booked on ' + niceDate(e.detail.date) + '. Cancel a booking first, or keep at least ' + e.detail.booked + '.';
    }
    if (c === 'too_many_guests' && e.detail) m = 'The ' + e.detail.room + ' sleeps up to ' + e.detail.sleeps + '.';
    if (c === 'duplicate' && e.detail) m = 'That booking number is already saved, as ' + e.detail.ref + ' for ' + e.detail.name + '.';
    return m;
  }

  /* ================= sheet: the hotel's Google Sheet ================= */
  /* Every call is one POST with a plain-text body, which a browser sends without asking first (no CORS preflight),
     and Google's answer comes back by way of a redirect that fetch follows by itself. */
  var GKEY = 'aww-reception-pass', gs = sheet ? load(GKEY) : null;
  function gset(j) {
    gs = j && j.token ? { token: j.token, expires_at: j.expires_at } : null;
    save(GKEY, gs);
    return gs;
  }
  function gin() { return !!(gs && gs.token && gs.expires_at * 1000 > Date.now()); }
  if (sheet && window.addEventListener) window.addEventListener('storage', function (e) { if (e.key === GKEY) gs = load(GKEY); });
  function gcall(a, args, staff, ms) {
    var body = { a: a, args: args || {} };
    if (staff) {
      if (!gin()) { if (gs) gset(null); return Promise.reject(err('expired')); }
      body.token = gs.token;
    }
    var ctl = window.AbortController ? new AbortController() : null, timer = ctl && setTimeout(function () { ctl.abort(); }, ms || 60000);  /* the sheet waits up to 10 s for its turn */
    return fetch(SHEET, { method: 'POST', body: JSON.stringify(body), signal: ctl ? ctl.signal : undefined })
      .then(function (r) {
        return r.text().then(function (t) {
          var j = null; try { j = t ? JSON.parse(t) : null; } catch (x) { /* Google's own error page, not the script */ }
          if (!r.ok || !j || typeof j !== 'object') throw err('server', null, r.status);
          if (j.error) {
            if (j.error === 'expired' && staff) gset(null);
            throw err(MSG[j.error] ? j.error : 'server', j.detail);
          }
          return j.ok;
        });
      }, function () { throw err('network'); })
      .then(function (v) { if (timer) clearTimeout(timer); return v; }, function (e) { if (timer) clearTimeout(timer); throw e; });
  }
  function bookingArgs(o) {
    return { room: o.room, check_in: o.check_in || null, check_out: o.check_out || null, adults: o.adults, children: o.children,
      name: o.name, phone: o.phone || null, email: o.email || null, note: o.note || null };
  }
  var GS = {
    availability: function (ci, co) { return gcall('availability', { check_in: ci || null, check_out: co || null }, false, 20000); },
    request: function (o) {
      var a = bookingArgs(o); a.arrival = o.arrival || null; a.flight = o.flight || null; a.pickup = !!o.pickup;
      return gcall('request', a);
    },
    session: function () { return gin() ? { demo: false } : null; },
    signIn: function (user, code) { return gcall('signIn', { passcode: String(code || '') }).then(function (j) { gset(j); return GS.session(); }); },
    signOut: function () { gset(null); return Promise.resolve(); },  /* this device only */
    overview: function (days, from) { return gcall('overview', { days: days || 14, from: from || null }, true); },
    decide: function (id, action) { return gcall('decide', { id: id, action: action }, true); },
    setRooms: function (counts, holdHours) { return gcall('setRooms', { counts: counts || {}, hold_hours: holdHours == null ? null : +holdHours }, true); },
    addBooking: function (o) {
      var a = bookingArgs(o); a.source = o.source || 'phone'; a.ota_ref = o.ota_ref || null; a.total_usd = o.total_usd == null ? null : o.total_usd;
      return gcall('addBooking', a, true);
    }
  };

  /* ================= demo: this browser ================= */
  var DKEY = 'aww-demo-v1', mem = null;
  function dget() {
    var s = load(DKEY) || mem;
    if (!s || !s.rooms || !s.bookings) s = R.fresh();
    return (mem = s);
  }
  function dput(s) { mem = s; save(DKEY, s); }
  function soon(fn) { return new Promise(function (ok, no) { setTimeout(function () { try { ok(fn()); } catch (e) { no(e); } }, 60); }); }
  function change(fn) { return soon(function () { var s = dget(), r = fn(s); dput(s); return r; }); }
  /* the demo's sign-in: username admin, password admin, kept on this device for 30 days like the real passcode */
  var STAFF_KEY = 'aww-demo-staff', staffMem = null, staffSaved = false;
  function staffGet() {
    var raw = null;
    try { raw = localStorage.getItem(STAFF_KEY); } catch (e) { return staffMem; }
    if (raw == null) return staffSaved ? null : staffMem;
    try { return JSON.parse(raw); } catch (e) { return null; }
  }
  function staffPut(v) {
    staffMem = v; staffSaved = false;
    try { if (v) { localStorage.setItem(STAFF_KEY, JSON.stringify(v)); staffSaved = true; } else localStorage.removeItem(STAFF_KEY); } catch (e) { /* kept in memory */ }
  }
  function demoSignedIn() { var t = staffGet(); return !!(t && t.until > Date.now()); }
  function staffOnly(fn) { return function () { return demoSignedIn() ? fn.apply(null, arguments) : Promise.reject(err('expired')); }; }
  var DEMO = {
    availability: function (ci, co) { return soon(function () { return R.availability(dget(), ci, co); }); },
    request: function (o) { return change(function (s) { return R.request(s, o); }); },
    session: function () { return demoSignedIn() ? { demo: true } : null; },
    signIn: function (user, pw) {
      return soon(function () {
        if (String(user || '').trim().toLowerCase() !== 'admin' || String(pw || '').trim() !== 'admin') throw err('bad_login');
        staffPut({ until: Date.now() + 30 * 864e5 });
        return DEMO.session();
      });
    },
    signOut: function () { staffPut(null); return Promise.resolve(); },
    overview: staffOnly(function (days, from) { return soon(function () { return R.overview(dget(), days, from); }); }),
    decide: staffOnly(function (id, action) { return change(function (s) { return R.decide(s, id, action); }); }),
    setRooms: staffOnly(function (counts, holdHours) { return change(function (s) { return R.setRooms(s, counts, holdHours); }); }),
    addBooking: staffOnly(function (o) { return change(function (s) { return R.addBooking(s, o); }); }),
    reset: function () { mem = null; save(DKEY, null); }
  };

  var api = sheet ? GS : DEMO;
  api.live = sheet;
  api.backend = sheet ? 'sheet' : 'demo';
  /* the booking drawer uses the store when the sheet is set, or when booking-config.js asks for the demo (demo: true) */
  api.forDrawer = sheet || CFG.demo === true;
  api.demoKey = DKEY;
  api.rooms = R.ROOMS;
  api.message = message;
  api.niceDate = niceDate;
  api.today = today;
  api.addDays = function (v, n) { return nd(dn(v) + n); };
  api.nights = function (a, b) { return dn(b) - dn(a); };
  return api;
})();
