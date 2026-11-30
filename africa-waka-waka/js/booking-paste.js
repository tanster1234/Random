/* Africa Waka Waka · reads a pasted Booking.com or Expedia confirmation email, for the reception page's
   "Add a booking" form. It fills in what it can find (where it came from, the booking number, the dates, the guest's
   name, the room, adults and children, the total in dollars) and leaves the rest. Emails differ, so reception always
   checks the fields before saving; nothing is saved from here. */
var AWWPaste = (function () {
  var MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function isoOf(y, m, d) {
    if (y < 100) y += 2000;
    if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 2020 && y <= 2100)) return null;
    var t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCMonth() === m - 1 ? y + '-' + pad(m) + '-' + pad(d) : null;
  }
  function month(w) { w = String(w || '').toLowerCase().slice(0, 3); var i = MONTHS.indexOf(w); return i < 0 ? 0 : i + 1; }
  /* the first date in a bit of text: 2026-12-05, 5 December 2026, Friday, 5 December 2026, Dec 5, 2026, 05/12/2026 (day first) */
  function firstDate(t) {
    var best = null, at = Infinity, m;
    var tries = [
      [/(\d{4})-(\d{1,2})-(\d{1,2})/, function (x) { return isoOf(+x[1], +x[2], +x[3]); }],
      [/(\d{1,2})(?:st|nd|rd|th)?\.?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})/, function (x) { return month(x[2]) ? isoOf(+x[3], month(x[2]), +x[1]) : null; }],
      [/([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/, function (x) { return month(x[1]) ? isoOf(+x[3], month(x[1]), +x[2]) : null; }],
      [/(\d{1,2})[\/.](\d{1,2})[\/.](\d{4}|\d{2})\b/, function (x) { return isoOf(+x[3], +x[2], +x[1]); }]
    ];
    tries.forEach(function (p) {
      var re = new RegExp(p[0].source, 'g');
      while ((m = re.exec(t))) { var v = p[1](m); if (v && m.index < at) { best = v; at = m.index; } if (v) break; }
    });
    return best;
  }
  /* the text after a label such as "Check-in:" up to the next line or so */
  function after(t, label) {
    var m = new RegExp('(?:' + label + ')\\s*(?:date)?\\s*[:\\-–]?\\s*([^\\n]{0,80}(?:\\n[^\\n]{0,40})?)', 'i').exec(t);
    return m ? m[1] : '';
  }
  function parse(text, rooms) {
    var t = String(text || '').replace(/ /g, ' ').replace(/\r\n?/g, '\n');
    var out = {}, low = t.toLowerCase();
    if (!t.trim()) return out;
    if (/booking\.com/.test(low)) out.source = 'booking.com';
    else if (/expedia|hotels\.com|vrbo/.test(low)) out.source = 'expedia';

    var ref = /(?:booking|reservation|confirmation|itinerary)\s*(?:number|no\.?|id|code|#)\s*[:#.\-–]?\s*#?\s*([A-Z0-9][A-Z0-9\-]{3,39})/i.exec(t);
    if (ref && /\d/.test(ref[1])) out.ota_ref = ref[1];
    else if (out.source === 'booking.com' && (ref = /\b(\d{10})\b/.exec(t))) out.ota_ref = ref[1];

    var ci = firstDate(after(t, 'check[\\s-]?in|arrival|arriving'));
    var co = firstDate(after(t, 'check[\\s-]?out|departure|departing'));
    if (!ci || !co) {  /* "5 Dec 2026 – 8 Dec 2026": the first two dates in the email */
      var all = [], re = /(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}(?:st|nd|rd|th)?\.?\s+[A-Za-z]{3,9}\.?,?\s+\d{4}|[A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})/g, m;
      while ((m = re.exec(t)) && all.length < 6) { var v = firstDate(m[1]); if (v) all.push(v); }
      if (!ci && !co && all.length >= 2) { ci = all[0]; co = all[1]; }
    }
    if (ci && co && co > ci) { out.check_in = ci; out.check_out = co; }

    var nm = /(?:guest name|guest's name|booker name|booked by|name of guest|primary guest|lead guest|guest)\s*[:\-–]\s*([^\n,|]{2,80})/i.exec(t);
    if (nm) {
      var name = nm[1].replace(/\s+/g, ' ').replace(/[<>{}]/g, '').trim();
      if (name && !/^\d/.test(name) && !/@/.test(name)) out.name = name.slice(0, 80);
    }
    var em = /([A-Za-z0-9._%+-]+@(?:guest\.booking\.com|[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+))/.exec(t);
    if (em && !/(no-?reply|booking\.com$|expedia\.com$|africawakawaka)/i.test(em[1])) out.email = em[1];

    var rm = null;
    /* the website's names, and the older ones a listing may still use (Deluxe Single Room, ... Balcony, Pool View) */
    if (/pool[\s-]*view|balcony/.test(low)) rm = 'balcony';
    else if (/deluxe|single room/.test(low)) rm = 'deluxe';
    else if (/executive|resort view|suite/.test(low)) rm = 'suite';
    if (rm && (!rooms || rooms.some(function (r) { return r.key === rm; }))) out.room = rm;

    var ad = /(\d)\s*adults?/i.exec(t), ch = /(\d)\s*(?:children|child|kids?)/i.exec(t);
    if (ad && +ad[1] >= 1 && +ad[1] <= 5) out.adults = +ad[1];
    if (ch && +ch[1] <= 4) out.children = +ch[1];

    var tot = /(?:total(?:\s+(?:price|amount|cost|charge|due))?|amount(?:\s+paid)?|price)\s*[:\-–]?\s*(?:US\$|USD|\$)\s?([\d,]+(?:\.\d{1,2})?)/i.exec(t) ||
      /(?:total(?:\s+(?:price|amount|cost|charge|due))?|amount(?:\s+paid)?|price)\s*[:\-–]?\s*([\d,]+(?:\.\d{1,2})?)\s?(?:USD|US\$|\$)/i.exec(t);
    if (tot) out.total_usd = tot[1].replace(/,/g, '');
    return out;
  }
  return { parse: parse, firstDate: firstDate };
})();
if (typeof module === 'object' && module.exports) module.exports = AWWPaste;
