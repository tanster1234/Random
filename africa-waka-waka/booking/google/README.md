# Africa Waka Waka: bookings in a Google Sheet

With the sheet switched on, the booking drawer on the website shows how many rooms of each type are left for the chosen dates. Each request lands in the sheet as a row, and reception works on the reception page, `africawakawaka.com/admin`, signing in with a passcode. Reception also adds bookings from Booking.com, Expedia, the phone and the desk there, so the website never sells a night that is already taken.

`book.php` keeps sending the two emails it sends today: one to the hotel and a copy to the guest. If Google can't be reached, the request still goes by email, so nothing is lost.

It costs nothing. A Google account and Apps Script are free, and nothing pauses when there are no bookings for a while.

**Which Google account.** Use the hotel's own, ideally contactafricawakawaka@gmail.com, which already receives the booking emails. Bookings then belong to the hotel from the start.

## Steps (about 15 minutes, on a computer)

1. **Make the sheet.** Open a browser window signed in to that Google account only. A private window works. Google's scripts often fail to get permission when several accounts are signed in. At sheets.google.com, create a blank spreadsheet and name it *Africa Waka Waka bookings*.
2. **Add the script.**
   - In the sheet, choose **Extensions → Apps Script**.
   - Delete what is in `Code.gs` and paste the whole of this folder's `Code.gs`. Press **Save** (the disk icon).
   - Click *Untitled project* and name it *Africa Waka Waka bookings*.
3. **Set up the tabs and get the passcode.** Go back to the sheet and reload it. A **Bookings** menu appears after a few seconds. Choose **Bookings → Set up this sheet**.
   - The first time, Google asks for permission. Choose the account.
   - On *Google hasn't verified this app*, click **Advanced**, then **Go to Africa Waka Waka bookings (unsafe)**. That warning is normal for a script you added yourself.
   - Tick **Select all** if it is offered, then click **Continue**. The script only opens this spreadsheet, and sends email only if you turn on the extra alert (see Settings below).
   - If nothing happens after you allow it, choose **Bookings → Set up this sheet** again.
   - It makes the **Bookings**, **Rooms** and **Settings** tabs. Then it shows the **reception passcode**, like `K7QM-3XRT-9HCP`. Write it down now, because it is shown only once.
4. **Put the script on the web.** Go back to the Apps Script tab.
   - Click **Deploy → New deployment**. Next to *Select type*, click the gear and choose **Web app**.
   - Set **Execute as** to **Me** and **Who has access** to **Anyone**. Click **Deploy**, and allow access again if asked.
   - Copy the **Web app URL**. It starts with `https://script.google.com/` and ends in `/exec`.
   - To check it, open the address in a private window. It should say *Africa Waka Waka bookings: this address works.* If Google asks you to sign in instead, **Who has access** isn't set to **Anyone**.
   - "Anyone" only lets the website reach the script without a Google login. Visitors can ask what is free and send a request. They can't open the sheet, and everything else needs the passcode.
5. **Connect the website.** Put the `/exec` address in `booking-config.js`, in the website's main folder:
   `window.AWW_BOOKING = { sheet: 'https://script.google.com/macros/s/…/exec' };`
   Upload that file to `public_html`, then clear the cache in GoDaddy's website firewall. The address isn't secret. Never put the passcode in that file.
   **When you upload a new website zip later**, keep this `booking-config.js`. A zip built before the address was added has an empty one.
6. **Sign in and set the room counts.**
   - Open `africawakawaka.com/admin` and type the passcode. Small letters and spaces are fine.
   - **Rooms** already has the hotel's counts: 2 Deluxe Suites, 2 Pool View Suites and 1 Executive Suite. Change them there if a room is added or taken out of use. A request holds its room for 24 hours to start; change that there too.
7. **Enter what is already booked.** Add every confirmed stay still to come: from Booking.com, Expedia, the phone and the desk. Use **Booking.com / Expedia booking** or **Phone or walk-in**. From then on, each new booking from another website goes in the same way, as soon as its email arrives.

## Bookings from Booking.com and Expedia

The sheet can't see Booking.com or Expedia by itself, so reception adds each booking from them on the reception page:

1. Tap **Booking.com / Expedia booking**.
2. Open **Paste the confirmation email**. Copy the whole booking email (or the reservation page in the extranet), paste it, and tap **Fill in from the email**. It fills in what it finds: the booking number, dates, room, adults, the guest's name and the total in dollars. Emails differ, so **check each field against the email** and fix anything it missed.
3. Tap **Save booking**. It is confirmed at once, and those nights come off sale on the website.

Good to know:
- A booking from another website has already been sold there, so it is always saved, even when that room type is full here. The page then warns that the room is overbooked on those nights. The calendar shows those nights in red, so reception can move a guest to another room.
- The same booking number can't be saved twice.
- When a guest cancels on Booking.com or Expedia, find the stay under **Coming up** and tap **Cancelled on Booking.com** (or Expedia) twice. The room goes back on sale.
- Booking.com and Expedia still sell rooms the website has sold. Close those nights in their extranets (or lower the rooms they may sell) when the website fills a room type. A channel manager such as Beds24 or Cloudbeds would do both sides automatically, for a monthly fee.

## Updating the script later

Paste the new `Code.gs` over the old one and save. Then go to **Deploy → Manage deployments**, select the deployment and click the pencil (**Edit**). Set **Version** to **New version** and click **Deploy**. The `/exec` address stays the same. A **New deployment** would make a new address, and the website would keep using the old version.

## Good to know

- **The tabs.**
  - **Bookings** has one row per request or booking. It holds the reference (AWW-XXXXXX), status, room, dates, adults, children, guest, where it came from, the Booking.com or Expedia number, airport pickup, flight, note, total, and when it was received and answered. Times are GMT, which is Lungi's time all year.
  - **Rooms** has each room type, its price a night, how many rooms the hotel has, and how many people it sleeps.
  - **Settings** has the hold time, the extra alert email, and the reception page address.
  - Keep the tab names and column headings as they are.
- **Settings → Alert email.** It is `off` to start, because `book.php` already emails the hotel for each request. To also get an alert from the sheet itself, put addresses there, separated by commas. Gmail allows about 100 emails a day. **Bookings → Send a test alert email** checks it.
- **Editing by hand is fine.**
  - You can move columns or add new ones, such as *Room number*. The script finds its columns by their headings.
  - A typed row counts once it has a Status, a Room (as on the Rooms tab), a Check-in and a Check-out. Type dates like `2026-12-28` or `28/12/2026` (day first).
  - Statuses are `pending`, `confirmed`, `declined` and `cancelled`. Sources are `web`, `phone`, `walk-in`, `booking.com`, `expedia` and `other`.
  - The reception page is the easier way, and it checks the dates for you.
- **Prices.** Website requests are totalled at the Rooms tab's prices. The website's room cards show the prices in `js/booking.js`, so change both together. A booking from Booking.com or Expedia keeps the total you type in.
- **What counts as taken.** A night is off sale once confirmed bookings, plus requests still on hold, use every room of that type. Declined, cancelled and expired requests free the room.
- **Holds.** A request holds its room while reception decides, for the hours set on Rooms. Requests hold at most half the rooms of a type on any night, but always at least one, so a request for the one Executive Suite holds it. That stops a burst of requests from taking a type off sale. Further requests still reach reception, marked as holding no room.
- **Limits.**
  - Stays are up to 60 nights, up to 18 months ahead, as the booking drawer already allows.
  - One email address or phone number can have three requests waiting.
  - The form stops taking requests while 300 from the last day are waiting.
- **Signing in.**
  - The passcode keeps a phone or computer signed in for 30 days.
  - **Bookings → New reception passcode** makes a new one and signs every device out. **Bookings → Set reception passcode** lets you type your own, of at least 8 letters and numbers.
  - Wrong tries don't lock anyone out, so choose a passcode a stranger can't guess.
  - The Bookings menu works on a computer, not in the Google Sheets phone app.
- **If the reception page says "No connection"** on one computer but works on a phone, that browser is blocking Google, usually through an ad blocker or VPN. Allow africawakawaka.com and script.google.com in it.
- **Who can see what.** Guests' names, emails and numbers are in the sheet, so share it only with staff who should see them. Anyone with the passcode sees the same on the reception page.
