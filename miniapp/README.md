# STRATUM Telegram Mini App

Telegram Mini App for clients of the 3D printing shop: **My Orders** with a tracking timeline and **My Wallet** (link a wallet with Sign-In with Ethereum). Orders themselves are placed in the bot dialogue; the app talks to the backend in `../server` over HTTPS only.

Stack: Vite · React 19 · TypeScript · wagmi 3 + viem · TanStack Query · official `telegram-web-app.js`.

## How authentication works

1. Telegram opens the app and passes signed `initData`.
2. The app sends it to `POST /api/v1/telegram/auth/verify`. The backend checks the HMAC signature with the bot token and the age of the data, then returns a short-lived session token. The token lives only in memory.
3. Wallet linking: `POST /web3/auth/nonce` → the app builds an EIP-4361 message → the wallet signs it (`personal_sign`, no transaction, no gas) → `POST /web3/auth/verify`.

The bot token never reaches the browser. The app never asks for seed phrases or private keys and never sends transactions.

Wallets: **WalletConnect** (mobile wallets, needs a project ID), **Base Account** (Coinbase/Base smart wallet), and **browser/injected** wallets (extensions, in-wallet browsers). Inside Telegram, wallet deep links are opened through `Telegram.WebApp.openLink`.

## Setup

```bash
cd miniapp
npm ci
cp .env.example .env.local   # fill in VITE_API_URL, VITE_WALLETCONNECT_PROJECT_ID
npm run dev                  # http://localhost:5174
npm run build                # type-check + production build into dist/
```

| Variable | Required | Description |
|---|---|---|
| `VITE_API_URL` | yes | Backend URL, e.g. `https://api.example.com` |
| `VITE_WALLETCONNECT_PROJECT_ID` | recommended | Project ID from [cloud.reown.com](https://cloud.reown.com). Add the Mini App domain to the project's allowed domains. Without it, the WalletConnect option is hidden. |
| `VITE_DEV_INIT_DATA` | dev only | Signed `initData` for opening the app in a normal browser during `npm run dev`. Ignored in production builds. |

Outside Telegram the app shows "Open this app from the Telegram bot". To work locally in a browser, copy `Telegram.WebApp.initData` from a real session (it expires after `TELEGRAM_INIT_DATA_MAX_AGE_SECONDS`) into `VITE_DEV_INIT_DATA`.

## Deploy (Vercel)

1. Create a Vercel project with **Root Directory** set to `miniapp`. `vercel.json` already sets the build and security headers.
2. Set the environment variables `VITE_API_URL` and `VITE_WALLETCONNECT_PROJECT_ID`.
3. Deploy, then set `MINIAPP_URL=https://<your-miniapp-domain>` on the backend. That enables CORS and SIWE domain checks, and makes the bot show the app buttons.
4. In @BotFather: **Bot Settings → Configure Mini App → Enable Mini App** with the same URL. You can also set the **Menu Button** to that URL.

The SIWE domain is the host of `MINIAPP_URL`. If the app is served from a different domain, wallet linking fails with "Domain mismatch". Use one canonical domain.

## Routes

- `#/orders` — my orders (default)
- `#/orders/1025` — order details and timeline (the bot's "Open in app" button)
- `#/wallet` — connect, change or disconnect a wallet (the bot's "Connect Wallet" button)

## Known notes

- `npm audit` reports a `zod@3` advisory deep inside WalletConnect's `@reown/appkit`. It is a memory-exhaustion issue on oversized input in client-side code, with no zod 3 patch. Upgrade `@walletconnect/ethereum-provider` when Reown ships a fix. `npm audit fix --force` would downgrade WalletConnect, so don't use it.
- The initial bundle is ~125 KB gzip. The wallet SDKs (several hundred KB, including a WASM module) load only when the user picks a connector.
