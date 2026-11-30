/* Africa Waka Waka · the reception page (/admin).
   Requests from the booking drawer to confirm or decline; bookings from Booking.com, Expedia, the phone and the desk to add
   (each is confirmed at once and takes its room off sale on the website); a calendar of rooms left; the room counts.
   It talks to AWWStore (js/booking-store.js): the hotel's Google Sheet when booking-config.js names it, else a demo on
   this device. Built from the Royal Hotel Makeni reception page. */
(function () {
  'use strict';
  var S = window.AWWStore, P = window.AWWPaste, R = window.AWWRules;
  var $ = function (s, c) { return (c || document).querySelector(s); };
  var $$ = function (s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); };
  var ov = null, skew = 0, loading = false, roomsDirty = false, fresh = null, shown = false;
  var calFrom = null, calFor = null;  /* calFrom: the first night reception asked to see, null for tonight; calFor: the one the drawn overview answers */
  var HOME = '../';
  var SRC = { web: 'website', phone: 'by phone', 'walk-in': 'walk-in', 'booking.com': 'Booking.com', expedia: 'Expedia', other: 'another website' };
  var OTA = { 'booking.com': 1, expedia: 1, other: 1 };

  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c != null) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function money(n) { var v = Math.round(n * 100) / 100; return '$' + (v % 1 ? v.toFixed(2) : String(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); }
  function party(b) { return plural(b.adults || b.guests, 'adult') + (b.children ? ', ' + plural(b.children, 'child', 'children') : ''); }
  function nice(v) { return S.niceDate(v); }
  function when(t) { return new Date(t).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  function clock(t) { return new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); }
  function now() { return Date.now() + skew; }
  function shortRoom(name) { return String(name).replace(/ Single Room/, '').replace(/ · Resort View/, '').replace(/ · Balcony, Pool View/, ' · Balcony'); }
  /* a number WhatsApp and the phone can dial: Sierra Leone numbers written locally get +232 */
  function intl(p) {
    var d = String(p || '').replace(/\D/g, '');
    if (/^00/.test(d)) d = d.slice(2);
    else if (/^0\d{8}$/.test(d)) d = '232' + d.slice(1);
    else if (/^\d{8}$/.test(d)) d = '232' + d;
    return d;
  }
  function wa(p, t) { return 'https://wa.me/' + intl(p) + (t ? '?text=' + encodeURIComponent(t) : ''); }
  var EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

  var toastTimer = 0;
  function toast(msg, bad) {
    var t = $('#toast');
    t.textContent = msg; t.classList.toggle('bad', !!bad); t.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('on'); }, bad ? 7000 : 4600);
  }
  function twoTap(btn, armedLabel, fn) {
    var label = btn.textContent, armed = 0;
    btn.addEventListener('click', function () {
      if (!armed) {
        btn.textContent = armedLabel; btn.classList.add('armed');
        armed = setTimeout(function () { armed = 0; btn.textContent = label; btn.classList.remove('armed'); }, 4000);
        return;
      }
      clearTimeout(armed); armed = 0; fn();
    });
  }

  /* ---------- who is here ---------- */
  /* the hotel's Google Sheet signs reception in with one passcode; the demo with admin / admin */
  if (S.live) {
    $('#l-user-f').hidden = true;
    $('#l-pw-label').textContent = 'Reception passcode';
    var pw = $('#l-pw');
    pw.setAttribute('autocapitalize', 'characters'); pw.setAttribute('spellcheck', 'false');
  } else {
    $('#l-demo').hidden = false;
  }
  function showLogin(msg) {
    shown = false;
    $('#demo-bar').hidden = true;
    $('#app').hidden = true; $('#tabbar').hidden = true; $('#signout').hidden = true; $('#who').textContent = '';
    $('#login').hidden = false; $('#l-err').textContent = msg || '';
    document.title = 'Reception · Africa Waka Waka';
    setTimeout(function () { (S.live ? $('#l-pw') : $('#l-user')).focus(); }, 0);
  }
  function showApp() {
    shown = true;
    $('#login').hidden = true; $('#app').hidden = false; $('#tabbar').hidden = false;
    if (!S.live) { $('#who').innerHTML = '<span class="badge">Demo</span>'; $('#demo-bar').hidden = false; }
    $('#signout').hidden = false;
  }
  $('#login-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var go = $('#l-go'); go.disabled = true; $('#l-err').textContent = '';
    S.signIn($('#l-user').value, $('#l-pw').value).then(function () {
      $('#l-pw').value = ''; showApp(); start();
    }, function (x) { $('#l-err').textContent = S.message(x); }).then(function () { go.disabled = false; });
  });
  $('#signout').addEventListener('click', function () { S.signOut().then(function () { ov = null; calFrom = calFor = null; showLogin(); }); });
  twoTap($('#demo-clear'), 'Tap again to clear', function () {
    if (S.reset) S.reset();
    $('#demo-clear').textContent = 'Clear demo data'; $('#demo-clear').classList.remove('armed');
    roomsDirty = false; load(); toast('Demo data cleared.');
  });

  /* ---------- tabs ---------- */
  var tabs = $$('[role="tab"]');
  function setTab(id, focus) {
    tabs.forEach(function (t) {
      var on = t.id === 't-' + id;
      t.setAttribute('aria-selected', on ? 'true' : 'false'); t.tabIndex = on ? 0 : -1;
      $('#' + t.getAttribute('aria-controls')).hidden = !on;
      if (on && focus) t.focus();
    });
    try { sessionStorage.setItem('aww-tab', id); } catch (e) { /* fine */ }
  }
  tabs.forEach(function (t, i) {
    t.addEventListener('click', function () { setTab(t.id.slice(2)); });
    t.addEventListener('keydown', function (e) {
      var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (d) { e.preventDefault(); setTab(tabs[(i + d + tabs.length) % tabs.length].id.slice(2), true); }
    });
  });
  document.addEventListener('click', function (e) { var b = e.target.closest('[data-tab]'); if (b) setTab(b.getAttribute('data-tab'), true); });

  /* ---------- load and draw ---------- */
  var again = false;
  function load(quiet) {
    if (loading) { again = true; return Promise.resolve(); }  /* something changed mid-load: load once more after this one */
    loading = true;
    var want = calFrom;
    return S.overview(14, want).then(function (o) {
      ov = o; calFor = want; skew = Date.parse(o.now) - Date.now() || 0; render();
    }, function (x) {
      if (x.code === 'expired') { again = false; showLogin(S.message(x)); }
      else if (!quiet) toast(S.message(x), true);
      if (!again) $('#cal').classList.remove('wait');
    }).then(function () {
      loading = false;
      if (again && shown) { again = false; return load(true); }
    });
  }
  function counted() { return !!(ov && ov.settings.counts_set_at); }
  function render() {
    if (!ov) return;
    var n = ov.requests_total != null ? ov.requests_total : ov.requests.length;
    $('#req-n').textContent = n ? String(n) : '';
    document.title = (n ? '(' + n + ') ' : '') + 'Reception · Africa Waka Waka';
    $('#stamp').textContent = 'Updated ' + clock(now()) + ' · refreshes by itself';
    $('#set-counts').hidden = counted();
    drawRequests(); drawUpcoming(); drawCalendar(); drawRooms();
  }
  function contact(b) {
    var bits = [];
    if (b.phone) {
      bits.push(el('a', { href: 'tel:+' + intl(b.phone), text: b.phone }));
      bits.push(el('a', { href: wa(b.phone), target: '_blank', rel: 'noopener', text: 'WhatsApp' }));
    }
    if (b.email) bits.push(EMAIL.test(b.email) ? el('a', { href: 'mailto:' + b.email, text: b.email }) : el('span', { text: b.email }));
    return bits.length ? el('p', { class: 'c-contact' }, bits) : null;
  }
  function base(b, kind) {
    var c = el('article', { class: 'card ' + kind, 'data-id': b.id, 'aria-label': (kind === 'req' ? 'Request ' : 'Booking ') + b.ref + ', ' + b.name });
    var top = el('div', { class: 'c-top' }, [el('b', { class: 'c-name', text: b.name })]);
    if (OTA[b.source]) top.appendChild(el('span', { class: 'chip src', text: SRC[b.source] === 'another website' ? 'Other website' : SRC[b.source] }));
    top.appendChild(el('span', { class: 'c-ref', text: b.ota_ref ? b.ota_ref : b.ref }));
    c.appendChild(top);
    var how = b.source === 'walk-in' ? ' · walk-in' : b.source === 'phone' ? ' · by phone' : '';
    c.appendChild(el('p', { class: 'c-room', text: b.room_name + ' · ' + party(b) + how }));
    c.appendChild(el('p', { class: 'c-dates' }, [nice(b.check_in) + ' to ' + nice(b.check_out) + ' · ' + plural(b.nights, 'night') + ' · ', el('b', { text: money(b.total_usd) })]));
    var ct = contact(b); if (ct) c.appendChild(ct);
    if (b.pickup || b.arrival || b.flight) {
      c.appendChild(el('p', { class: 'c-trip', text: (b.pickup ? 'Airport pickup' : 'No airport pickup') + (b.arrival ? ' · lands ' + b.arrival : '') + (b.flight ? ' · flight ' + b.flight : '') }));
    }
    if (b.note) c.appendChild(el('p', { class: 'c-note', text: b.note }));
    return c;
  }
  function drawRequests() {
    var list = $('#req-list'); list.textContent = '';
    if (!ov.requests.length) {
      list.appendChild(el('div', { class: 'empty' }, S.live ? ['No requests waiting. New ones from the website show up here by themselves.'] :
        ['No requests yet. In the demo, add a few examples to see how the page works.',
          el('span', { class: 'ex' }, [el('button', { type: 'button', id: 'ex-add', text: 'Add example bookings', onclick: addExamples })])]));
      return;
    }
    if (ov.requests_total > ov.requests.length) list.appendChild(el('p', { class: 'sub', text: 'Showing the newest ' + ov.requests.length + ' of ' + ov.requests_total + ' requests waiting.' }));
    ov.requests.forEach(function (b) {
      var c = base(b, 'req'), held = b.hold_until && Date.parse(b.hold_until) > now();
      c.appendChild(el('p', { class: 'c-hold' + (held ? '' : ' gone'), text: b.hold_until ? (held ? 'Room held until ' + when(b.hold_until) : 'The hold ran out ' + when(b.hold_until) + ', so the room is not kept for this guest.') : counted() ? 'This request does not hold a room.' : 'Check the room is free: the room counts aren’t set yet.' }));
      if (b.rooms_left != null && b.rooms_left < 1) c.appendChild(el('p', { class: 'c-warn', text: 'No ' + shortRoom(b.room_name) + ' is free on every one of those nights, so it can’t be confirmed. Decline it, or free a room first.' }));
      c.appendChild(el('p', { class: 'c-meta', text: 'Sent ' + when(b.created_at) + ' from the website · ' + b.ref }));
      var yes = el('button', { class: 'btn ok', type: 'button', disabled: b.rooms_left != null && b.rooms_left < 1, text: 'Confirm' });
      var no = el('button', { class: 'btn no', type: 'button', text: 'Decline' });
      yes.addEventListener('click', function () { decide(b, 'confirm', [yes, no]); });
      twoTap(no, 'Tap again to decline', function () { decide(b, 'decline', [yes, no]); });
      c.appendChild(el('div', { class: 'c-act' }, [yes, no]));
      list.appendChild(c);
    });
  }
  function tellText(b) {
    return 'Hello ' + b.name.split(/\s+/)[0] + ',\n\nYour booking at Africa Waka Waka is confirmed.\n\n' +
      'Reference: ' + b.ref + '\nRoom: ' + b.room_name + '\nGuests: ' + party(b) + '\nArrival: ' + nice(b.check_in) + '\nDeparture: ' + nice(b.check_out) +
      ' (' + plural(b.nights, 'night') + ')\nTotal: ' + money(b.total_usd) + ' (' + money(b.rate_usd) + ' a night)' +
      (b.pickup ? '\nAirport pickup: yes, free' + (b.arrival ? ', we’ll meet you at ' + b.arrival : '') + (b.flight ? ' (flight ' + b.flight + ')' : '') : '') +
      '\n\nSee you soon in Lungi. Questions? Reply to this email or call +232 90 417670.\n\nAfrica Waka Waka';
  }
  function drawUpcoming() {
    var list = $('#up-list'); list.textContent = '';
    if (!ov.upcoming.length) { list.appendChild(el('div', { class: 'empty', text: 'No confirmed stays coming up.' })); return; }
    ov.upcoming.forEach(function (b) {
      var c = base(b, 'up');
      if (b.id === fresh) c.classList.add('fresh');
      var chip = b.check_in === ov.today ? el('span', { class: 'chip today', text: 'Arrives today' }) : b.check_in < ov.today ? el('span', { class: 'chip', text: 'Staying now' }) : null;
      if (chip) $('.c-top', c).insertBefore(chip, $('.c-name', c).nextSibling);
      var acts = [];
      if (!OTA[b.source]) {  /* Booking.com and Expedia tell their own guests */
        if (b.email && EMAIL.test(b.email)) {
          acts.push(el('a', { class: 'btn soft small' + (b.id === fresh ? ' hot' : ''), href: 'mailto:' + b.email + '?subject=' + encodeURIComponent('Your booking ' + b.ref + ' is confirmed · Africa Waka Waka') + '&body=' + encodeURIComponent(tellText(b)), text: 'Email the guest' }));
        }
        if (b.phone) acts.push(el('a', { class: 'btn soft small', href: wa(b.phone, tellText(b)), target: '_blank', rel: 'noopener', text: 'WhatsApp the guest' }));
      }
      var x = el('button', { class: 'btn no small', type: 'button', text: OTA[b.source] ? 'Cancelled on ' + (b.source === 'other' ? 'the website' : SRC[b.source]) : 'Cancel booking' });
      twoTap(x, 'Tap again to cancel', function () { decide(b, 'cancel', [x]); });
      acts.push(x);
      c.appendChild(el('div', { class: 'c-act' }, acts));
      list.appendChild(c);
    });
  }
  function decide(b, action, btns) {
    btns.forEach(function (x) { x.disabled = true; });
    S.decide(b.id, action).then(function (r) {
      if (action === 'confirm') { fresh = r.id; toast('Confirmed ' + r.ref + '. That room is off sale for those nights. Tell the guest from Coming up.'); }
      else if (action === 'decline') toast('Declined ' + r.ref + '. Reply to the guest’s email to suggest other dates.');
      else toast('Cancelled ' + (r.ota_ref || r.ref) + '. The room is back on sale on the website.');
      return load(true);
    }, function (x) {
      toast(S.message(x), true);
      btns.forEach(function (y) { y.disabled = false; });
      return load(true);
    });
  }
  function drawCalendar() {
    var t = $('#cal'), cap = $('caption', t);
    t.textContent = ''; t.appendChild(cap);
    var head = el('tr', {}, [el('th', { scope: 'col', class: 'rm', text: 'Room' })]);
    ov.nights.forEach(function (n, i) {
      var p = n.date.split('-'), d = new Date(+p[0], +p[1] - 1, +p[2], 12);
      var mo = i === 0 || d.getDate() === 1 ? el('small', { class: 'mo', text: d.toLocaleDateString('en-GB', { month: 'short' }) }) : null;
      head.appendChild(el('th', { scope: 'col', class: n.date === ov.today ? 'now' : null }, [mo, el('small', { text: d.toLocaleDateString('en-GB', { weekday: 'short' }) }), String(d.getDate())]));
    });
    t.appendChild(el('thead', {}, [head]));
    var body = el('tbody'), on = counted();
    ov.rooms.forEach(function (r) {
      var tr = el('tr', {}, [el('th', { scope: 'row', class: 'rm' }, [shortRoom(r.name), el('small', { text: on ? 'of ' + r.rooms : 'booked' })])]);
      ov.nights.forEach(function (n) {
        var v = n.left[r.key];
        if (!on) { tr.appendChild(el('td', { class: 'unset', title: n.booked[r.key] + ' booked', text: n.booked[r.key] ? String(n.booked[r.key]) : '–' })); return; }
        tr.appendChild(el('td', { class: v < 0 ? 'over' : v === 0 ? 'full' : v === 1 ? 'low' : null, text: v < 0 ? '−' + -v : String(v) }));
      });
      body.appendChild(tr);
    });
    t.appendChild(body);
    /* 14 nights at a time, from tonight to as far ahead as guests can book */
    var first = ov.nights[0].date, end = S.addDays(ov.today, ov.days_ahead || 548), inp = $('#cal-from');
    if (calFrom === calFor) {  /* this answers the latest pick; if not, a newer one is still loading */
      calFrom = calFor = first > ov.today ? first : null;
      t.classList.remove('wait');
    }
    var start = calStart();
    inp.min = ov.today; inp.max = end;
    if (document.activeElement !== inp) inp.value = start;  /* never while reception is typing a date */
    $('#cal-prev').disabled = start <= ov.today;
    $('#cal-next').disabled = start >= end;
    $('#cal-today').hidden = start <= ov.today;
    cap.textContent = (on ? 'Rooms left of each type' : 'Rooms booked of each type') + ' for the 14 nights from ' + S.niceDate(first);
  }
  function calStart() {
    var v = calFrom || ov.today, end = S.addDays(ov.today, ov.days_ahead || 548);
    return v < ov.today ? ov.today : v > end ? end : v;
  }
  function calGo(v) {
    if (!ov) return;
    calFrom = v && v > ov.today ? v : null;
    $('#cal').classList.add('wait');
    load();
  }
  $('#cal-prev').addEventListener('click', function () { if (ov) calGo(S.addDays(calStart(), -14)); });
  $('#cal-next').addEventListener('click', function () { if (ov) calGo(S.addDays(calStart(), 14)); });
  $('#cal-today').addEventListener('click', function () { calGo(null); });
  $('#cal-from').addEventListener('change', function () { if (/^\d{4}-\d{2}-\d{2}$/.test(this.value)) calGo(this.value); });
  $('#cal-from').addEventListener('blur', function () { if (ov) this.value = calStart(); });
  function drawRooms() {
    var rows = $('#rm-rows');
    if (!rows.children.length) {
      ov.rooms.forEach(function (r) {
        var inp = el('input', { type: 'number', min: '0', max: '500', inputmode: 'numeric', id: 'rc-' + r.key, 'aria-label': 'Number of rooms: ' + r.name, 'data-key': r.key });
        var minus = el('button', { type: 'button', 'aria-label': 'One fewer: ' + r.name, text: '−' });
        var plus = el('button', { type: 'button', 'aria-label': 'One more: ' + r.name, text: '+' });
        minus.addEventListener('click', function () { inp.value = Math.max(0, (+inp.value || 0) - 1); roomsDirty = true; });
        plus.addEventListener('click', function () { inp.value = Math.min(500, (+inp.value || 0) + 1); roomsDirty = true; });
        inp.addEventListener('input', function () { roomsDirty = true; });
        rows.appendChild(el('div', { class: 'rm-row' }, [
          el('div', {}, [el('b', { text: r.name }), el('small', { text: money(r.rate_usd) + ' a night · sleeps ' + r.sleeps })]),
          el('div', { class: 'step' }, [minus, inp, plus])
        ]));
      });
      $('#hold-h').addEventListener('input', function () { roomsDirty = true; });
    }
    if (roomsDirty) return;
    ov.rooms.forEach(function (r) { var i = $('#rc-' + r.key); if (i) i.value = r.rooms; });
    $('#hold-h').value = ov.settings.hold_hours;
    $('#rooms-saved').textContent = ov.settings.counts_set_at ? (ov.settings.counts_set_at === window.AWWRules.COUNTS_FROM ? 'The hotel’s counts, 30 Nov 2026. Change them here if a room is added or taken out of use.' : 'Last saved ' + when(ov.settings.counts_set_at)) : 'Not saved: the website never shows a room as fully booked until these are saved.';
  }
  $('#rooms-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var counts = {}, bad = false;
    $$('#rm-rows input').forEach(function (i) { var v = i.value.trim(); if (!/^\d{1,3}$/.test(v) || +v > 500) bad = true; counts[i.getAttribute('data-key')] = +v; });
    var h = $('#hold-h').value.trim();
    if (bad) { $('#rooms-err').textContent = S.message({ code: 'bad_count' }); return; }
    if (!/^\d{1,3}$/.test(h) || +h > 168) { $('#rooms-err').textContent = S.message({ code: 'bad_hold' }); return; }
    var go = $('#rooms-go'); go.disabled = true; $('#rooms-err').textContent = '';
    S.setRooms(counts, +h).then(function (o) {
      roomsDirty = false; toast('Room counts saved. The website uses them from now on.');
      if (calFrom) return load(true);
      ov = o; calFor = null; render();
    }, function (x) {
      if (x.code === 'expired') return showLogin(S.message(x));
      $('#rooms-err').textContent = S.message(x);
    }).then(function () { go.disabled = false; });
  });

  /* ---------- add a booking: Booking.com, Expedia, another website, the phone or the desk ---------- */
  var dlg = $('#add-dlg'), aSeq = 0;
  function src() { var c = $('input[name="a-src"]:checked'); return c ? c.value : 'phone'; }
  function shapeForm() {
    var s = src(), ota = !!OTA[s];
    $('#a-ref-f').hidden = !ota; $('#a-total-f').hidden = !ota; $('#paste').hidden = !ota;
    $('#a-ref-l').textContent = s === 'expedia' ? 'Expedia itinerary number' : s === 'other' ? 'Their booking number (optional)' : 'Booking.com booking number';
    $('#add-sub').textContent = ota ? 'Copy it from the ' + (s === 'other' ? 'website’s' : SRC[s]) + ' email or extranet. It is saved as confirmed and the room goes off sale on this website, so the two can’t sell the same night.'
      : 'For bookings by phone or at the desk. It is confirmed straight away and the room goes off sale on the website.';
    aLeft();
  }
  $$('input[name="a-src"]').forEach(function (r) { r.addEventListener('change', shapeForm); });
  function aLeft() {
    var ci = $('#a-ci').value, co = $('#a-co').value, key = $('#a-room').value, my = ++aSeq, out = $('#a-left');
    out.textContent = ''; out.classList.remove('full');
    if (!ci || !co || co <= ci || !counted()) return;
    var t = ov.today, a = ci < t ? t : ci;  /* the nights still to come */
    if (co <= a) return;
    S.availability(a, co).then(function (r) {
      if (my !== aSeq) return;
      var x = r.rooms.filter(function (y) { return y.key === key; })[0]; if (!x || x.left == null) return;
      if (x.left) out.textContent = plural(x.left, 'room') + ' of this type free for those dates.';
      else out.textContent = OTA[src()] ? 'This type is already full on at least one of those nights. Saving it shows which nights, so you can move a guest.' : 'Fully booked on at least one of those nights.';
      out.classList.toggle('full', !x.left);
    }, function (x) { if (my === aSeq) out.textContent = S.message(x); });
  }
  function openAdd(kind) {
    var sel = $('#a-room'); sel.textContent = '';
    (ov ? ov.rooms : S.rooms).forEach(function (r) { sel.appendChild(el('option', { value: r.key, text: r.name + ' · ' + money(r.rate_usd) })); });
    var t = ov ? ov.today : S.today();
    $('#a-ci').value = t; $('#a-ci').min = S.addDays(t, -60); $('#a-co').value = S.addDays(t, 1); $('#a-co').min = S.addDays(t, 1);
    ['#a-nm', '#a-ph', '#a-em', '#a-note', '#a-ref', '#a-total', '#p-text'].forEach(function (s) { $(s).value = ''; });
    $('#a-ad').value = '2'; $('#a-ch').value = '0';
    $('#p-out').textContent = ''; $('#paste').open = false;
    $('#a-err').textContent = '';
    $('input[name="a-src"][value="' + (kind === 'ota' ? 'booking.com' : 'phone') + '"]').checked = true;
    $('#add-h').textContent = kind === 'ota' ? 'Add a Booking.com or Expedia booking' : 'Add a phone or walk-in booking';
    shapeForm();
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
    setTimeout(function () { (kind === 'ota' ? $('#a-ref') : $('#a-room')).focus(); }, 0);
  }
  $('#add-ota').addEventListener('click', function () { openAdd('ota'); });
  $('#add-desk').addEventListener('click', function () { openAdd('desk'); });
  function closeDlg() { if (dlg.close) dlg.close(); else dlg.removeAttribute('open'); }
  $('#add-x').addEventListener('click', closeDlg);
  ['#a-room', '#a-ci', '#a-co'].forEach(function (s) { $(s).addEventListener('change', function () {
    if (s === '#a-ci' && $('#a-ci').value) {
      var m = S.addDays($('#a-ci').value, 1), t = ov ? S.addDays(ov.today, 1) : m;
      $('#a-co').min = m > t ? m : t;
      if (!$('#a-co').value || $('#a-co').value < m) $('#a-co').value = m;
    }
    aLeft();
  }); });

  /* the pasted email: fill in what it finds, and say what to check */
  $('#p-go').addEventListener('click', function () {
    var found = P.parse($('#p-text').value, ov ? ov.rooms : S.rooms), got = [], out = $('#p-out');
    var fill = function (sel, v, label) { var i = $(sel); i.value = v; i.classList.remove('filled'); void i.offsetWidth; i.classList.add('filled'); got.push(label); };
    if (found.source) { $('input[name="a-src"][value="' + found.source + '"]').checked = true; shapeForm(); got.push(SRC[found.source]); }
    if (found.ota_ref) fill('#a-ref', found.ota_ref, 'booking number');
    if (found.check_in) { fill('#a-ci', found.check_in, 'dates'); $('#a-co').min = S.addDays(found.check_in, 1); $('#a-co').value = found.check_out; }
    if (found.room) fill('#a-room', found.room, 'room');
    if (found.adults) fill('#a-ad', String(found.adults), 'adults');
    if (found.children != null && found.children <= 4) { $('#a-ch').value = String(found.children); }
    if (found.name) fill('#a-nm', found.name, 'name');
    if (found.email) fill('#a-em', found.email, 'email');
    if (found.total_usd) fill('#a-total', found.total_usd, 'total');
    out.classList.toggle('none', !got.length);
    out.textContent = got.length ? 'Filled in: ' + got.join(', ') + '. Check each one against the email before saving.' : 'No booking details found in that text. Fill in the fields by hand.';
    aLeft();
  });

  $('#add-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var go = $('#a-go'); go.disabled = true; $('#a-err').textContent = '';
    var s = src();
    S.addBooking({ room: $('#a-room').value, check_in: $('#a-ci').value, check_out: $('#a-co').value, adults: +$('#a-ad').value, children: +$('#a-ch').value,
      name: $('#a-nm').value, phone: $('#a-ph').value, email: $('#a-em').value, note: $('#a-note').value, source: s,
      ota_ref: OTA[s] ? $('#a-ref').value : '', total_usd: OTA[s] ? $('#a-total').value : '' }).then(function (b) {
      closeDlg(); fresh = b.id;
      var over = b.over && b.over.length ? ' But the ' + shortRoom(b.room_name) + ' is now overbooked on ' + b.over.map(nice).join(', ') + ': move a guest to another room.' : '';
      toast('Saved ' + (b.ota_ref || b.ref) + ' for ' + b.name + '. The room is off sale on the website for those nights.' + over, !!over);
      return load(true);
    }, function (x) {
      if (x.code === 'expired') { closeDlg(); return showLogin(S.message(x)); }
      $('#a-err').textContent = x.code === 'too_long' ? 'A booking here can be up to ' + R.MAX_NIGHTS + ' nights. Add a longer stay as two bookings.' :
        x.code === 'past_dates' ? 'That stay has already ended. Only stays still running or to come can be added.' : S.message(x);
      if (x.code === 'sold_out') aLeft();
    }).then(function () { go.disabled = false; });
  });

  /* ---------- demo: example bookings, so the page can be seen at work ---------- */
  /* Their numbers are UK ones kept for drama (07700 900xxx) and their emails are example.com, so a tap reaches nobody. */
  function examples() {
    var d = function (n) { return S.addDays(S.today(), n); }, first = null;
    var step = function (fn) { return function () { return Promise.resolve().then(fn).then(null, function () { return null; }); }; };
    return Promise.resolve()
      .then(step(function () { return S.overview(14).then(function (o) { if (!o.settings.counts_set_at) return S.setRooms({ deluxe: 2, balcony: 2, suite: 1 }, 24); }); }))
      .then(step(function () { return S.request({ room: 'balcony', check_in: d(2), check_out: d(5), adults: 2, children: 0, name: 'Ama Mensah', email: 'ama@example.com', phone: '+44 7700 900101', arrival: '18:40', flight: 'SN 243', pickup: true }).then(function (r) { first = r.ref; }); }))
      .then(step(function () { return S.overview(14).then(function (o) { var b = o.requests.filter(function (x) { return x.ref === first; })[0]; if (b) return S.decide(b.id, 'confirm'); }); }))
      .then(step(function () { return S.addBooking({ room: 'suite', check_in: d(0), check_out: d(3), adults: 2, children: 2, name: 'Jonas Berg', email: '', source: 'booking.com', ota_ref: '4021334455', total_usd: '435' }); }))
      .then(step(function () { return S.addBooking({ room: 'deluxe', check_in: d(1), check_out: d(4), adults: 1, children: 0, name: 'Lena Fox', source: 'expedia', ota_ref: '72339158840112' }); }))
      .then(step(function () { return S.addBooking({ room: 'deluxe', check_in: d(5), check_out: d(6), adults: 1, children: 0, name: 'Mohamed Sesay', phone: '+44 7700 900102', source: 'phone' }); }))
      .then(step(function () { return S.request({ room: 'deluxe', check_in: d(1), check_out: d(3), adults: 2, children: 0, name: 'Fatmata Conteh', email: 'fatmata@example.com', phone: '+44 7700 900103', pickup: true, arrival: '21:15' }); }))
      .then(step(function () { return S.request({ room: 'suite', check_in: d(7), check_out: d(10), adults: 2, children: 1, name: 'Daniel Okafor', email: 'daniel@example.com', note: 'Travelling with a baby: could we have a cot?', pickup: false }); }));
  }
  function addExamples(e) {
    var b = e && e.currentTarget; if (b) b.disabled = true;
    examples().then(function () { return load(); }).then(function () { toast('Example bookings added. Clear demo data to start again.'); });
  }
  function start() { return load(); }

  /* ---------- keep it current ---------- */
  setInterval(function () { if (shown && document.visibilityState === 'visible' && !dlg.open) load(true); }, 30000);
  document.addEventListener('visibilitychange', function () { if (shown && document.visibilityState === 'visible') load(true); });
  window.addEventListener('storage', function (e) { if (shown && !S.live && (e.key === S.demoKey || e.key === 'aww-demo-staff')) load(true); });

  var tab0 = null; try { tab0 = sessionStorage.getItem('aww-tab'); } catch (e) { /* fine */ }
  if (tab0 && $('#t-' + tab0)) setTab(tab0);
  if (S.session()) { showApp(); start(); } else showLogin();
})();
