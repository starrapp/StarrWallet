// MoonPay link signer for the Starr app.
//
// GET /buy-url?walletAddress=<bitcoin address>[&fiatCurrency=usd&fiatAmount=50]
// GET /buy-url?asset=usdc_sol&walletAddress=<solana deposit address>&cryptoAmount=50.25
//   -> 200 { "url": "<signed MoonPay buy link>" }
//
// MoonPay links that carry a wallet address must be signed with the account's
// secret key. That key cannot ship inside the app, so it lives here as a
// Worker secret (MOONPAY_SECRET_KEY).

import { readRequest, signedBuyUrl } from "./sign.js";

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/buy-url") return json({ error: "Not found" }, 404);
    if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);

    if (!env.MOONPAY_PUBLISHABLE_KEY || !env.MOONPAY_SECRET_KEY) {
      return json({ error: "Buying is not set up yet" }, 503);
    }
    // A test key with the live widget, or the reverse, fails inside MoonPay with no clear reason.
    const live = env.MOONPAY_PUBLISHABLE_KEY.startsWith("pk_live_");
    if (live !== env.MOONPAY_SECRET_KEY.startsWith("sk_live_")) {
      console.log("misconfigured: publishable and secret keys are from different environments");
      return json({ error: "Buying is not set up yet" }, 503);
    }

    const parsed = readRequest(url.searchParams);
    if (parsed.error) return json({ error: parsed.error }, 400);

    const config = {
      baseUrl: env.MOONPAY_BASE_URL,
      publishableKey: env.MOONPAY_PUBLISHABLE_KEY,
      theme: env.MOONPAY_THEME,
      redirectUrl: env.MOONPAY_REDIRECT_URL,
    };
    return json({ url: await signedBuyUrl(config, parsed, env.MOONPAY_SECRET_KEY) });
  },
};
