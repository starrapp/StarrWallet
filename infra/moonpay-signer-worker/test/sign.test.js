import { test } from "node:test";
import assert from "node:assert/strict";
import { isBitcoinAddress, isSolanaAddress, readRequest, buildBuyUrl, signQuery, signedBuyUrl } from "../src/sign.js";
import worker from "../src/index.js";

const ADDRESS = "bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297";
const SOLANA_ADDRESS = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const CONFIG = {
  baseUrl: "https://buy.moonpay.com",
  publishableKey: "pk_test_123",
  theme: "dark",
  redirectUrl: "https://starr.app/",
};
const q = (s) => new URLSearchParams(s);

test("signature matches the vector in MoonPay's docs", async () => {
  const search = "?apiKey=pk_test_DocsVector00&currencyCode=eth&walletAddress=0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe";
  assert.equal(await signQuery(search, "sk_test_DocsVector00"), "oIJxSghyzll/BLhUFdQZhkxf7DAS8REFaWr/ibO+K8Q=");
});

test("only mainnet Bitcoin addresses are accepted", () => {
  assert.equal(isBitcoinAddress(ADDRESS), true);
  assert.equal(isBitcoinAddress("bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"), true);
  assert.equal(isBitcoinAddress("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"), true);
  assert.equal(isBitcoinAddress("tb1qst9rvjnhym6kwmdkwgfs4h5dtp7cau5346jp9x"), false);
  assert.equal(isBitcoinAddress("0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe"), false);
  assert.equal(isBitcoinAddress(`${ADDRESS}&apiKey=pk_live_other`), false);
  assert.equal(isBitcoinAddress(""), false);
});

test("request validation", () => {
  assert.deepEqual(readRequest(q(`walletAddress=${ADDRESS}`)), {
    asset: "btc", walletAddress: ADDRESS, fiatCurrency: undefined, fiatAmount: undefined, cryptoAmount: undefined,
  });
  assert.deepEqual(readRequest(q(`walletAddress=${ADDRESS}&fiatCurrency=usd&fiatAmount=50`)), {
    asset: "btc", walletAddress: ADDRESS, fiatCurrency: "usd", fiatAmount: "50", cryptoAmount: undefined,
  });
  assert.equal(readRequest(q(`walletAddress=${ADDRESS}&cryptoAmount=0.001`)).cryptoAmount, "0.001");
  assert.ok(readRequest(q(`walletAddress=${ADDRESS}&cryptoAmount=0`)).error);
  assert.ok(readRequest(q(`walletAddress=${ADDRESS}&cryptoAmount=1e3`)).error);
  assert.ok(readRequest(q(`walletAddress=${ADDRESS}&fiatCurrency=usd&fiatAmount=50&cryptoAmount=0.001`)).error);
  assert.ok(readRequest(q(`walletAddress=${ADDRESS}&asset=eth`)).error);
  assert.ok(readRequest(q(`walletAddress=${ADDRESS}&asset=constructor`)).error);
  assert.ok(readRequest(q("")).error);
  assert.ok(readRequest(q(`walletAddress=${ADDRESS}&fiatAmount=50`)).error);
  assert.ok(readRequest(q(`walletAddress=${ADDRESS}&fiatCurrency=usd&fiatAmount=1.5`)).error);
  assert.ok(readRequest(q(`walletAddress=${ADDRESS}&fiatCurrency=usd&fiatAmount=-1`)).error);
  assert.ok(readRequest(q(`walletAddress=${ADDRESS}&fiatCurrency=USD`)).error);
});

test("USDC on Solana purchases", async () => {
  assert.equal(isSolanaAddress(SOLANA_ADDRESS), true);
  assert.equal(isSolanaAddress(ADDRESS), false);
  assert.equal(isSolanaAddress("0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe"), false);

  const request = readRequest(q(`asset=usdc_sol&walletAddress=${SOLANA_ADDRESS}&cryptoAmount=50.25`));
  assert.equal(request.error, undefined);
  const url = buildBuyUrl(CONFIG, request);
  assert.equal(url.searchParams.get("currencyCode"), "usdc_sol");
  assert.equal(url.searchParams.get("walletAddress"), SOLANA_ADDRESS);
  assert.equal(url.searchParams.get("quoteCurrencyAmount"), "50.25");

  // A Bitcoin address, no amount, or fractions of a cent.
  assert.ok(readRequest(q(`asset=usdc_sol&walletAddress=${ADDRESS}&cryptoAmount=50`)).error);
  assert.ok(readRequest(q(`asset=usdc_sol&walletAddress=${SOLANA_ADDRESS}`)).error);
  assert.ok(readRequest(q(`asset=usdc_sol&walletAddress=${SOLANA_ADDRESS}&cryptoAmount=50.255`)).error);
  assert.ok(readRequest(q(`asset=btc&walletAddress=${SOLANA_ADDRESS}`)).error);
});

test("the link carries only our parameters, and the signature covers all of them", async () => {
  const request = readRequest(q(`walletAddress=${ADDRESS}&fiatCurrency=eur&fiatAmount=100&apiKey=pk_live_other&email=a@b.c`));
  const unsigned = buildBuyUrl(CONFIG, request);
  assert.deepEqual([...unsigned.searchParams.keys()], [
    "apiKey", "currencyCode", "walletAddress", "theme", "baseCurrencyCode", "baseCurrencyAmount", "redirectURL",
  ]);
  assert.equal(unsigned.searchParams.get("apiKey"), "pk_test_123");

  const signed = await signedBuyUrl(CONFIG, request, "sk_test_abc");
  const [before, signature] = signed.split("&signature=");
  assert.equal(before, unsigned.toString());
  assert.equal(decodeURIComponent(signature), await signQuery(unsigned.search, "sk_test_abc"));
});

test("worker responses", async () => {
  const env = {
    MOONPAY_BASE_URL: "https://buy.moonpay.com",
    MOONPAY_PUBLISHABLE_KEY: "pk_test_123",
    MOONPAY_SECRET_KEY: "sk_test_abc",
    MOONPAY_THEME: "dark",
    MOONPAY_REDIRECT_URL: "https://starr.app/",
  };
  const get = (path, e = env, init) => worker.fetch(new Request(`https://signer.example${path}`, init), e);

  const ok = await get(`/buy-url?walletAddress=${ADDRESS}`);
  assert.equal(ok.status, 200);
  const { url } = await ok.json();
  assert.ok(url.startsWith("https://buy.moonpay.com/?apiKey=pk_test_123&currencyCode=btc&walletAddress="));
  assert.ok(url.includes("&signature="));
  assert.ok(!url.includes("sk_test_abc"));

  assert.equal((await get("/buy-url?walletAddress=nope")).status, 400);
  assert.equal((await get("/other")).status, 404);
  assert.equal((await get(`/buy-url?walletAddress=${ADDRESS}`, env, { method: "POST" })).status, 405);
  assert.equal((await get(`/buy-url?walletAddress=${ADDRESS}`, { ...env, MOONPAY_SECRET_KEY: undefined })).status, 503);
  assert.equal((await get(`/buy-url?walletAddress=${ADDRESS}`, { ...env, MOONPAY_PUBLISHABLE_KEY: "" })).status, 503);
  assert.equal((await get(`/buy-url?walletAddress=${ADDRESS}`, { ...env, MOONPAY_SECRET_KEY: "sk_live_abc" })).status, 503);
});
