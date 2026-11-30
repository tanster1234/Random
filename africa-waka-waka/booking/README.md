# Booking system: files and tests

The Google Sheet booking system was built from the Royal Hotel Makeni sample and adapted to Africa Waka Waka. It covers three
room types, adults and children, airport pickup, and bookings from Booking.com and Expedia entered by reception. The hotel's
setup steps are in `google/README.md`.

- `../js/booking-rules.js`: the booking rules (rooms left, holds, limits, reception's actions). Both the browser and the sheet run it.
- `../js/booking-store.js`: the same calls against the sheet, or a demo in this browser.
- `../js/booking.js`: the booking drawer. It uses the store when `booking-config.js` names the sheet, and book.php otherwise.
- `../admin/index.html`, `../css/admin.css`, `../js/admin.js`: the reception page at /admin.
- `../js/booking-paste.js`: fills the "Add a booking" form from a pasted Booking.com or Expedia email.
- `google/server.js`: the sheet's own code. `build.sh` joins it with the rules into `google/Code.gs`, the file pasted into Apps Script. Run it after changing either file.

## Tests

Run these from the africa-waka-waka folder. They need Node, and Playwright for the browser tests.

    sh booking/build.sh && node booking/test/sheet.test.mjs     # Code.gs in a stand-in Apps Script (gas-fake.mjs)
    node booking/test/mock-sheet.mjs 54322 &                    # a stand-in for the sheet's web app (never Google)
    sh package.sh                                               # then unzip dist/africa-waka-waka-site.zip into a folder,
                                                                # set booking-config.js to sheet: 'http://127.0.0.1:54322/exec',
                                                                # and serve it, e.g. python3 -m http.server 8771
    node booking/test/e2e.cjs http://127.0.0.1:8771/ http://127.0.0.1:54322 shots
        # reception signs in, sets counts, pastes a Booking.com email, a guest books, reception confirms,
        # Expedia overbooking warning; laptop and phone, with screenshots
    node booking/test/email-path.cjs <site with sheet> <site with an unreachable sheet> http://127.0.0.1:54322 mail.txt
        # with php -S and sendmail_path writing to mail.txt: book.php still sends both emails, and falls back when the sheet is down

The rate limit in book.php (3 requests in 10 minutes) also applies in tests. Clear `$(php -r 'echo sys_get_temp_dir();')/aww-booking-limits` between runs.
