// node booking/test/e2e.cjs <site url> <sheet url> <shots dir> : the booking drawer and the reception page together, in Chromium.
// <site url> serves an unzipped copy of the site whose booking-config.js names the stand-in sheet (mock-sheet.mjs), e.g.
//   http://127.0.0.1:8771/  and  http://127.0.0.1:54322
// Nothing here talks to Google. book.php doesn't run on a plain file server, so the drawer saves to the sheet without emails.
const { chromium } = require('playwright');
const fs = require('fs');
const [SITE, SHEET, OUT] = process.argv.slice(2);
let fails = 0;
const ok = (name, cond, info) => { if (!cond) fails++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (!cond && info !== undefined ? '  ' + JSON.stringify(info) : '')); };
const day = (n) => { const d = new Date(); d.setUTCHours(12, 0, 0, 0); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const nice = (v) => { const p = v.split('-'); return new Date(+p[0], +p[1] - 1, +p[2], 12).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); };

const PASTE = `Booking.com
New booking! (4021998877, ${nice(day(3))})

Booking number: 4021998877
Guest name: Jonas Berg
Check-in: ${nice(day(3))}
Check-out: ${nice(day(5))}
Deluxe Single Room - 2 adults
Total price: US$230`;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  await fetch(SHEET + '/test/reset');
  const { passcode } = await (await fetch(SHEET + '/test/passcode')).json();
  const browser = await chromium.launch();
  for (const [w, h, tag] of [[1440, 900, 'laptop'], [390, 844, 'phone']]) {
    await fetch(SHEET + '/test/reset');
    const pass = (await (await fetch(SHEET + '/test/passcode')).json()).passcode;
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
    const errors = [];
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !/book\.php|501|favicon/.test(m.text())) errors.push(m.text()); });

    /* reception signs in with the passcode and sets the counts */
    await page.goto(SITE + 'admin/');
    ok(tag + ': reception asks for the passcode only', await page.isHidden('#l-user-f') && (await page.textContent('#l-pw-label')) === 'Reception passcode');
    await page.screenshot({ path: OUT + '/' + tag + '-signin.png' });
    await page.fill('#l-pw', 'wrong-code-1');
    await page.click('#l-go');
    await page.waitForFunction(() => document.querySelector('#l-err').textContent.length > 0);
    ok(tag + ': a wrong passcode is refused', /not right/.test(await page.textContent('#l-err')));
    await page.fill('#l-pw', pass.toLowerCase());
    await page.click('#l-go');
    await page.waitForSelector('#app:not([hidden])');
    await page.click('#t-rooms');
    ok(tag + ': the hotel\'s counts are in from the start', await page.isHidden('#set-counts') && await page.inputValue('#rc-deluxe') === '2' && await page.inputValue('#rc-balcony') === '2' && await page.inputValue('#rc-suite') === '1' && /hotel’s counts/.test(await page.textContent('#rooms-saved')));
    await page.fill('#rc-deluxe', '1'); await page.fill('#rc-balcony', '2'); await page.fill('#rc-suite', '1');
    await page.click('#rooms-go');
    await page.waitForSelector('#set-counts[hidden]', { state: 'attached' });
    await page.click('#t-req');

    /* a Booking.com booking, filled in from the pasted email */
    await page.click('#add-ota');
    await page.waitForSelector('#add-dlg[open]');
    ok(tag + ': the Booking.com form opens on Booking.com with the booking number first', await page.isChecked('input[name="a-src"][value="booking.com"]') && await page.evaluate(() => document.activeElement.id) === 'a-ref');
    await page.click('#paste summary');
    await page.fill('#p-text', PASTE);
    await page.click('#p-go');
    const got = await page.evaluate(() => { const a = (q) => document.querySelector(q).value; return { ref: a('#a-ref'), ci: a('#a-ci'), co: a('#a-co'), room: a('#a-room'), ad: a('#a-ad'), nm: a('#a-nm'), total: a('#a-total'), out: document.querySelector('#p-out').textContent }; });
    ok(tag + ': the pasted email fills in number, dates, room, adults, name and total', got.ref === '4021998877' && got.ci === day(3) && got.co === day(5) && got.room === 'deluxe' && got.ad === '2' && got.nm === 'Jonas Berg' && got.total === '230', got);
    await page.screenshot({ path: OUT + '/' + tag + '-add-ota.png' });
    await page.click('#a-go');
    await page.waitForSelector('#add-dlg:not([open])', { state: 'attached' });
    await page.waitForFunction(() => /Saved 4021998877/.test(document.querySelector('#toast').textContent));
    ok(tag + ': saved, and it shows under Coming up with Booking.com and its number', await page.isVisible('#up-list .card:has(.chip.src:text("Booking.com")):has-text("4021998877")'));
    await page.click('#add-ota');
    await page.fill('#a-ref', '4021998877'); await page.fill('#a-nm', 'Again');
    await page.click('#a-go');
    await page.waitForFunction(() => document.querySelector('#a-err').textContent.length > 0);
    ok(tag + ': the same number twice is caught', /already saved/.test(await page.textContent('#a-err')));
    await page.click('#add-x');

    /* a guest books on the website */
    const g = await ctx.newPage();
    g.on('pageerror', (e) => errors.push('home: ' + e));
    await g.goto(SITE);
    await g.waitForFunction(() => window.AWWBooking && window.AWWStore);
    await g.evaluate((ci) => window.AWWBooking.open({ checkin: ci, nights: 2 }), day(3));
    await g.waitForSelector('.bk-step[data-step="2"]:not([hidden])');
    await g.waitForFunction(() => /Fully booked on these dates/.test(document.querySelector('[data-bk-rooms]').textContent));
    const rooms = await g.evaluate(() => [...document.querySelectorAll('.bk-room')].map((l) => ({ off: l.classList.contains('is-off'), t: (l.querySelector('.warn,.left') || {}).textContent || '' })));
    ok(tag + ': the drawer shows the Deluxe fully booked, 2 balcony rooms left and the last suite', rooms[0].off && /Fully booked/.test(rooms[0].t) && /2 left/.test(rooms[1].t) && /Last room/.test(rooms[2].t), rooms);
    await g.screenshot({ path: OUT + '/' + tag + '-drawer-rooms.png' });
    await g.click('.bk-room:nth-child(2)');
    await g.click('[data-bk-next]');
    await g.fill('input[name="name"]', 'Ama Mensah');
    await g.fill('input[name="email"]', 'ama@example.com');
    await g.fill('input[name="phone"]', '+232 76 100 001');
    await g.fill('input[name="arrival"]', '18:40');
    await g.fill('input[name="flight"]', 'SN 243');
    await g.fill('textarea[name="notes"]', 'Ground floor if possible');
    await g.click('[data-bk-next]');
    await g.waitForSelector('.bk-step[data-step="4"]:not([hidden])');
    const ref = await g.textContent('.bk-done .ref dd');
    ok(tag + ': the request is saved and gets an AWW- reference', /^AWW-[A-Z0-9]{6}$/.test(ref), ref);
    await g.screenshot({ path: OUT + '/' + tag + '-drawer-done.png' });

    /* reception sees it, confirms it */
    await page.bringToFront();
    await page.reload();
    await page.waitForSelector('#req-list .card');
    const card = await page.textContent('#req-list .card');
    ok(tag + ': reception sees the request with party, pickup and flight', /Ama Mensah/.test(card) && /2 adults/.test(card) && /Airport pickup · lands 18:40 · flight SN 243/.test(card) && card.includes(ref), card);
    ok(tag + ': the tab counts one waiting', (await page.textContent('#req-n')) === '1');
    await page.screenshot({ path: OUT + '/' + tag + '-requests.png', fullPage: true });
    await page.click('#req-list .card .btn.ok');
    await page.waitForFunction(() => /Confirmed/.test(document.querySelector('#toast').textContent));
    ok(tag + ': confirmed; Email the guest is offered', await page.isVisible('#up-list .card:has-text("Ama Mensah") a.btn:text("Email the guest")'));
    const mail = await page.getAttribute('#up-list .card:has-text("Ama Mensah") a.btn:text("Email the guest")', 'href');
    ok(tag + ': the email to the guest is filled in', /^mailto:ama@example\.com\?subject=/.test(mail) && /is%20confirmed/.test(mail), mail);
    await page.click('#t-cal');
    await page.waitForSelector('#cal tbody tr');
    const row = await page.$$eval('#cal tbody tr', (rs) => rs.map((r) => [...r.querySelectorAll('td')].slice(3, 5).map((c) => c.textContent)));
    ok(tag + ': the calendar shows nights 3 and 4 full for the Deluxe and one balcony left', JSON.stringify(row[0]) === '["0","0"]' && JSON.stringify(row[1]) === '["1","1"]', row);
    await page.screenshot({ path: OUT + '/' + tag + '-calendar.png' });
    await page.click('#t-req');
    /* an Expedia booking into the full Deluxe: saved, with a warning */
    await page.click('#add-ota');
    await page.check('input[name="a-src"][value="expedia"]', { force: true });
    ok(tag + ': Expedia asks for the itinerary number', /Expedia itinerary number/.test(await page.textContent('#a-ref-l')));
    await page.fill('#a-ref', '72339158840112');
    await page.fill('#a-ci', day(4)); await page.dispatchEvent('#a-ci', 'change');
    await page.fill('#a-co', day(5)); await page.dispatchEvent('#a-co', 'change');
    await page.selectOption('#a-room', 'deluxe');
    await page.waitForFunction(() => /already full/.test(document.querySelector('#a-left').textContent));
    await page.fill('#a-nm', 'Lena Fox');
    await page.click('#a-go');
    await page.waitForFunction(() => /overbooked/.test(document.querySelector('#toast').textContent));
    ok(tag + ': an Expedia booking into a full room is saved with an overbooked warning', /Saved 72339158840112/.test(await page.textContent('#toast')));
    await page.screenshot({ path: OUT + '/' + tag + '-overbooked.png' });
    const tab = await (await fetch(SHEET + '/test/tab?name=Bookings')).json();
    const srcCol = tab[0].indexOf('Source');
    ok(tag + ': the sheet has the website request, the Booking.com and the Expedia rows', JSON.stringify(tab.slice(1).map((r) => r[srcCol]).sort()) === '["booking.com","expedia","web"]', tab.slice(1).map((r) => r[srcCol]));
    ok(tag + ': no page errors', errors.length === 0, errors);
    await ctx.close();
  }
  await browser.close();
  console.log(fails ? '\n' + fails + ' failed' : '\nall passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
