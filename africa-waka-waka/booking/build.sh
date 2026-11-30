#!/usr/bin/env sh
# Makes booking/google/Code.gs, the script pasted into the hotel's Google Sheet, from the booking rules the website runs
# (js/booking-rules.js) and the sheet's own code (booking/google/server.js). Run it after changing either file.
set -e
cd "$(dirname "$0")/.."
{
  echo "/* Africa Waka Waka: the website's booking requests, kept in this Google Sheet."
  echo "   Paste this whole file into Extensions > Apps Script, replacing what is there, then follow README.md (booking/google/)."
  echo "   Made by booking/build.sh from js/booking-rules.js (the booking rules, the same code the website runs) and booking/google/server.js. */"
  echo
  cat js/booking-rules.js
  echo
  cat booking/google/server.js
} > booking/google/Code.gs
echo "built booking/google/Code.gs ($(wc -c < booking/google/Code.gs) bytes)"
