/**
 * Core wallet types for Starr
 */

// Balance information
export interface Balance {
  // Lightning balance in satoshis
  lightning: bigint;
  // TODO(starr): Spark getInfo() does not expose on-chain balance yet.
  // Keep for existing Balance UI; remove/hide On-chain section when UI is updated.
  onchain: bigint;
  // TODO(starr): remove after Pending balances UI is removed.
  // Spark SDK does not expose pending incoming/outgoing balances.
  pendingIncoming: bigint;
  pendingOutgoing: bigint;
  // Set when the latest sync failed, so the balance may be out of date.
  syncError?: 'network' | 'other';
  lastSyncedAt?: Date;
  // Last updated timestamp
  lastUpdated: Date;
}

// Transaction types
export type TransactionStatus = 'pending' | 'completed' | 'failed';

// Lightning payment
export interface LightningPayment {
  id: string;
  type: 'send' | 'receive';
  status: TransactionStatus;
  amountSats: bigint;
  feeSats?: bigint;
  description?: string;
  invoice?: string;
  paymentHash: string;
  preimage?: string;
  // LUD-12 comment of an LNURL-pay, sent or received
  comment?: string;
  // Lightning Address paid by an LNURL-pay send
  recipient?: string;
  // Address on another chain that a USDC or USDT send was delivered to
  stablecoinAddress?: string;
  successAction?: LnurlSuccessAction;
  timestamp: Date;
  completedAt?: Date;
}

// Invoice for receiving payments
export interface Invoice {
  bolt11: string;
  paymentHash: string;
  amountSats?: bigint;
  description?: string;
  expiresAt: Date;
  createdAt: Date;
}

// LUD-09 success action of an LNURL-pay, reduced to what the UI shows
export interface LnurlSuccessAction {
  text: string;
  url?: string;
}

// Lightning Address registered for this wallet
export interface LightningAddress {
  address: string;
  username: string;
  // bech32 LNURL of the address
  lnurl: string;
}

// Saved payment recipient (Breez SDK contacts, synced between this wallet's devices)
export interface Contact {
  id: string;
  name: string;
  /** A Lightning address (name@domain). */
  address: string;
  createdAt: Date;
}

// Quote for a MoonPay purchase delivered as USDC on Solana and converted to
// bitcoin on arrival (Breez SDK cross-chain receive).
export interface BuyUsdcQuote {
  /** Solana address MoonPay must deliver the USDC to. */
  depositAddress: string;
  /** USDC to buy, as a decimal with two places, e.g. "50.00". */
  usdcAmount: string;
  /** Estimate of what arrives in the wallet. It can move within the slippage tolerance. */
  expectedSats: bigint;
  /** Conversion fee as the provider reports it, e.g. "0.25 USDC". */
  conversionFee?: string;
  expiresAt: Date;
}

// Unclaimed on-chain deposit (from Breez listUnclaimedDeposits)
export interface UnclaimedDeposit {
  txid: string;
  vout: number;
  amountSats: bigint;
  claimError?: string;
  /** Fee required to claim, populated when auto-claim failed due to fee exceeding max. */
  requiredFeeSats?: bigint;
}


// --- Parsed input (Breez SDK parse)
export interface ParsedBolt11 {
  type: 'bolt11_invoice';
  bolt11: string;
  paymentHash: string;
  amountMsat?: bigint;
  amountSats?: bigint;
  description?: string;
  payee?: string;
  expiry?: number; // seconds from creation
}

export interface ParsedBitcoinAddress {
  type: 'bitcoin_address';
  address: string;
  amountSats?: bigint;
}

export interface ParsedSparkAddress {
  type: 'spark_address';
  address: string;
  amountSats?: bigint;
}

export interface ParsedSparkInvoice {
  type: 'spark_invoice';
  invoice: string;
  amount?: bigint;
  amountSats?: bigint;
  tokenIdentifier?: string;
  description?: string;
  expiryTime?: bigint;
  senderPublicKey?: string;
}

export interface ParsedLnurlPay {
  type: 'lnurl_pay';
  domain: string;
  address?: string; // Lightning address if resolved via LN address
  description?: string; // text/plain entry of the LUD-06 metadata
  commentAllowed: number;
  minSendable: bigint; // millisats
  maxSendable: bigint; // millisats
}

// LNURL-withdraw: a service offers funds for the wallet to pull.
export interface ParsedLnurlWithdraw {
  type: 'lnurl_withdraw';
  domain: string;
  description: string;
  minSats: bigint;
  maxSats: bigint;
}

// An address on another chain (Ethereum family, Solana, Tron) that can be paid in USDC or USDT.
export interface ParsedStablecoinAddress {
  type: 'stablecoin_address';
  address: string;
}

// One way to pay a stablecoin address: which coin, on which chain.
export interface StablecoinRoute {
  id: string;
  chain: string;
  asset: string;
  // Limits on the sats spent, when the provider publishes them.
  minSats?: bigint;
  maxSats?: bigint;
}

export interface StablecoinQuote extends PrepareSendResult {
  chain: string;
  asset: string;
  /** What the recipient gets, as a decimal, e.g. "24.87". An estimate. */
  estimatedOut: string;
  expiresAt: Date;
}

// LNURL-auth: a service asks the wallet to log in.
export interface ParsedLnurlAuth {
  type: 'lnurl_auth';
  domain: string;
  action?: string; // register, login, link or auth
}

export type ParsedInput =
  | ParsedBolt11
  | ParsedBitcoinAddress
  | ParsedSparkAddress
  | ParsedSparkInvoice
  | ParsedLnurlPay
  | ParsedLnurlWithdraw
  | ParsedLnurlAuth
  | ParsedStablecoinAddress
  | { type: 'unknown'; raw: string };

export interface SendRequest {
  invoice: string;
  returnUrl?: string;
}

// --- Prepare send payment (Breez SDK prepareSendPayment / prepareLnurlPay)
export interface PrepareSendResult {
  // Identifies the prepared payment that sendPreparedPayment pays
  id: string;
  paymentMethod: 'lightning' | 'spark_transfer' | 'onchain' | 'lnurl_pay' | 'stablecoin';
  amountSats: bigint;
  feeSats: bigint;
  description?: string;
}

// --- List payments request (filters + pagination)
export interface ListPaymentsFilter {
  typeFilter?: ('send' | 'receive')[];
  statusFilter?: ('pending' | 'completed' | 'failed')[];
  fromTimestamp?: number;
  toTimestamp?: number;
  offset?: number;
  limit?: number;
  sortAscending?: boolean;
}

// Currency types
export type BitcoinUnit = 'BTC' | 'SATS';

export type FiatCurrency =
  | 'USD'
  | 'EUR'
  | 'GBP'
  | 'JPY'
  | 'CAD'
  | 'AUD'
  | 'CHF'
  | 'CNY'
  | 'INR'
  | 'MXN'
  | 'BRL'
  | 'KRW';

// Max deposit claim fee for automatic on-chain claim (Breez SDK config.maxDepositClaimFee)
// See: https://sdk-doc-spark.breez.technology/guide/onchain_claims.html#setting-a-max-fee-for-automatic-claims
export type MaxDepositClaimFeeType =
  | 'conservative'       // 1 sats/vbyte (SDK default)
  | 'network_recommended' // fastest fee + leeway
  | 'rate'               // custom sats/vbyte
  | 'fixed'              // custom max sats
  | 'disabled';          // no automatic claiming

export interface MaxDepositClaimFeeSetting {
  type: MaxDepositClaimFeeType;
  /** For network_recommended: leeway in sats/vbyte (default 1). */
  leewaySatPerVbyte?: number;
  /** For rate: max fee rate in sats/vbyte. */
  satPerVbyte?: number;
  /** For fixed: max fee in sats. */
  amountSats?: number;
}

// Settings
export interface WalletSettings {
  // Display
  bitcoinUnit: BitcoinUnit;
  fiatCurrency: FiatCurrency;

  // On-chain: max fee for automatic deposit claiming
  maxDepositClaimFee: MaxDepositClaimFeeSetting;
}
