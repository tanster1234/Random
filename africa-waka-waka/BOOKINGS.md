# Switching on real bookings

## New: rooms left, a reception page and Booking.com / Expedia bookings (Google Sheet)

The site now carries a booking system built on a free Google Sheet that the hotel owns:

- The booking drawer shows how many rooms of each type are left for the chosen dates, and never offers a full one.
- Each request is saved in the sheet. Reception confirms or declines it at **africawakawaka.com/admin**, which also has a
  calendar of rooms left and the room counts.
- Reception adds bookings from **Booking.com, Expedia**, the phone and the desk there. It can fill them in from a pasted
  confirmation email. Those nights then come off sale on the website.
- `book.php` keeps sending both emails described below. If Google can't be reached, the request still goes by email.

It is off until the sheet's address is in `booking-config.js`. Until then everything works as described below, and
`/admin` is a demo (username `admin`, password `admin`). Setup steps: `booking/google/README.md`. Tests:
`booking/README.md`.

## Booking requests by email

Booking requests go to `book.php`, a small script on the website's GoDaddy hosting. For each
request it sends two emails through the hosting's own mail, with no outside service or key:

- **To the hotel:** every detail of the request. Pressing **Reply** answers the guest.
- **To the guest:** a copy headed "We’ve received your booking request", which says plainly
  that it is not a booking confirmation and the room is not reserved yet, and that reception
  will reply to confirm. Replying to it reaches the hotel.

The website says the same thing before and after sending: a request is not a booking until the
hotel replies to confirm.

## Setup (about 10 minutes)

1. The inboxes are set at the top of `book.php`. Requests go to `HOTEL_EMAIL`
   (contactafricawakawaka@gmail.com), which also receives guests' replies, with a copy to
   `HOTEL_COPY` (awwreceptionist@gmail.com). To change them later: cPanel → File Manager →
   `public_html` → right-click `book.php` → Edit.
2. Upload `book.php`, `index.html`, `js/booking.js` and `css/booking.css` to the same places in
   `public_html`, replacing the old files.
3. Clear the cache in GoDaddy's website firewall, so visitors get the new files.
4. Let Gmail verify the emails. Gmail turns away or spam-folders mail it can't trace to the
   domain, so do this before relying on the form. Open cPanel → Email Deliverability; next to
   africawakawaka.com click Manage, and add the records it suggests at GoDaddy (Domain → DNS).
   DKIM is a new TXT record. For SPF, edit the existing record rather than adding a second
   one, and keep `include:secureserver.net` in it, because the domain's Microsoft 365 email
   relies on it.
5. Make a test booking with your own email address. Within a few minutes three emails should
   arrive: one at each hotel inbox and one at yours. Check Spam too, and mark them "Not spam".

Until `HOTEL_EMAIL` is set, the tool runs in **preview mode**: it works end to end, sends nothing,
and tells visitors to call +232 90 417670 instead.

## Good to know

- Requests are never instant confirmations. Reception checks availability, including rooms sold
  elsewhere, then confirms by replying to the email or suggests other dates. To take a deposit,
  put a payment link or mobile-money details in that reply.
- The wording of both emails lives in `book.php` (`hotel_text`, `guest_text` and their HTML
  versions).
- Every request is also saved to `booking-requests.csv` in the hosting's home folder, one level
  above `public_html`, so it isn't public. Download it from cPanel's File Manager if an email ever
  goes missing. Set `LOG_FILE` to `''` in `book.php` to turn this off.
- Spam protection: a hidden field that only bots fill in, a limit of 3 requests per visitor in 10
  minutes and 10 a day, and requests sent from other websites are refused. The guest's copy only
  repeats checked details (dates, room, guests), so the form can't be used to send messages to
  other people.
- GoDaddy's hosting sends up to 500 emails an hour, and each request uses two.
- If requests grow to several a day, or double bookings with Booking.com start happening, move
  to a booking engine with a channel manager (for example Beds24 or Cloudbeds).
