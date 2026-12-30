/**
 * MoonPay buy links, signed by Starr's signer (infra/moonpay-signer-worker)
 * so purchases go through Starr's own MoonPay account.
 */

import { MOONPAY_SIGNER_URL } from '@/config/breez';

export type MoonpayPurchase =
  /** Bitcoin delivered on-chain to the wallet's deposit address. */
  | { asset: 'btc'; walletAddress: string; usdAmount: number }
  /** USDC on Solana delivered to a quote's deposit address, converted to bitcoin on arrival. */
  | { asset: 'usdc_sol'; walletAddress: string; usdcAmount: string };

export async function getMoonpayBuyUrl(purchase: MoonpayPurchase): Promise<string> {
  const query = new URLSearchParams({ asset: purchase.asset, walletAddress: purchase.walletAddress });
  if (purchase.asset === 'btc') {
    query.set('fiatCurrency', 'usd');
    query.set('fiatAmount', String(purchase.usdAmount));
  } else {
    query.set('cryptoAmount', purchase.usdcAmount);
  }

  let response: Response;
  try {
    response = await fetch(`${MOONPAY_SIGNER_URL}/buy-url?${query.toString()}`);
  } catch {
    throw new Error('Could not reach the purchase service. Check your connection and try again.');
  }
  const body = (await response.json().catch(() => null)) as { url?: string; error?: string } | null;
  if (!response.ok || !body?.url) {
    if (response.status === 503) throw new Error('Buying is not available yet.');
    throw new Error(body?.error ?? 'Could not start the purchase. Try again.');
  }
  return body.url;
}
