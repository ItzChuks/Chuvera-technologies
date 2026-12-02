# pb_hooks

Server-side JavaScript that runs inside PocketBase.

- `main.pb.js` — accounts, QR login, device alerts, career chat.
- `finance.pb.js` — general ledger + school fees routes (`/api/custom/gl/*`, `/api/custom/fees/*`).
- `lib/ledger.js` — shared posting/validation helpers, loaded with `require()` inside each finance route.
  It does not end in `.pb.js`, so PocketBase doesn't auto-run it.
