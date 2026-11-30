# Brio Bitcoin Wallet

Brio is a Telegram Mini App for managing Bitcoin and Lightning payments with the Breez SDK Spark (`@breeztech/breez-sdk-spark` 0.28). It is a single-purpose wallet: lightning, self-custodial, with phone number/username search.

Nostr is not a feature layer here — it is only infrastructure. The wallet keeps its keys and funds locally; Nostr relays simply store and serve the wallet metadata (kind `0` profiles) and payment records, which removes the need for a hosted backend directory and makes the lookup decentralized.

## Wallet security

Wallet onboarding creates a Breez-compatible recovery seed locally. A WebAuthn passkey with the PRF extension derives an encryption key for that seed; only the encrypted vault is saved in browser storage. Brio does not use Telegram Cloud Storage for any wallet material. The passkey assertion is required to unlock the wallet. The recovery phrase can be exported from wallet settings and remains the recovery path if the passkey is unavailable. The app records whether a secure export has been completed and keeps a reminder on the wallet home screen until it is.

Passkey PRF requires a secure origin and an authenticator/browser that supports WebAuthn PRF. Brio does not send wallet seed material or passkey credentials to the backend. The Breez SDK still receives the decrypted recovery seed locally when it is initialized.

## Nostr: storage and search only

The wallet derives a Nostr identity from the wallet mnemonic using NIP-06 (`m/44'/1237'/0'/0/0`) and the client signs and publishes everything itself:

- **Profile** — standard Nostr kind `0`. The content carries the Lightning address, LNURL, and Bitcoin address; `contact` tags carry the SHA-256 digest of the Telegram username. This is the whole search index: to find a recipient by handle or phone number, the client hashes the normalized contact and queries the relays for kind `0` profiles tagged with that digest. No backend involvement.
- **Payment record** — addressable kind `30078` with `d=brio:payment:<paymentId>`, `t=brio-payment`, a `p` recipient pubkey when known, and a `payment_hash` tag for Lightning payments. The content is NIP-44 encrypted (to the recipient's key when known, otherwise to the sender's own key), so relays never see payment details. The record is what the Telegram notification opens.

There are no verification attestations, NIP-58 badges, NIP-05 directory, npubcash/Cashu rail, or Nostr-based wallet recovery in this build.

## Backend

The backend is a stateless Cloudflare Worker. It verifies Telegram Mini App init data, sends Telegram payment notifications, and answers relay configuration lookups. It has no database and no Nostr keys — relays store and serve all wallet metadata and payment events.

### Endpoints

- `GET /` — health check.
- `GET /config` — returns `{ relays }` for clients that are not built with `VITE_NOSTR_RELAYS`.
- `POST /rpc` — JSON RPC for `bot-info`, `notify-payment`, and `register-payment-webhook`.
- `POST /telegram/webhook` — Telegram bot webhook.
- `POST /spark/webhook` — Breez Spark offline-payment webhook. Notifies the registered chat when a Lightning receive or on-chain deposit settles while the app is closed.

### Required backend environment

Set secrets and variables with Wrangler (`wrangler secret put ...` for secrets):

- `BOT_TOKEN` — Telegram bot token.
- `NOSTR_RELAYS` — comma-separated Nostr relay WebSocket URLs used for event publication and lookup.
- `BOT_USERNAME` — optional bot username, avoids a `getMe` call.
- `TELEGRAM_WEBHOOK_SECRET` — optional secret checked against `X-Telegram-Bot-Api-Secret-Token`.
- `WEBHOOK_HMAC_SECRET` — optional secret used to derive the per-wallet Spark webhook token. Falls back to `BOT_TOKEN`.
- `ENVIRONMENT` — set to `development` only for local development.
- `ALLOW_UNVERIFIED_TELEGRAM_DEV=true` — optional development-only bypass. Requires `ENVIRONMENT=development`.
- `BRIO_KV` — optional KV namespace. Stores the wallet registry (chat id + per-wallet webhook secret) that the Spark webhook and payment notifications rely on.

`backend/wrangler.toml` contains non-secret defaults for `NOSTR_RELAYS` and `ENVIRONMENT`. Use `backend/.dev.vars` for local secrets; `.dev.vars.example` is a template.

### Build and deploy

```sh
cd backend
npm install
npm run typecheck
npm run dev      # local Worker on http://localhost:3000
npm run deploy   # deploy to Cloudflare Workers
```

After deploying, register the Telegram webhook:

```sh
curl "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://<worker-host>/telegram/webhook","secret_token":"<TELEGRAM_WEBHOOK_SECRET>"}'
```

The backend does not independently verify on-chain or Breez settlement. Payment records are client reports published after SDK completion.

## Mini app

Set these build-time variables (for example in `mini-app/.env`):

- `VITE_BACKEND_ENDPOINT` — deployed Worker URL.
- `VITE_BREEZ_API_KEY` — Breez SDK API key.
- `VITE_NOSTR_RELAYS` — optional comma-separated relay URLs. Falls back to `GET /config`, then public defaults.
- `VITE_WEBAUTHN_RP_ID` — optional WebAuthn relying party ID. Defaults to the current hostname.
- `VITE_WEBAUTHN_RP_NAME` — optional WebAuthn relying party name. Defaults to `Brio Wallet`.
- `VITE_WEBAUTHN_PRF_SALT` — optional PRF salt. Defaults to a Brio-specific value.
- `VITE_TELEGRAM_BOT_USERNAME` — optional bot username, avoids the `bot-info` RPC.

Bitcoin prices come from the PriceStr Nostr relay (`wss://relay.pricestr.xyz`), so no price API key or backend call is needed.

Build and run from HTTPS so WebAuthn is available:

```sh
cd mini-app
npm install
npm run dev:https
npm run build
```

### GitHub Pages deployment

`.github/workflows/deploy-ui.yml` builds the mini app and deploys it with the official GitHub Pages actions. Before the first run:

1. Set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**.
2. Add the repository secrets `VITE_BREEZ_API_KEY`, `VITE_BACKEND_ENDPOINT`, and `VITE_TELEGRAM_BOT_USERNAME`.

The workflow runs on pushes to `master` and `refactor/nostr`, plus manual runs from the Actions tab. It derives the Vite base path from the repository name, so the app is served correctly at `https://<owner>.github.io/<repo>/` (or at the root for a `<owner>.github.io` repository).

Telegram's WebView cannot show a passkey prompt, so wallets created inside Telegram never use WebAuthn. On Telegram mobile (iOS/Android), Brio uses the native `Telegram.WebApp.SecureStorage` API (Bot API 9.0+, backed by the client's secure device store): a random AES-GCM key and the encrypted vault are both kept there, and no wallet data is written to browser storage.

Telegram Desktop does not implement SecureStorage. There Brio asks you to choose a wallet password and stores only an encrypted vault in Telegram `DeviceStorage`. The AES-GCM key is derived from the password with PBKDF2-SHA256 (600,000 iterations); no encryption key is stored on the device. You need the same password to unlock the wallet or recover it after a reset, so keep it safe along with your recovery phrase.

Wallets created in Safari or Chrome are separate: restore them in Telegram with the recovery phrase. Telegram clients that expose neither SecureStorage nor DeviceStorage are told to update Telegram or use a regular browser.

If wallet creation fails with "The operation either timed out or was not allowed" outside Telegram, the browser rejected the WebAuthn request. Use HTTPS (`npm run dev:https`), open the app in Safari or Chrome rather than an embedded preview/webview, keep the window focused, and make sure the device has a platform authenticator (Touch ID, Windows Hello, or a security key). Passkeys also do not work on IP-address origins such as `http://127.0.0.1`; use `http://localhost`.

Resetting a wallet keeps an encrypted copy of the vault on the device. After a reset, **Recover with passkey** in a browser, **Recover this wallet** in Telegram mobile, or **Recover with password** in Telegram Desktop unlocks that copy, so the recovery phrase is not needed. **Delete wallet permanently** in Settings removes the encrypted backup as well. If the encrypted vault has already been deleted, the passkey, device storage, or wallet password alone cannot recreate the wallet; use the recovery phrase instead.

Contacts and the display currency are kept in session storage only. They are never uploaded to Telegram or the backend.

If onboarding fails with "No Nostr relay accepted the event", the relays are unreachable or rejected the write from your network. The error lists each relay's result. Set `VITE_NOSTR_RELAYS` and the backend `NOSTR_RELAYS` to relays reachable from your network; keep both lists aligned so profiles and payment records are published and queried on the same relays. The defaults are `relay.primal.net`, `relay.snort.social`, `relay.nostr.net`, `nostr.bitcoiner.social`, and `relay.nostrcheck.me`.

The client publishes profiles and payment records directly to Nostr relays; the backend is only involved in Telegram notifications and webhook registration.
