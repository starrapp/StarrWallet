# MoonPay link signer

The Starr app sells bitcoin through Starr's own MoonPay account. A MoonPay buy link that carries a wallet address must be signed with the account's secret key, and that key cannot ship inside the app. This Worker holds the key and signs the link.

Deployed at `https://starr-moonpay-signer.duckr.workers.dev`.

## What it does

`GET /buy-url?walletAddress=<address>&...`

| Parameter | Required | Rule |
|---|---|---|
| `asset` | no | `btc` (default) or `usdc_sol` |
| `walletAddress` | yes | A mainnet Bitcoin address for `btc`, a Solana address for `usdc_sol` |
| `fiatCurrency` | no | Three lowercase letters, such as `usd` |
| `fiatAmount` | no | A whole number; needs `fiatCurrency` |
| `cryptoAmount` | for `usdc_sol` | The amount of the asset to buy. USDC takes whole cents. Not together with `fiatAmount` |

**Bitcoin** is delivered on-chain to the wallet's deposit address.

**USDC on Solana** is the faster route, and it works the way the Breez SDK's own MoonPay flow does. The app asks the SDK for a cross-chain receive quote (USDC on Solana in, bitcoin out). The quote gives a Solana deposit address and the USDC amount to send. The app passes both here as `walletAddress` and `cryptoAmount`. The SDK's provider converts the USDC to bitcoin when it arrives. This needs cross-chain receives enabled in the app's SDK config, and USDC on Solana enabled on the MoonPay account.

It answers `{ "url": "<signed MoonPay link>" }`. The app opens that link in the browser.

The Worker builds the link itself from those three values and the settings in `wrangler.jsonc`. It never signs parameters a caller sends, so it cannot be used to sign other MoonPay requests. Until both keys are set it answers 503.

## Set the keys

1. Put the publishable key (`pk_live_...`) in `MOONPAY_PUBLISHABLE_KEY` in `wrangler.jsonc`, then run `npx wrangler deploy`.
2. Set the secret key. It is never written to a file or pasted into a chat:
   - In the Cloudflare dashboard: **Workers & Pages → starr-moonpay-signer → Settings → Variables and Secrets → Add**, type **Secret**, name `MOONPAY_SECRET_KEY`.
   - Or from a terminal: `npx wrangler secret put MOONPAY_SECRET_KEY`.

Both keys must be from the same MoonPay environment. To try the sandbox, use the `pk_test_`/`sk_test_` pair and set `MOONPAY_BASE_URL` to `https://buy-sandbox.moonpay.com`.

## Check before going live

- MoonPay's docs say an `allowedIpAddress` parameter is required to go live. This Worker does not send it. Ask MoonPay whether your account needs it.
- Confirm with MoonPay that it pays out to taproot (`bc1p`) addresses, which is what the wallet's deposit address is.

## Files

- `src/index.js`: the request handler
- `src/sign.js`: validation, link building and the signature
- `test/sign.test.js`: `npm test`, including the signature example from MoonPay's docs
