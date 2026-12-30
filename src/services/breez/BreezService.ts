import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system';

import { captureException } from '@/services/logging';
import type {
  Balance,
  BuyUsdcQuote,
  StablecoinQuote,
  StablecoinRoute,
  Contact,
  LightningPayment,
  Invoice,
  LightningAddress,
  LnurlSuccessAction,
  TransactionStatus,
  ParsedInput,
  PrepareSendResult,
  ListPaymentsFilter,
  MaxDepositClaimFeeSetting,
  UnclaimedDeposit,
} from '@/types/wallet';

// Unsupported SDK input types (parsed but not actionable):
// - LnurlWithdraw: not needed for this wallet
// - LnurlAuth: no authentication use-case
// - Bolt12Offer / Bolt12Invoice / Bolt12InvoiceRequest: BOLT12 not yet supported
// - SilentPaymentAddress: not yet supported
// - Url: generic URL, not a payment type
import {
  AesSuccessActionDataResult_Tags,
  Bolt11InvoiceDescription,
  connect,
  ConversionChain_Tags,
  ConversionInfo_Tags,
  CrossChainFeeMode,
  CrossChainRouteFilter,
  defaultConfig,
  DepositClaimError_Tags,
  initLogging,
  InputType_Tags,
  ListPaymentsRequest as SdkListPaymentsRequest,
  LnurlPayRequest,
  MaxFee,
  MaxOnchainFee,
  Network,
  OnchainConfirmationSpeed,
  PaymentDetails_Tags,
  PaymentRequest,
  PaymentStatus,
  LnurlCallbackStatus_Tags,
  SyncError_Tags,
  PaymentType,
  PrepareLnurlPayRequest,
  ReceivePaymentMethod,
  SdkError,
  SdkError_Tags,
  Seed,
  SendPaymentMethod_Tags,
  SendPaymentOptions,
  SparkAsset,
  SparkAsset_Tags,
  type CrossChainRoutePair,
  SdkEvent_Tags,
  SuccessActionProcessed_Tags,
  type BreezSdkInterface,
  type Contact as SdkContact,
  type DepositClaimError,
  type InputType,
  type LightningAddressInfo,
  type ListPaymentsRequest,
  type LnurlPayRequestDetails,
  type MaxFee as MaxFeeType,
  type Payment,
  type PrepareLnurlPayResponse,
  type PrepareSendPaymentResponse,
  type LogEntry,
  type SdkEvent,
  type SuccessActionProcessed,
} from '@breeztech/breez-sdk-spark-react-native';

// Spark returns these errors only as text, so match the message.
function formatKnownSparkError(message: string): string | undefined {
  // Spark sends this when a payment for the same payment hash already exists.
  if (message.includes('preimage request already exists')) {
    return 'This invoice is already paid, or its payment is in progress.';
  }
  // Spark sends this when the deposit amount minus the claim fee is too small.
  if (message.includes('Credit amount after fees is below dust limit')) {
    return 'This deposit is too small to claim: after the network fee, the amount left is below the minimum. Try again when fees are lower.';
  }
  return undefined;
}

/** Extract a readable message from Breez SDK errors (SdkError / UniffiError). */
export function formatSdkError(err: unknown): string {
  if (err == null || !SdkError.instanceOf(err)) {
    return err instanceof Error ? err.message : String(err);
  }
  switch (err.tag) {
    case SdkError_Tags.SparkError: {
      const [message] = err.inner;
      // The gRPC details and metadata are raw bytes and headers.
      return formatKnownSparkError(message) ?? `Spark error: ${message.split(', details: ')[0]}`;
    }
    case SdkError_Tags.InvalidInput:
      return `Invalid input: ${err.inner[0]}`;
    case SdkError_Tags.NetworkError:
      return `Network error: ${err.inner[0]}`;
    case SdkError_Tags.StorageError:
      return `Storage error: ${err.inner[0]}`;
    case SdkError_Tags.ChainServiceError:
      return `Blockchain service error: ${err.inner[0]}`;
    case SdkError_Tags.LnurlError:
      return `LNURL error: ${err.inner[0]}`;
    case SdkError_Tags.Signer:
      return `Signing error: ${err.inner[0]}`;
    case SdkError_Tags.InvalidUuid:
      return `Invalid ID: ${err.inner[0]}`;
    case SdkError_Tags.Generic:
      return err.inner[0];
    case SdkError_Tags.InsufficientFunds:
      return 'Insufficient funds';
    case SdkError_Tags.MaxDepositClaimFeeExceeded:
      return `Fee too high (${err.inner.requiredFeeSats} sats required)`;
    case SdkError_Tags.MissingUtxo:
      return 'UTXO not found';
    case SdkError_Tags.DepositClaimInProgress:
      return 'Deposit claim already in progress';
    case SdkError_Tags.RefundReplacementFeeTooLow:
      return `A refund is already pending at ${err.inner.pendingFeeSats} sats: a replacement must pay at least ${err.inner.requiredFeeSats} sats`;
    case SdkError_Tags.InsufficientCpfpFunds:
      return `Insufficient CPFP funding: need at least ${err.inner.requiredSats} sats`;
    case SdkError_Tags.DepositTooSmall:
      return 'This deposit is too small to claim: after the network fee, the amount left is below the minimum. Try again when fees are lower.';
    case SdkError_Tags.ConversionAmountOutOfRange:
      return `Amount out of range: ${err.inner.reason}`;
    case SdkError_Tags.CrossChainDisabled:
      return 'Cross-chain payments are not enabled';
    case SdkError_Tags.TokenAllowance:
      return 'Token allowance error';
    case SdkError_Tags.CrossChainAmountOutOfRange:
      return `Amount out of range: ${err.inner.reason}`;
    case SdkError_Tags.CrossChainRouteUnavailable:
      return err.inner.temporary
        ? `Route temporarily unavailable: ${err.inner.reason}`
        : `Route not supported: ${err.inner.reason}`;
    case SdkError_Tags.OptimizationAlreadyRunning:
      return 'Optimization is already in progress';
    case SdkError_Tags.OptimizationCancelled:
      return 'Optimization was cancelled';
  }
}

function formatServiceFee(amount: bigint, asset?: string, decimals?: number): string | undefined {
  if (amount <= 0n) return undefined;
  if (!decimals) return `${amount} ${asset ?? 'sats'}`;
  const unit = 10n ** BigInt(decimals);
  const fraction = (amount % unit).toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${amount / unit}${fraction ? `.${fraction}` : ''} ${asset ?? ''}`.trim();
}

/** Base units as a decimal, cut (not rounded up) to `places`, so it never overstates. */
function formatUnits(amount: bigint, decimals: number, places: number): string {
  const unit = 10n ** BigInt(decimals);
  const fraction = (amount % unit).toString().padStart(decimals, '0').slice(0, places).padEnd(places, '0');
  return places > 0 ? `${amount / unit}.${fraction}` : `${amount / unit}`;
}

function hostOf(url: string): string {
  const match = /^[a-z][a-z0-9+.-]*:\/\/([^/?#:]+)/i.exec(url);
  return match ? match[1].toLowerCase() : url;
}

function mapContact(contact: SdkContact): Contact {
  return {
    id: contact.id,
    name: contact.name,
    address: contact.paymentIdentifier,
    createdAt: new Date(Number(contact.createdAt) * 1000),
  };
}

export type PaymentEventHandler = (payment: LightningPayment) => void;
export type SyncEventHandler = () => void;
export type LightningAddressEventHandler = (address: LightningAddress | null) => void;

export interface BreezServiceConfig {
  apiKey: string;
  workingDir?: string;
  network: 'mainnet' | 'regtest';
  syncIntervalSecs?: number;
  /** Max fee for automatic on-chain deposit claiming. Applied at init. */
  maxDepositClaimFee?: MaxDepositClaimFeeSetting;
  lnurlDomain?: string;
}

type PreparedSdkResponse =
  | { lnurl: PrepareLnurlPayResponse }
  | { standard: PrepareSendPaymentResponse };

const DEFAULT_STORAGE_DIR_NAME = 'breez-sdk-spark';

const SDK_LOG_METHODS: Record<string, 'error' | 'warn' | 'info' | 'debug' | 'trace'> = {
  ERROR: 'error',
  WARN: 'warn',
  INFO: 'info',
  DEBUG: 'debug',
  TRACE: 'trace',
};

class BreezServiceImpl {
  private sdk: BreezSdkInterface | null = null;
  private sdkEventListenerId: string | null = null;
  private isInitialized = false;
  /**
   * The payment the user confirmed. Send pays with this response, not a new
   * one, so the confirmed invoice and fee are the ones paid. The key stays the
   * same on a retry, so the SDK returns the first payment and does not pay twice.
   */
  private preparedSend: (PreparedSdkResponse & { id: string; idempotencyKey: string }) | null = null;
  private stablecoinRoutes = new Map<string, CrossChainRoutePair>();
  /** Counts prepares, so a late response cannot replace the result of a newer one. */
  private prepareSeq = 0;

  private eventListeners: Map<string, Set<(...args: any[]) => void>> = new Map();
  /**
   * Tail of the lifecycle queue. `initialize` and `shutdown` run one after the
   * other, never overlapping: two connects would orphan an SDK, and a shutdown
   * starting mid-connect would let the old connection install itself afterwards.
   */
  private lifecycle: Promise<unknown> = Promise.resolve();

  /** Queues a lifecycle step behind the previous one, however that one ended. */
  private sequence<T>(step: () => Promise<T>): Promise<T> {
    const result = this.lifecycle.then(step, step);
    this.lifecycle = result.catch(() => undefined);
    return result;
  }

  initialize(mnemonic: string, config: BreezServiceConfig): Promise<void> {
    return this.sequence(() => this.connectSdk(mnemonic, config));
  }

  shutdown(): Promise<void> {
    return this.sequence(() => this.disconnectSdk());
  }

  private async connectSdk(
    mnemonic: string,
    config: BreezServiceConfig
  ): Promise<void> {
    if (this.isInitialized) return;

    const { apiKey, network, workingDir, syncIntervalSecs, maxDepositClaimFee, lnurlDomain } = config;

    if (!apiKey) {
      throw new Error('Breez API key is missing. Set EXPO_PUBLIC_BREEZ_API_KEY.');
    }

    const { storageDir, storageUri } = this.resolveStorageDir(workingDir);

    if (storageUri) {
      new FileSystem.Directory(storageUri).create({
        idempotent: true,
        intermediates: true,
      });
    }

    const sdkConfig = defaultConfig(
      network === 'mainnet' ? Network.Mainnet : Network.Regtest
    );
    sdkConfig.apiKey = apiKey;

    if (syncIntervalSecs != null) {
      sdkConfig.syncIntervalSecs = syncIntervalSecs;
    }

    sdkConfig.maxDepositClaimFee = this.buildMaxDepositClaimFee(maxDepositClaimFee);
    sdkConfig.lnurlDomain = lnurlDomain || undefined;
    // Needed to buy bitcoin with MoonPay's faster USDC delivery. The SDK
    // accepts it on mainnet only.
    if (network === 'mainnet') {
      sdkConfig.crossChainConfig = { defaultSlippageBps: undefined, defaultTargetOverpayBps: undefined };
    }

    try {
      initLogging(undefined, {
        log: (l: LogEntry) => {
          console[SDK_LOG_METHODS[l.level] ?? 'log'](`[BreezSDK][${l.level}] ${l.line}`);
        },
      }, undefined);
    } catch { }

    const seed = Seed.Mnemonic.new({ mnemonic, passphrase: undefined });
    const sdk = await connect({
      config: sdkConfig,
      seed,
      storageDir,
    });

    const listenerId = await sdk.addEventListener({
      onEvent: async (event: SdkEvent) => {
        try {
          this.handleSdkEvent(event);
        } catch (error) {
          console.warn('[BreezService] Failed to handle SDK event:', error);
        }
      },
    });

    this.sdk = sdk;
    this.sdkEventListenerId = listenerId;
    this.isInitialized = true;
  }

  private async disconnectSdk(): Promise<void> {
    if (!this.sdk) return;

    const sdk = this.sdk;
    this.sdk = null;
    this.isInitialized = false;
    this.preparedSend = null;

    try {
      if (this.sdkEventListenerId) {
        await sdk.removeEventListener(this.sdkEventListenerId);
      }
    } catch (error) {
      console.warn('[BreezService] Failed to remove event listener:', error);
    } finally {
      this.sdkEventListenerId = null;
    }

    await sdk.disconnect();
  }

  async syncNode(): Promise<void> {
    const sdk = this.requireSdk();
    await sdk.syncWallet({});
    this.assertCurrent(sdk);
    this.emit('sync');
  }

  async getBalance(): Promise<Balance> {
    const sdk = this.requireSdk();
    const info = await sdk.getInfo({ ensureSynced: false });
    this.assertCurrent(sdk);

    return {
      lightning: info.balanceSats,
      onchain: 0n,
      // TODO(starr): remove after Pending balances UI is removed.
      // Spark SDK does not expose pending incoming/outgoing balances.
      pendingIncoming: 0n,
      pendingOutgoing: 0n,
      lastUpdated: new Date(),
      syncError: info.lastSyncError
        ? info.lastSyncError.tag === SyncError_Tags.Network ? 'network' : 'other'
        : undefined,
      lastSyncedAt: info.lastSyncedAt != null ? new Date(Number(info.lastSyncedAt) * 1000) : undefined,
    };
  }

  async createInvoice(
    amountSats: bigint,
    description?: string,
    expireSeconds: number = 3600
  ): Promise<Invoice> {
    const sdk = this.requireSdk();

    const receiveResponse = await sdk.receivePayment({
      paymentMethod: ReceivePaymentMethod.Bolt11Invoice.new({
        description: Bolt11InvoiceDescription.Memo.new({
          memo: description ?? 'Starr Wallet Payment',
        }),
        amountSats,
        expirySecs: expireSeconds,
        paymentHash: undefined,
        receiverIdentityPublicKey: undefined,
        preimage: undefined,
      }),
    });

    const parsed = await this.parseInvoice(receiveResponse.paymentRequest);
    const now = Date.now();

    return {
      bolt11: receiveResponse.paymentRequest,
      paymentHash: parsed.paymentHash,
      amountSats,
      description: parsed.description || description,
      expiresAt: new Date(now + parsed.expiry * 1000),
      createdAt: new Date(now),
    };
  }

  async getOnchainReceiveAddress(): Promise<string> {
    const sdk = this.requireSdk();
    const response = await sdk.receivePayment({
      paymentMethod: ReceivePaymentMethod.BitcoinAddress.new({ newAddress: undefined }),
    });
    return response.paymentRequest;
  }

  /**
   * A quote to receive USDC on Solana as bitcoin, for a MoonPay purchase.
   * `usdCents` is what MoonPay buys: the conversion fee comes out of it.
   */
  async getBuyUsdcQuote(usdCents: bigint): Promise<BuyUsdcQuote> {
    const sdk = this.requireSdk();
    const routes = await sdk.getCrossChainRoutes(
      CrossChainRouteFilter.Receive.new({ contractAddress: undefined, deliveryMethod: undefined })
    );
    const route = routes.find(
      (r) => r.chain.toLowerCase() === 'solana' && r.asset.toLowerCase() === 'usdc'
    );
    if (!route) throw new Error('USDC purchases are not available right now');
    if (route.decimals < 2) throw new Error('Unexpected USDC route');

    const centUnits = 10n ** BigInt(route.decimals - 2);
    const response = await sdk.receivePayment({
      paymentMethod: ReceivePaymentMethod.CrossChain.new({
        route,
        amount: usdCents * centUnits,
        // Always bitcoin, whatever stable balance the wallet may hold.
        destination: SparkAsset.Bitcoin.new(),
        feeMode: CrossChainFeeMode.FeesIncluded,
        maxSlippageBps: undefined,
        targetOverpayBps: undefined,
        refundAddress: undefined,
      }),
    });
    const info = response.crossChainInfo;
    if (!info) throw new Error('No quote was returned');

    // MoonPay buys whole cents, so round the deposit up to one.
    const depositCents = (info.depositAmount + centUnits - 1n) / centUnits;
    return {
      depositAddress: info.depositAddress,
      usdcAmount: `${depositCents / 100n}.${(depositCents % 100n).toString().padStart(2, '0')}`,
      expectedSats: info.expectedReceivedAmount,
      conversionFee: formatServiceFee(info.serviceFeeAmount, info.serviceFeeAsset, info.serviceFeeAssetDecimals),
      expiresAt: new Date(Number(info.expiresAt) * 1000),
    };
  }

  async getSparkReceiveAddress(): Promise<string> {
    const sdk = this.requireSdk();
    const response = await sdk.receivePayment({
      paymentMethod: ReceivePaymentMethod.SparkAddress.new(),
    });
    return response.paymentRequest;
  }

  async checkLightningAddressAvailable(username: string): Promise<boolean> {
    const sdk = this.requireSdk();
    return sdk.checkLightningAddressAvailable({ username });
  }

  async registerLightningAddress(username: string, description: string): Promise<LightningAddress> {
    const sdk = this.requireSdk();
    const info = await sdk.registerLightningAddress({ username, description });
    this.assertCurrent(sdk);
    return this.mapLightningAddress(info);
  }

  // The SDK keeps contacts in its own storage and syncs them between the
  // devices that use this wallet.
  async listContacts(): Promise<Contact[]> {
    const sdk = this.requireSdk();
    const pageSize = 100;
    const contacts: Contact[] = [];
    for (let offset = 0; ; offset += pageSize) {
      const page = await sdk.listContacts({ offset, limit: pageSize });
      this.assertCurrent(sdk);
      contacts.push(...page.map(mapContact));
      if (page.length < pageSize) return contacts;
    }
  }

  async addContact(name: string, address: string): Promise<Contact> {
    const sdk = this.requireSdk();
    return mapContact(await sdk.addContact({ name, paymentIdentifier: address }));
  }

  async updateContact(id: string, name: string, address: string): Promise<Contact> {
    const sdk = this.requireSdk();
    return mapContact(await sdk.updateContact({ id, name, paymentIdentifier: address }));
  }

  async deleteContact(id: string): Promise<void> {
    const sdk = this.requireSdk();
    await sdk.deleteContact(id);
  }

  async getLightningAddress(): Promise<LightningAddress | null> {
    const sdk = this.requireSdk();
    const info = await sdk.getLightningAddress();
    this.assertCurrent(sdk);
    return info ? this.mapLightningAddress(info) : null;
  }

  async deleteLightningAddress(): Promise<void> {
    const sdk = this.requireSdk();
    await sdk.deleteLightningAddress();
    this.assertCurrent(sdk);
  }

  async sendPreparedPayment(id: string): Promise<LightningPayment> {
    const sdk = this.requireSdk();
    const prepared = this.preparedSend;
    if (!prepared || prepared.id !== id) {
      throw new Error('Payment details changed. Review the payment again.');
    }

    let payment: LightningPayment;
    if ('lnurl' in prepared) {
      const response = await sdk.lnurlPay(LnurlPayRequest.new({
        prepareResponse: prepared.lnurl,
        idempotencyKey: prepared.idempotencyKey,
      }));
      payment = {
        ...this.mapPayment(response.payment),
        successAction: this.mapSuccessAction(response.successAction),
      };
    } else {
      const response = await sdk.sendPayment({
        prepareResponse: prepared.standard,
        // Prepare shows the medium fee. Without options the SDK pays the fast one.
        options: prepared.standard.paymentMethod.tag === SendPaymentMethod_Tags.BitcoinAddress
          ? SendPaymentOptions.BitcoinAddress.new({ confirmationSpeed: OnchainConfirmationSpeed.Medium })
          : undefined,
        idempotencyKey: prepared.idempotencyKey,
      });
      payment = this.mapPayment(response.payment);
    }

    if (this.preparedSend === prepared) {
      this.preparedSend = null;
    }
    return payment;
  }

  async parseInvoice(bolt11: string): Promise<{
    bolt11: string;
    paymentHash: string;
    amountMsat?: bigint;
    description: string;
    payee: string;
    expiry: number;
  }> {
    const sdk = this.requireSdk();
    const parsed = await sdk.parse(bolt11.trim());

    if (parsed.tag !== InputType_Tags.Bolt11Invoice) {
      throw new Error('Invalid BOLT11 invoice');
    }

    const details = parsed.inner[0];

    return {
      bolt11: details.invoice.bolt11,
      paymentHash: details.paymentHash,
      amountMsat: details.amountMsat,
      description: details.description ?? '',
      payee: details.payeePubkey,
      expiry: Number(details.expiry),
    };
  }

  async parse(input: string): Promise<ParsedInput> {
    const raw = input.trim();
    if (!raw) return { type: 'unknown', raw: '' };
    // SDK 0.26.1 stops the app when a multi-byte character crosses the end of a prefix it checks.
    // The longest prefix is 10 bytes ("lightning:"). No supported format starts with a non-ASCII
    // character. Remove after the update to an SDK release with breez/spark-sdk@e58d86d8e.
    if (/[^\x00-\x7F]/.test(raw.slice(0, 10))) return { type: 'unknown', raw };

    const sdk = this.requireSdk();

    try {
      const parsed = await sdk.parse(raw);
      return this.mapParsedInput(parsed, raw);
    } catch {
      return { type: 'unknown', raw };
    }
  }

  /** The coins and chains a stablecoin address can be paid on from the bitcoin balance. */
  async getStablecoinRoutes(input: string): Promise<StablecoinRoute[]> {
    const sdk = this.requireSdk();
    const parsed = await sdk.parse(input.trim());
    if (parsed.tag !== InputType_Tags.CrossChainAddress) throw new Error('This is not a USDC or USDT address');
    const routes = await sdk.getCrossChainRoutes(
      CrossChainRouteFilter.Send.new({ addressDetails: parsed.inner[0], deliveryMethod: undefined })
    );
    this.assertCurrent(sdk);

    this.stablecoinRoutes = new Map();
    const result: StablecoinRoute[] = [];
    for (const route of routes) {
      const bitcoin = route.acceptedAssets.find((a) => a.asset.tag === SparkAsset_Tags.Bitcoin);
      if (!bitcoin) continue;
      const id = Crypto.randomUUID();
      this.stablecoinRoutes.set(id, route);
      result.push({
        id,
        chain: route.chain,
        asset: route.asset,
        minSats: bitcoin.limits?.minAmount,
        maxSats: bitcoin.limits?.maxAmount,
      });
    }
    return result;
  }

  /**
   * A quote to pay a stablecoin address. `amountSats` is what goes to the
   * provider; the quote's `amountSats + feeSats` is what leaves the wallet.
   * Pay it with sendPreparedPayment.
   */
  async prepareStablecoinSend(input: string, routeId: string, amountSats: bigint): Promise<StablecoinQuote> {
    const sdk = this.requireSdk();
    const seq = ++this.prepareSeq;
    const route = this.stablecoinRoutes.get(routeId);
    if (!route) throw new Error('Payment details changed. Review the payment again.');
    if (amountSats <= 0n) throw new Error('Amount must be greater than zero');
    const parsed = await sdk.parse(input.trim());
    if (parsed.tag !== InputType_Tags.CrossChainAddress) throw new Error('This is not a USDC or USDT address');

    const response = await sdk.prepareSendPayment({
      paymentRequest: PaymentRequest.CrossChain.new({
        address: parsed.inner[0].address,
        route,
        maxSlippageBps: undefined,
        targetOverpayBps: undefined,
      }),
      amount: amountSats,
      tokenIdentifier: undefined,
      conversionOptions: undefined,
      feePolicy: undefined,
    });
    const method = response.paymentMethod;
    // A token source would make the amounts below something other than sats.
    if (method.tag !== SendPaymentMethod_Tags.CrossChainAddress || response.tokenIdentifier != null) {
      throw new Error('Could not prepare this payment');
    }
    const details = method.inner;
    const expiresAt = new Date(details.expiresAt);
    return {
      ...this.storePrepared(sdk, seq, { standard: response }, {
        paymentMethod: 'stablecoin',
        amountSats: details.amountIn,
        feeSats: details.sourceTransferFeeSats,
      }),
      chain: details.route.chain,
      asset: details.route.asset,
      estimatedOut: formatUnits(details.estimatedOut, details.route.decimals, 2),
      expiresAt: Number.isNaN(expiresAt.getTime()) ? new Date(Date.now() + 60_000) : expiresAt,
    };
  }

  /** Pulls `amountSats` from an LNURL-withdraw service into the wallet. */
  async lnurlWithdraw(input: string, amountSats: bigint): Promise<void> {
    const sdk = this.requireSdk();
    const parsed = await sdk.parse(input.trim());
    if (parsed.tag !== InputType_Tags.LnurlWithdraw) throw new Error('This is not a withdrawal code');
    await sdk.lnurlWithdraw({
      amountSats,
      withdrawRequest: parsed.inner[0],
      completionTimeoutSecs: undefined,
    });
  }

  /** Logs in to the service of an LNURL-auth request. The service gets a key made for it alone. */
  async lnurlAuth(input: string): Promise<void> {
    const sdk = this.requireSdk();
    const parsed = await sdk.parse(input.trim());
    if (parsed.tag !== InputType_Tags.LnurlAuth) throw new Error('This is not a login code');
    const result = await sdk.lnurlAuth(parsed.inner[0]);
    if (result.tag === LnurlCallbackStatus_Tags.ErrorStatus) {
      throw new Error(result.inner.errorDetails.reason || 'The service refused the login');
    }
  }

  /** Asks the network what happened to a Lightning payment this wallet sent. */
  async checkLightningSendStatus(invoice: string): Promise<'completed' | 'pending' | 'failed' | 'not_found'> {
    const sdk = this.requireSdk();
    const { status } = await sdk.fetchLightningSendStatus({ invoice });
    switch (status) {
      case PaymentStatus.Completed: return 'completed';
      case PaymentStatus.Pending: return 'pending';
      case PaymentStatus.Failed: return 'failed';
      default: return 'not_found';
    }
  }

  async prepareSendPayment(
    input: string,
    amountSats?: bigint,
    comment?: string,
  ): Promise<PrepareSendResult> {
    const sdk = this.requireSdk();
    const seq = ++this.prepareSeq;
    // The SDK cannot prepare a BIP 21 URI, only one of its payment methods.
    const { parsed, raw } = this.payableInput(await sdk.parse(input.trim()), input.trim());
    this.assertSendAmount(parsed, amountSats);

    // LNURL-Pay / Lightning Address → separate SDK prepare
    if (parsed.tag === InputType_Tags.LnurlPay || parsed.tag === InputType_Tags.LightningAddress) {
      const payRequest: LnurlPayRequestDetails =
        parsed.tag === InputType_Tags.LightningAddress
          ? parsed.inner[0].payRequest
          : parsed.inner[0];

      if (amountSats == null) {
        throw new Error('Amount is required for LNURL-Pay');
      }

      const response = await sdk.prepareLnurlPay(PrepareLnurlPayRequest.new({
        amount: amountSats,
        comment: comment || undefined,
        payRequest,
      }));

      return this.storePrepared(sdk, seq, { lnurl: response }, {
        paymentMethod: 'lnurl_pay',
        amountSats: response.amountSats,
        feeSats: response.feeSats,
        description: payRequest.domain,
      });
    }

    // Standard flow
    const prepareResponse = await this.prepareSendPaymentResponse(raw, amountSats);
    const method = prepareResponse.paymentMethod;

    if (method.tag === SendPaymentMethod_Tags.Bolt11Invoice) {
      const details = method.inner;
      const fee = (details.lightningFeeSats ?? 0n) + (details.sparkTransferFeeSats ?? 0n);
      return this.storePrepared(sdk, seq, { standard: prepareResponse }, {
        paymentMethod: 'lightning',
        amountSats: prepareResponse.amount,
        feeSats: fee,
        description: details.invoiceDetails.description,
      });
    }

    if (method.tag === SendPaymentMethod_Tags.BitcoinAddress) {
      const feeQuote = method.inner.feeQuote?.speedMedium;
      if (feeQuote == null) {
        throw new Error('Could not estimate on-chain fee. Please try again.');
      }
      return this.storePrepared(sdk, seq, { standard: prepareResponse }, {
        paymentMethod: 'onchain',
        amountSats: prepareResponse.amount,
        feeSats: feeQuote.userFeeSat + feeQuote.l1BroadcastFeeSat,
      });
    }

    if (method.tag === SendPaymentMethod_Tags.SparkAddress) {
      return this.storePrepared(sdk, seq, { standard: prepareResponse }, {
        paymentMethod: 'spark_transfer',
        amountSats: prepareResponse.amount,
        feeSats: method.inner.fee,
      });
    }

    if (method.tag === SendPaymentMethod_Tags.SparkInvoice) {
      return this.storePrepared(sdk, seq, { standard: prepareResponse }, {
        paymentMethod: 'spark_transfer',
        amountSats: prepareResponse.amount,
        feeSats: method.inner.fee,
        description: method.inner.sparkInvoiceDetails.description,
      });
    }

    throw new Error('Unsupported payment method');
  }

  async listPayments(filter?: ListPaymentsFilter): Promise<LightningPayment[]> {
    const sdk = this.requireSdk();

    const response = await sdk.listPayments(this.toSdkListPaymentsRequest(filter));
    this.assertCurrent(sdk);
    return response.payments.map((payment) => this.mapPayment(payment));
  }

  async getPayment(paymentId: string): Promise<LightningPayment | null> {
    const sdk = this.requireSdk();

    try {
      const response = await sdk.getPayment({ paymentId });
      return this.mapPayment(response.payment);
    } catch (error) {
      if (error instanceof Error && /not found|unknown payment/i.test(error.message)) {
        return null;
      }
      throw error;
    }
  }

  async listUnclaimedDeposits(): Promise<UnclaimedDeposit[]> {
    const sdk = this.requireSdk();
    const response = await sdk.listUnclaimedDeposits({});
    this.assertCurrent(sdk);
    return response.deposits.map((d) => ({
      txid: d.txid,
      vout: d.vout,
      amountSats: d.amountSats,
      claimError: d.claimError ? this.formatClaimError(d.claimError) : undefined,
      requiredFeeSats: d.claimError?.tag === DepositClaimError_Tags.MaxDepositClaimFeeExceeded
        ? d.claimError.inner.requiredFeeSats
        : undefined,
    }));
  }

  async claimDeposit(txid: string, vout: number, maxFeeSats?: bigint): Promise<void> {
    const sdk = this.requireSdk();

    try {
      await sdk.claimDeposit({
        txid,
        vout,
        maxFee:
          maxFeeSats != null
            ? MaxFee.create({ onchain: MaxOnchainFee.Fixed.new({ amount: maxFeeSats }) })
            : undefined,
      });
    } catch (error) {
      console.error('[BreezService] claimDeposit failed:', error);
      captureException(error);
      throw error;
    }
  }

  on(event: 'payment', handler: PaymentEventHandler): void;
  on(event: 'sync', handler: SyncEventHandler): void;
  on(event: 'lightningAddress', handler: LightningAddressEventHandler): void;
  on(event: string, handler: (...args: any[]) => void): void {
    if (!this.eventListeners.has(event)) {
      this.eventListeners.set(event, new Set());
    }
    this.eventListeners.get(event)!.add(handler);
  }

  off(event: string, handler: (...args: any[]) => void): void {
    this.eventListeners.get(event)?.delete(handler);
  }

  private emit(event: string, ...args: any[]): void {
    this.eventListeners.get(event)?.forEach((handler) => handler(...args));
  }

  private formatClaimError(error: DepositClaimError): string {
    switch (error.tag) {
      case DepositClaimError_Tags.MaxDepositClaimFeeExceeded:
        return `Fee too high (${error.inner.requiredFeeSats} sats required)`;
      case DepositClaimError_Tags.MissingUtxo:
        return 'UTXO not found';
      case DepositClaimError_Tags.DepositTooSmall:
        return 'This deposit is too small to claim: after the network fee, the amount left is below the minimum. Try again when fees are lower.';
      case DepositClaimError_Tags.Generic:
        return formatKnownSparkError(error.inner.message) ?? error.inner.message;
      default:
        return 'Unknown claim error';
    }
  }

  private buildMaxDepositClaimFee(setting?: MaxDepositClaimFeeSetting): MaxFeeType | undefined {
    const onchain = this.buildMaxOnchainFee(setting);
    return onchain ? MaxFee.create({ onchain }) : undefined;
  }

  private buildMaxOnchainFee(setting?: MaxDepositClaimFeeSetting): MaxOnchainFee | undefined {
    if (!setting) return undefined;
    // Fixed(0) effectively prevents any auto-claim (fee always exceeds 0).
    if (setting.type === 'disabled') return MaxOnchainFee.Fixed.new({ amount: 0n });
    switch (setting.type) {
      case 'conservative':
        return MaxOnchainFee.Rate.new({ satPerVbyte: 1n });
      case 'network_recommended':
        return MaxOnchainFee.NetworkRecommended.new({
          leewaySatPerVbyte: BigInt(setting.leewaySatPerVbyte ?? 1),
        });
      case 'rate':
        return MaxOnchainFee.Rate.new({ satPerVbyte: BigInt(setting.satPerVbyte ?? 10) });
      case 'fixed':
        return MaxOnchainFee.Fixed.new({ amount: BigInt(setting.amountSats ?? 1000) });
      default:
        return undefined;
    }
  }

  private requireSdk(): BreezSdkInterface {
    if (!this.sdk || !this.isInitialized) {
      throw new Error('Breez SDK not initialized');
    }
    return this.sdk;
  }

  /**
   * Refuses a result computed by an SDK that has since been replaced.
   *
   * `requireSdk` only guards the start of a call; one already awaiting the native
   * SDK when the wallet is removed or swapped still resolves. Turning that into
   * an error keeps it out of the store, whose existing `catch` branches already
   * clear the loading flags. Applied to the calls whose answers the store keeps.
   */
  private assertCurrent(sdk: BreezSdkInterface): void {
    if (this.sdk !== sdk) {
      throw new Error('Wallet was replaced');
    }
  }

  private handleSdkEvent(event: SdkEvent): void {
    switch (event.tag) {
      case SdkEvent_Tags.Synced:
        this.emit('sync');
        return;
      case SdkEvent_Tags.PaymentPending:
      case SdkEvent_Tags.PaymentSucceeded:
      case SdkEvent_Tags.PaymentFailed: {
        const payment = this.mapPayment(event.inner.payment);
        // Avoid duplicating outgoing sends in UI. Outgoing sends are already
        // returned by sendPayment.
        if (payment.type === 'receive') {
          this.emit('payment', payment);
        }
        return;
      }
      case SdkEvent_Tags.LightningAddressChanged: {
        const info = event.inner.lightningAddress;
        this.emit('lightningAddress', info ? this.mapLightningAddress(info) : null);
        return;
      }
      default:
        return;
    }
  }

  /** Returns the text/plain entry of LUD-06 metadata: [["text/plain", "..."], ...]. */
  private lnurlDescription(metadataStr: string | undefined): string | undefined {
    if (!metadataStr) return undefined;
    try {
      const entries: unknown = JSON.parse(metadataStr);
      if (!Array.isArray(entries)) return undefined;
      const entry = entries.find((e) => Array.isArray(e) && e[0] === 'text/plain');
      return typeof entry?.[1] === 'string' ? entry[1] : undefined;
    } catch {
      return undefined;
    }
  }

  private mapSuccessAction(action: SuccessActionProcessed | undefined): LnurlSuccessAction | undefined {
    if (!action) return undefined;
    switch (action.tag) {
      case SuccessActionProcessed_Tags.Message:
        return { text: action.inner.data.message };
      case SuccessActionProcessed_Tags.Url: {
        const { description, url } = action.inner.data;
        // The SDK checks only the host. Another scheme could open a different app.
        return { text: description, url: /^https?:\/\//i.test(url) ? url : undefined };
      }
      case SuccessActionProcessed_Tags.Aes: {
        const result = action.inner.result;
        return result.tag === AesSuccessActionDataResult_Tags.Decrypted
          ? { text: `${result.inner.data.description}\n${result.inner.data.plaintext}` }
          : { text: result.inner.reason };
      }
      default:
        return undefined;
    }
  }

  private mapLightningAddress(info: LightningAddressInfo): LightningAddress {
    return {
      address: info.lightningAddress,
      username: info.username,
      lnurl: info.lnurl.bech32,
    };
  }

  private resolveStorageDir(workingDir?: string): { storageDir: string; storageUri?: string } {
    const custom = workingDir?.trim();

    if (custom) {
      if (custom.startsWith('file://')) {
        return {
          storageDir: custom.replace(/^file:\/\//, ''),
          storageUri: custom,
        };
      }

      if (custom.startsWith('/')) {
        return {
          storageDir: custom,
          storageUri: `file://${custom}`,
        };
      }

      return { storageDir: custom };
    }

    const baseUri = FileSystem.Paths.document.uri;
    if (!baseUri) {
      throw new Error('Unable to determine app document directory for Breez storage');
    }

    const storageUri = `${baseUri.replace(/\/$/, '')}/${DEFAULT_STORAGE_DIR_NAME}`;
    return {
      storageDir: storageUri.replace(/^file:\/\//, ''),
      storageUri,
    };
  }

  private toSdkListPaymentsRequest(filter?: ListPaymentsFilter): ListPaymentsRequest {
    const statusFilter = filter?.statusFilter?.length
      ? filter.statusFilter
        .map((status) =>
          status === 'completed'
            ? PaymentStatus.Completed
            : status === 'pending'
              ? PaymentStatus.Pending
              : PaymentStatus.Failed
        )
      : undefined;

    return SdkListPaymentsRequest.new({
      typeFilter: filter?.typeFilter?.length
        ? filter.typeFilter.map((type) =>
          type === 'send' ? PaymentType.Send : PaymentType.Receive
        )
        : undefined,
      statusFilter,
      fromTimestamp:
        filter?.fromTimestamp != null
          ? BigInt(Math.max(0, Math.floor(filter.fromTimestamp)))
          : undefined,
      toTimestamp:
        filter?.toTimestamp != null ? BigInt(Math.max(0, Math.floor(filter.toTimestamp))) : undefined,
      offset: filter?.offset != null ? Math.max(0, Math.floor(filter.offset)) : undefined,
      limit: filter?.limit != null ? Math.max(1, Math.floor(filter.limit)) : undefined,
      sortAscending: filter?.sortAscending,
    });
  }

  private async prepareSendPaymentResponse(
    paymentRequest: string,
    amountSats?: bigint
  ): Promise<PrepareSendPaymentResponse> {
    const sdk = this.requireSdk();

    return sdk.prepareSendPayment({
      paymentRequest: PaymentRequest.Input.new({ input: paymentRequest }),
      amount: amountSats != null ? amountSats : undefined,
      tokenIdentifier: undefined,
      conversionOptions: undefined,
      feePolicy: undefined,
    });
  }

  private assertSendAmount(parsed: InputType, amountSats?: bigint): void {
    if (amountSats != null && amountSats <= 0n) {
      throw new Error('Amount must be greater than zero');
    }

    const amountRequired =
      parsed.tag === InputType_Tags.BitcoinAddress
      || parsed.tag === InputType_Tags.SparkAddress
      || (parsed.tag === InputType_Tags.SparkInvoice && parsed.inner[0].amount == null)
      || parsed.tag === InputType_Tags.LnurlPay
      || parsed.tag === InputType_Tags.LightningAddress;

    if (amountRequired && amountSats == null) {
      throw new Error('Amount is required for this payment request');
    }
  }

  /**
   * The payment method Starr pays for an input. A BIP 21 URI can have several:
   * Spark is the cheapest for this wallet, then Lightning, then on-chain.
   */
  private payableInput(input: InputType, raw: string): { parsed: InputType; raw: string } {
    if (input.tag !== InputType_Tags.Bip21) return { parsed: input, raw };
    const methods = input.inner[0].paymentMethods;
    const priority = [
      InputType_Tags.SparkInvoice,
      InputType_Tags.SparkAddress,
      InputType_Tags.Bolt11Invoice,
      InputType_Tags.BitcoinAddress,
    ];
    for (const tag of priority) {
      const method = methods.find((m) => m.tag === tag);
      switch (method?.tag) {
        case InputType_Tags.SparkInvoice:
          return { parsed: method, raw: method.inner[0].invoice };
        case InputType_Tags.SparkAddress:
        case InputType_Tags.BitcoinAddress:
          return { parsed: method, raw: method.inner[0].address };
        case InputType_Tags.Bolt11Invoice:
          return { parsed: method, raw: method.inner[0].invoice.bolt11 };
      }
    }
    return { parsed: input, raw };
  }

  private mapParsedInput(input: InputType, raw: string): ParsedInput {
    switch (input.tag) {
      case InputType_Tags.Bolt11Invoice: {
        const details = input.inner[0];
        return {
          type: 'bolt11_invoice',
          bolt11: details.invoice.bolt11,
          paymentHash: details.paymentHash,
          amountMsat: details.amountMsat,
          description: details.description,
          payee: details.payeePubkey,
          expiry: Number(details.expiry),
        };
      }
      case InputType_Tags.BitcoinAddress:
        return {
          type: 'bitcoin_address',
          address: input.inner[0].address,
        };
      case InputType_Tags.SparkAddress:
        return {
          type: 'spark_address',
          address: input.inner[0].address,
        };
      case InputType_Tags.SparkInvoice: {
        const details = input.inner[0];
        return {
          type: 'spark_invoice',
          invoice: details.invoice,
          amount: details.amount,
          tokenIdentifier: details.tokenIdentifier,
          description: details.description,
          expiryTime: details.expiryTime,
          senderPublicKey: details.senderPublicKey,
        };
      }
      case InputType_Tags.LnurlPay: {
        const details = input.inner[0];
        return {
          type: 'lnurl_pay',
          domain: details.domain,
          description: this.lnurlDescription(details.metadataStr),
          commentAllowed: details.commentAllowed,
          minSendable: details.minSendable,
          maxSendable: details.maxSendable,
        };
      }
      case InputType_Tags.LightningAddress: {
        const details = input.inner[0];
        return {
          type: 'lnurl_pay',
          domain: details.payRequest.domain,
          address: details.address,
          description: this.lnurlDescription(details.payRequest.metadataStr),
          commentAllowed: details.payRequest.commentAllowed,
          minSendable: details.payRequest.minSendable,
          maxSendable: details.payRequest.maxSendable,
        };
      }
      case InputType_Tags.LnurlWithdraw: {
        const details = input.inner[0];
        // The limits are in millisats. Round inward so the amount is always accepted.
        return {
          type: 'lnurl_withdraw',
          domain: hostOf(details.callback),
          description: details.defaultDescription,
          minSats: (details.minWithdrawable + 999n) / 1000n,
          maxSats: details.maxWithdrawable / 1000n,
        };
      }
      case InputType_Tags.CrossChainAddress:
        return { type: 'stablecoin_address', address: input.inner[0].address };
      case InputType_Tags.LnurlAuth: {
        const details = input.inner[0];
        return { type: 'lnurl_auth', domain: details.domain, action: details.action };
      }
      case InputType_Tags.Bip21: {
        const { parsed } = this.payableInput(input, raw);
        if (parsed === input) return { type: 'unknown', raw };
        const mapped = this.mapParsedInput(parsed, raw);
        const amountSats = input.inner[0].amountSat;
        // The URI amount is for a method without an amount of its own.
        const hasNoAmount =
          mapped.type === 'bitcoin_address'
          || mapped.type === 'spark_address'
          || (mapped.type === 'spark_invoice' && mapped.amount == null)
          || (mapped.type === 'bolt11_invoice' && mapped.amountMsat == null);
        return amountSats != null && hasNoAmount ? { ...mapped, amountSats } : mapped;
      }
      default:
        return { type: 'unknown', raw };
    }
  }

  private mapPayment(payment: Payment): LightningPayment {
    const type = payment.paymentType === PaymentType.Receive ? 'receive' : 'send';
    const status = this.mapPaymentStatus(payment.status);
    const timestamp = this.toDate(payment.timestamp);

    let description: string | undefined;
    let invoice: string | undefined;
    let paymentHash = payment.id;
    let preimage: string | undefined;
    let comment: string | undefined;
    let recipient: string | undefined;
    let stablecoinAddress: string | undefined;
    let successAction: LnurlSuccessAction | undefined;

    if (payment.details) {
      switch (payment.details.tag) {
        case PaymentDetails_Tags.Lightning:
          description = payment.details.inner.description ?? undefined;
          invoice = payment.details.inner.invoice;
          paymentHash = payment.details.inner.htlcDetails.paymentHash;
          preimage = payment.details.inner.htlcDetails.preimage ?? undefined;
          if (payment.details.inner.lnurlPayInfo) {
            const payInfo = payment.details.inner.lnurlPayInfo;
            description ??= this.lnurlDescription(payInfo.metadata);
            recipient = payInfo.lnAddress;
            comment = payInfo.comment;
            successAction = this.mapSuccessAction(payInfo.processedSuccessAction);
          }
          // The SDK sets this metadata on each receive with a description hash.
          if (payment.details.inner.lnurlReceiveMetadata) {
            description ??= 'Received via Lightning Address';
            comment = payment.details.inner.lnurlReceiveMetadata.senderComment;
          }
          break;
        case PaymentDetails_Tags.Spark:
          description = payment.details.inner.invoiceDetails?.description ?? undefined;
          invoice = payment.details.inner.invoiceDetails?.invoice;
          // On a receive this is the wallet's own deposit address, so only sends show it.
          if (type === 'send' && payment.details.inner.conversionInfo?.tag === ConversionInfo_Tags.Orchestra) {
            stablecoinAddress = payment.details.inner.conversionInfo.inner.recipientAddress;
          }
          if (payment.details.inner.htlcDetails) {
            paymentHash = payment.details.inner.htlcDetails.paymentHash;
            preimage = payment.details.inner.htlcDetails.preimage ?? undefined;
          }
          break;
        case PaymentDetails_Tags.Token:
          description = payment.details.inner.invoiceDetails?.description ?? undefined;
          invoice = payment.details.inner.invoiceDetails?.invoice;
          paymentHash = payment.details.inner.txHash;
          break;
        case PaymentDetails_Tags.Withdraw:
          paymentHash = payment.details.inner.txId;
          break;
        case PaymentDetails_Tags.Deposit:
          paymentHash = payment.details.inner.txId;
          break;
      }
    }

    // A payment converted to or from a coin on another chain carries no
    // description. Name the coin so it can be told apart in the history.
    description ??= this.crossChainDescription(payment);

    return {
      id: payment.id,
      type,
      status,
      amountSats: payment.amount,
      feeSats: payment.fees > 0n ? payment.fees : undefined,
      description,
      invoice,
      paymentHash,
      preimage,
      comment,
      recipient,
      stablecoinAddress,
      successAction,
      timestamp,
      completedAt: status === 'completed' ? timestamp : undefined,
    };
  }

  /** E.g. "2.48 USDC on Solana", for a payment delivered to or from another chain. */
  private crossChainDescription(payment: Payment): string | undefined {
    for (const conversion of payment.conversionDetails?.conversions ?? []) {
      for (const side of [conversion.from, conversion.to]) {
        if (side.chain.tag !== ConversionChain_Tags.External) continue;
        const { ticker, decimals } = side.asset;
        const cents = decimals >= 2 ? side.amount / 10n ** BigInt(decimals - 2) : side.amount * 10n ** BigInt(2 - decimals);
        const chain = side.chain.inner.name;
        return `${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')} ${ticker} on ${chain.charAt(0).toUpperCase()}${chain.slice(1)}`;
      }
    }
    return undefined;
  }

  private mapPaymentStatus(status: PaymentStatus): TransactionStatus {
    switch (status) {
      case PaymentStatus.Completed:
        return 'completed';
      case PaymentStatus.Pending:
        return 'pending';
      case PaymentStatus.Failed:
      default:
        return 'failed';
    }
  }

  private toDate(timestamp: bigint): Date {
    return new Date(Number(timestamp) * 1000);
  }

  private storePrepared(
    sdk: BreezSdkInterface,
    seq: number,
    response: PreparedSdkResponse,
    result: Omit<PrepareSendResult, 'id'>
  ): PrepareSendResult {
    this.assertCurrent(sdk);
    if (seq !== this.prepareSeq) {
      throw new Error('Payment details changed. Review the payment again.');
    }
    const id = Crypto.randomUUID();
    this.preparedSend = { ...response, id, idempotencyKey: this.generateIdempotencyKey() };
    return { id, ...result };
  }

  private generateIdempotencyKey(): string {
    return Crypto.randomUUID();
  }
}

export const BreezService = new BreezServiceImpl();
