// node booking/test/sheet.test.mjs : the Google Sheet script (booking/google/Code.gs) on its own, in the fake Apps Script.
// Run booking/build.sh first, so Code.gs carries the current rules.
import { makeGas, findRow } from './gas-fake.mjs';

let fails = 0;
const ok = (name, cond, info) => { if (!cond) fails++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (info !== undefined && !cond ? '  ' + (typeof info === 'string' ? info : JSON.stringify(info)) : '')); };
const day = (n) => { const d = new Date(); d.setUTCHours(12, 0, 0, 0); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ready = (o) => { const g = makeGas(o); g.run('onOpen'); g.run('setupSheet'); return g; };
const ask = (g, a, args, token) => { const r = g.post({ a, args, token }); return r.json && 'ok' in r.json ? r.json.ok : { error: r.json && r.json.error, detail: r.json && r.json.detail }; };
const staff = (g) => ask(g, 'signIn', { passcode: g.passcode() }).token;
const guest = (o) => ({ room: 'suite', check_in: day(5), check_out: day(7), adults: 2, children: 1, name: 'Ama Mensah', email: 'ama@example.com',
  phone: '+232 76 100 001', arrival: '14:35', flight: 'SN 243', pickup: true, note: 'Late check-in please', ...o });
const left = (g, a, z) => Object.fromEntries(ask(g, 'availability', { check_in: day(a), check_out: day(z) }).rooms.map((r) => [r.key, r.left]));
const counts = (g, t, c, h = 24) => ask(g, 'setRooms', { counts: c, hold_hours: h }, t);

/* 1. setting up */
{
  const g = ready();
  ok('setup: Bookings, Rooms and Settings tabs', g.ss.getSheets().map((s) => s.getName()).join() === 'Bookings,Rooms,Settings');
  const head = g.tab('Bookings')[0];
  ok('setup: the Bookings headings', head.join('|') === 'Ref|Status|Room|Check-in|Check-out|Nights|Adults|Children|Name|Phone|Email|Source|Booking.com / Expedia number|Airport pickup|Flight lands|Flight|Note|Payment|Price a night ($)|Total ($)|Held until (GMT)|Received (GMT)|Answered (GMT)|ID', head);
  ok('setup: the three room types with rates and how many they sleep', JSON.stringify(g.tab('Rooms').slice(1)) === JSON.stringify([
    ['deluxe', 'Deluxe Suite', 115, 2, 2], ['balcony', 'Pool View Suite', 125, 2, 2], ['suite', 'Executive Suite', 145, 1, 5]]), g.tab('Rooms'));
  ok('the hotel\'s counts (2 Deluxe, 2 Pool View, 1 Executive Suite) count from the start', JSON.stringify(left(g, 5, 7)) === '{"deluxe":2,"balcony":2,"suite":1}', left(g, 5, 7));
  const set = Object.fromEntries(g.tab('Settings').slice(1).map((r) => [r[0], r[1]]));
  ok('setup: the sheet\'s own alert email is off (book.php emails the hotel) and the reception link is africawakawaka.com/admin/', set['Alert email'] === 'off' && set['Reception page'] === 'https://africawakawaka.com/admin/', set);
  const src = (g.sheet('Bookings').getRange(300, head.indexOf('Source') + 1).getDataValidation() || {}).requireValueInList;
  ok('setup: the Source drop-down lists Booking.com and Expedia', src && src[0].join() === 'web,phone,walk-in,booking.com,expedia,other', src);
  ok('the web address answers in a browser', /Africa Waka Waka bookings: this address works/.test(g.get()));
}

/* 2. a request from the booking drawer, with the "counts saved" setting emptied (nothing is ever full) */
{
  const g = ready(), rows = g.tab('Settings');
  g.sheet('Settings').getRange(rows.findIndex((r) => r[0] === 'Room counts saved (GMT)') + 1, 2).setValue('');
  const av = ask(g, 'availability', { check_in: day(5), check_out: day(7) });
  ok('before the counts are set, the drawer is told not to show rooms left', av.counts_set === false && av.rooms.every((r) => r.left === null), av);
  const r = ask(g, 'request', guest());
  ok('a request gets an AWW- reference book.php accepts', /^AWW-[A-Z0-9]{6}$/.test(r.ref || ''), r);
  ok('it holds no room while the counts are not set', r.hold_until === null, r);
  const row = findRow(g, r.ref), v = (h) => row.values[row.col[h] - 1];
  ok('the row has adults, children, pickup, flight and the note', v('Adults') === 2 && v('Children') === 1 && v('Airport pickup') === 'yes' && v('Flight lands') === '14:35' && v('Flight') === 'SN 243' && v('Note') === 'Late check-in please' && v('Source') === 'web',
    [v('Adults'), v('Children'), v('Airport pickup'), v('Flight lands'), v('Flight'), v('Note')]);
  ok('total and price from the Rooms tab', v('Price a night ($)') === 145 && v('Total ($)') === 290 && v('Room') === 'Executive Suite');
  ok('no extra alert email: book.php sends the emails', g.st.mail.length === 0, g.st.mail);
  ok('email is required', ask(g, 'request', guest({ email: '' })).error === 'bad_email');
  ok('phone is optional', /^AWW-/.test(ask(g, 'request', guest({ phone: '', email: 'b@example.com' })).ref || ''));
  ok('a party bigger than the room sleeps is refused', ask(g, 'request', guest({ room: 'deluxe', adults: 2, children: 1, email: 'c@example.com' })).error === 'too_many_guests');
  ok('stays up to 60 nights', ask(g, 'request', guest({ check_in: day(5), check_out: day(66), email: 'd@example.com' })).error === 'too_long' &&
    /^AWW-/.test(ask(g, 'request', guest({ check_in: day(5), check_out: day(65), email: 'd@example.com' })).ref || ''));
  ok('up to 18 months ahead', ask(g, 'request', guest({ check_in: day(549), check_out: day(551), email: 'e@example.com' })).error === 'too_far');
  const g2 = ready(), r2 = (o) => ask(g2, 'request', guest({ room: 'deluxe', adults: 1, children: 0, phone: '', ...o }));
  ok('three waiting requests per email address, in any case', r2({ email: 'k@example.com' }).ref && r2({ email: 'K@example.com' }).ref && r2({ email: 'k@EXAMPLE.com' }).ref && r2({ email: 'k@example.com' }).error === 'too_many');
  ok('or per phone number, however it is written', r2({ email: 'p1@example.com', phone: '076 200 300' }).ref && r2({ email: 'p2@example.com', phone: '+232 76 200300' }).ref &&
    r2({ email: 'p3@example.com', phone: '0023276200300' }).ref && r2({ email: 'p4@example.com', phone: '+232 76 200 300' }).error === 'too_many');
}

/* 3. room counts set: rooms left, holds, sold out */
{
  const g = ready(), t = staff(g);
  ok('reception signs in with the passcode', typeof t === 'string' && t.length > 20);
  counts(g, t, { deluxe: 2, balcony: 3, suite: 1 });
  ok('with counts set, the drawer sees rooms left', JSON.stringify(left(g, 5, 7)) === '{"deluxe":2,"balcony":3,"suite":1}', left(g, 5, 7));
  const a = ask(g, 'request', guest({ room: 'deluxe', adults: 1, children: 0, email: 'a1@example.com' }));
  ok('the first request for a two-room type holds one', !!a.hold_until && left(g, 5, 7).deluxe === 1, a);
  const b = ask(g, 'request', guest({ room: 'deluxe', adults: 1, children: 0, email: 'a2@example.com' }));
  ok('the second does not (at most half the rooms are held)', b.hold_until === null && left(g, 5, 7).deluxe === 1, b);
  const s1 = ask(g, 'request', guest({ email: 'a3@example.com' }));
  ok('the one-room suite is held too (always at least one room)', !!s1.hold_until && left(g, 5, 7).suite === 0, s1);
  { const r5 = ask(g, 'request', guest({ email: 'a5@example.com', phone: '' })); ok('while it is held, a second suite request is refused', r5.error === 'sold_out', r5); }
  const ov = ask(g, 'overview', { days: 14 }, t);
  const sReq = ov.requests.find((x) => x.ref === s1.ref);
  ok('reception sees the request with its party and pickup', sReq && sReq.adults === 2 && sReq.children === 1 && sReq.pickup === true && sReq.flight === 'SN 243', sReq);
  ask(g, 'decide', { id: sReq.id, action: 'confirm' }, t);
  ok('a confirmed suite takes it off sale', left(g, 5, 7).suite === 0);
  ok('the website can\'t ask for a sold-out room', ask(g, 'request', guest({ email: 'a4@example.com' })).error === 'sold_out');
}

/* 4. bookings from Booking.com and Expedia, entered by reception */
{
  const g = ready(), t = staff(g);
  counts(g, t, { deluxe: 1, balcony: 3, suite: 1 });
  const add = (o) => ask(g, 'addBooking', { room: 'deluxe', check_in: day(3), check_out: day(5), adults: 2, children: 0, name: 'Jon Berg', source: 'booking.com', ota_ref: '4021334455', ...o }, t);
  const x = add();
  ok('a Booking.com booking is saved as confirmed with its number', x.status === 'confirmed' && x.source === 'booking.com' && x.ota_ref === '4021334455' && x.over.length === 0, x);
  const row = findRow(g, x.ref), v = (h) => row.values[row.col[h] - 1];
  ok('its row says Booking.com and keeps the number as text', v('Source') === 'booking.com' && v('Booking.com / Expedia number') === '4021334455' && v('Status') === 'confirmed', [v('Source'), v('Booking.com / Expedia number')]);
  ok('the same number again is refused as a duplicate', add({ name: 'Someone else' }).error === 'duplicate');
  const y = add({ source: 'expedia', ota_ref: 'EXP-77881', name: 'Lena Fox', total_usd: '298.50' });
  ok('an Expedia booking for a full type is still saved (it was already sold there), with the nights that are over', y.status === 'confirmed' && y.over.length === 2 && y.over[0] === day(3), y);
  ok('the total paid sets the price a night', y.total_usd === 298.5 && y.rate_usd === 149.25, y);
  ok('Booking.com and Expedia need their booking number', add({ ota_ref: '', name: 'No number' }).error === 'bad_ota_ref');
  ok('a phone booking for a full type is still refused', add({ source: 'phone', ota_ref: '' }).error === 'sold_out');
  ok('reception can record a stay that began yesterday', add({ room: 'balcony', check_in: day(-1), check_out: day(2), ota_ref: '4021339999' }).status === 'confirmed');
  ok('but not one that has ended', add({ room: 'balcony', check_in: day(-3), check_out: day(0), ota_ref: '4021338888' }).error === 'past_dates');
  ok('guests can\'t book a past date', ask(g, 'request', guest({ room: 'balcony', adults: 1, children: 0, check_in: day(-1), check_out: day(1) })).error === 'past_dates');
  const ov = ask(g, 'overview', { days: 7 }, t);
  ok('the calendar shows the overbooked nights as below zero', ov.nights[3].left.deluxe === -1, ov.nights[3]);
  const c = ask(g, 'decide', { id: y.id, action: 'cancel' }, t);
  ok('a cancellation on Expedia is cancelled here too, freeing the night', c.status === 'cancelled' && ask(g, 'overview', { days: 7 }, t).nights[3].left.deluxe === 0);
  ok('after a cancellation, the same number can be entered again', add({ source: 'expedia', ota_ref: 'EXP-77881', room: 'balcony' }).status === 'confirmed');
}

/* 5. rows typed into the sheet by hand */
{
  const g = ready(), b = g.sheet('Bookings'), t = staff(g);
  counts(g, t, { deluxe: 4, balcony: 4, suite: 2 });
  const head = g.tab('Bookings')[0];
  const put = (row, cells) => { for (const [h, val] of Object.entries(cells)) b.getRange(row, head.indexOf(h) + 1).setValue(val); };
  put(2, { Status: 'Confirmed', Room: 'executive suite', 'Check-in': day(3), 'Check-out': day(5), Name: 'Typed in', Adults: 3, Source: 'Booking.com', 'Booking.com / Expedia number': '123' });
  put(3, { Status: 'confirmed', Room: 'suite', 'Check-in': day(3), 'Check-out': day(4), Name: 'By key', Source: 'walkin' });
  const ov = ask(g, 'overview', { days: 7 }, t);
  const typed = ov.upcoming.find((x) => x.name === 'Typed in'), key = ov.upcoming.find((x) => x.name === 'By key');
  ok('a typed row counts, read by room name in any case, with Booking.com as its source', typed && typed.room === 'suite' && typed.source === 'booking.com' && typed.adults === 3 && typed.guests === 3, typed);
  ok('a row naming the room by its key counts, and "walkin" reads as walk-in', key && key.source === 'walk-in', key);
  ok('both take a suite', left(g, 3, 4).suite === 0);
}

/* 6. the optional alert email */
{
  const g = ready(), set = g.sheet('Settings'), rows = g.tab('Settings');
  set.getRange(rows.findIndex((r) => r[0] === 'Alert email') + 1, 2).setValue('desk@example.com');
  ask(g, 'request', guest());
  const m = g.st.mail[0];
  ok('with an address in Alert email, each request also sends an alert', g.st.mail.length === 1 && m && /desk@example\.com/.test(JSON.stringify(m)), g.st.mail);
  ok('the alert says adults, children and pickup, and links to /admin/', m && /2 adults and 1 child/.test(JSON.stringify(m)) && /Airport pickup: yes, lands 14:35, flight SN 243/.test(JSON.stringify(m)) && /africawakawaka\.com\/admin\//.test(JSON.stringify(m)), m);
}

console.log(fails ? '\n' + fails + ' failed' : '\nall passed');
process.exit(fails ? 1 : 0);
