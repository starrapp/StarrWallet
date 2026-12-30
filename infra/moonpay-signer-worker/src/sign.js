// Builds and signs MoonPay buy links. No Cloudflare APIs here, so `npm test` runs it in Node.

// Mainnet only: bech32 and bech32m (bc1...), or base58 (1..., 3...).
const BECH32 = /^bc1[02-9ac-hj-np-z]{11,87}$/;
const BASE58 = /^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/;

export function isBitcoinAddress(address) {
  return BECH32.test(address) || BASE58.test(address);
}

// A Solana address: the base58 form of a 32-byte key.
const SOLANA = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isSolanaAddress(address) {
  return SOLANA.test(address);
}

// What MoonPay delivers. `usdc_sol` is USDC on Solana: the wallet's SDK gives a
// deposit address for it and converts the USDC to bitcoin on arrival, which is
// faster than an on-chain bitcoin delivery. The Breez SDK's own MoonPay flow
// does the same.
const ASSETS = {
  btc: { isAddress: isBitcoinAddress, addressError: "walletAddress must be a mainnet Bitcoin address", amount: /^(0|[1-9][0-9]{0,2})(\.[0-9]{1,8})?$/ },
  // MoonPay buys USDC in whole cents.
  usdc_sol: { isAddress: isSolanaAddress, addressError: "walletAddress must be a Solana address", amount: /^(0|[1-9][0-9]{0,6})(\.[0-9]{1,2})?$/ },
};

/**
 * Reads the request's query. The Worker signs only links it builds itself from
 * these few values, so it cannot be used to sign arbitrary MoonPay parameters.
 * Returns { asset, walletAddress, fiatCurrency?, fiatAmount?, cryptoAmount? } or { error }.
 */
export function readRequest(searchParams) {
  const asset = searchParams.get("asset") ?? "btc";
  const rules = Object.hasOwn(ASSETS, asset) ? ASSETS[asset] : undefined;
  if (!rules) return { error: "asset must be btc or usdc_sol" };

  const walletAddress = searchParams.get("walletAddress") ?? "";
  if (!rules.isAddress(walletAddress)) return { error: rules.addressError };

  const fiatCurrency = searchParams.get("fiatCurrency");
  const fiatAmount = searchParams.get("fiatAmount");
  const cryptoAmount = searchParams.get("cryptoAmount");
  if (fiatCurrency != null && !/^[a-z]{3}$/.test(fiatCurrency)) {
    return { error: "fiatCurrency must be a three-letter lowercase code" };
  }
  if (fiatAmount != null) {
    // MoonPay takes a positive whole number.
    if (!/^[1-9][0-9]{0,6}$/.test(fiatAmount)) return { error: "fiatAmount must be a whole number" };
    if (fiatCurrency == null) return { error: "fiatAmount needs fiatCurrency" };
    if (cryptoAmount != null) return { error: "Send fiatAmount or cryptoAmount, not both" };
  }
  if (cryptoAmount != null && (!rules.amount.test(cryptoAmount) || Number(cryptoAmount) <= 0)) {
    return { error: "cryptoAmount is not a valid amount of the asset" };
  }
  // The deposit address of a USDC purchase belongs to a quote for one amount.
  if (asset === "usdc_sol" && cryptoAmount == null) return { error: "usdc_sol needs cryptoAmount" };

  return {
    asset,
    walletAddress,
    fiatCurrency: fiatCurrency ?? undefined,
    fiatAmount: fiatAmount ?? undefined,
    cryptoAmount: cryptoAmount ?? undefined,
  };
}

/** The unsigned link. URLSearchParams encodes every value, which MoonPay needs before signing. */
export function buildBuyUrl(config, request) {
  const url = new URL(config.baseUrl);
  const params = url.searchParams;
  params.set("apiKey", config.publishableKey);
  params.set("currencyCode", request.asset);
  params.set("walletAddress", request.walletAddress);
  if (config.theme) params.set("theme", config.theme);
  if (request.fiatCurrency) params.set("baseCurrencyCode", request.fiatCurrency);
  if (request.fiatAmount) params.set("baseCurrencyAmount", request.fiatAmount);
  if (request.cryptoAmount) params.set("quoteCurrencyAmount", request.cryptoAmount);
  if (config.redirectUrl) params.set("redirectURL", config.redirectUrl);
  return url;
}

/** MoonPay's signature: base64 HMAC-SHA256 of the query string, "?" included, with the secret key. */
export async function signQuery(search, secretKey) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secretKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, encoder.encode(search));
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

/** The link to open: the unsigned link with `signature` appended last. */
export async function signedBuyUrl(config, request, secretKey) {
  const url = buildBuyUrl(config, request);
  const signature = await signQuery(url.search, secretKey);
  return `${url.toString()}&signature=${encodeURIComponent(signature)}`;
}
