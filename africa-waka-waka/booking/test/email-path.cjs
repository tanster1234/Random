// node booking/test/email-path.cjs <site url, sheet up> <site url, sheet down> <sheet url> <mail file>
// The drawer with book.php running (php -S, with sendmail_path writing to <mail file>):
// with the sheet, the request is saved there and book.php still sends both emails, the hotel's linking to /admin;
// with the sheet unreachable, the request goes by email alone, as before.
const { chromium } = require('playwright');
const fs = require('fs');
const [UP, DOWN, SHEET, MAIL] = process.argv.slice(2);
let fails = 0;
const ok = (n, c, i) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && i !== undefined ? '  ' + JSON.stringify(i) : '')); };
const day = (n) => { const d = new Date(); d.setUTCHours(12, 0, 0, 0); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
async function book(page, site, email) {
  await page.goto(site);
  await page.waitForFunction(() => window.AWWBooking);
  await page.evaluate((ci) => window.AWWBooking.open({ checkin: ci, nights: 3 }), day(10));
  await page.waitForTimeout(1500);  // the drawer asks book.php whether it is set up
  await page.click('.bk-room:nth-child(1)');
  await page.click('[data-bk-next]');
  await page.fill('input[name="name"]', 'Kofi Boateng');
  await page.fill('input[name="email"]', email);
  await page.click('[data-bk-next]');
  await page.waitForSelector('.bk-step[data-step="4"]:not([hidden])', { timeout: 90000 });
  return { ref: await page.textContent('.bk-done .ref dd'), text: await page.textContent('[data-done-text]') };
}
(async () => {
  await fetch(SHEET + '/test/reset');
  try { fs.unlinkSync(MAIL); } catch (e) { /* none yet */ }
  const b = await chromium.launch(), page = await b.newPage();
  const a = await book(page, UP, 'kofi@example.com');
  const tab = await (await fetch(SHEET + '/test/tab?name=Bookings')).json();
  ok('with the sheet: the request is in the sheet', tab.some((r) => r[0] === a.ref), a);
  const m1 = fs.readFileSync(MAIL, 'utf8');
  ok('book.php emailed the hotel with the same reference and the reception page link', m1.includes(a.ref) && m1.includes('https://africawakawaka.com/admin/'), m1.slice(0, 400));
  ok('and the guest got a copy, which the page says', /copy is on its way to kofi@example.com/.test(a.text), a.text);
  fs.unlinkSync(MAIL);
  const c = await book(page, DOWN, 'kofi2@example.com');
  const m2 = fs.readFileSync(MAIL, 'utf8');
  ok('sheet unreachable: the request still goes by email, without the reception page line', m2.includes(c.ref) && !m2.includes('/admin/') && /copy is on its way/.test(c.text), [c, m2.slice(0, 300)]);
  await b.close();
  console.log(fails ? fails + ' failed' : 'all passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
