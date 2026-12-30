/**
 * Point of Sale Store
 *
 * The merchant's saved items, the tip setting and the completed sales, kept
 * on this device in AsyncStorage. The sale being built (`cart`) is kept in
 * memory and is not stored.
 *
 * The items are also backed up: an encrypted copy goes to the Nostr relays the
 * chat uses, under the wallet's own key. It comes back when the wallet is
 * restored and keeps the wallet's devices on the same list. The newest list
 * wins as a whole. Sales are not backed up.
 */

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ChatService } from '@/services/nostr/ChatService';
import { useChatStore } from './chatStore';
import {
  addItemToCart,
  setLineQuantity,
  parseSavedItems,
  MAX_SAVED_ITEMS,
  type CartLine,
  type PosItem,
  type SaleRecord,
} from '@/utils/pos';

/** The oldest sales are dropped past this, so the stored list cannot grow without end. */
const MAX_SALES = 500;

interface PosState {
  /** Turned on in Settings. Puts the Point of sale button on the home screen. */
  enabled: boolean;
  items: PosItem[];
  /** When the items last changed, in seconds. 0 until they change or a backup is read. */
  itemsUpdatedAt: number;
  sales: SaleRecord[];
  tipEnabled: boolean;
  cart: CartLine[];

  setEnabled: (enabled: boolean) => void;
  /** Rejects past the most items that can be saved. */
  addItem: (item: Omit<PosItem, 'id'>) => void;
  updateItem: (id: string, item: Omit<PosItem, 'id'>) => void;
  removeItem: (id: string) => void;
  setTipEnabled: (enabled: boolean) => void;

  addToCart: (item: PosItem) => void;
  addCustomAmount: (unitPrice: bigint, currency: string) => void;
  setQuantity: (key: string, quantity: number) => void;
  clearCart: () => void;

  /** Does nothing for a payment that is already recorded. */
  addSale: (sale: SaleRecord) => void;
  clearSales: () => void;
  /** Forgets everything, for a removed or replaced wallet. */
  clear: () => void;
}

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const byName = (a: PosItem, b: PosItem) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

const nowSecs = () => Math.floor(Date.now() / 1000);
/** A time for a change to the items that is always later than the last one. */
const stamp = (s: { itemsUpdatedAt: number }) => Math.max(nowSecs(), s.itemsUpdatedAt + 1);

const initialPosState = {
  enabled: false,
  items: [] as PosItem[],
  itemsUpdatedAt: 0,
  sales: [] as SaleRecord[],
  tipEnabled: true,
  cart: [] as CartLine[],
};

export const usePosStore = create<PosState>()(persist(
  (set) => ({
    ...initialPosState,

    setEnabled: (enabled) => set({ enabled }),

    addItem: (item) =>
      set((s) => {
        if (s.items.length >= MAX_SAVED_ITEMS) throw new Error(`You can save up to ${MAX_SAVED_ITEMS} items.`);
        return { items: [...s.items, { ...item, id: newId() }].sort(byName), itemsUpdatedAt: stamp(s) };
      }),

    updateItem: (id, item) =>
      set((s) => ({
        items: s.items.map((i) => (i.id === id ? { ...item, id } : i)).sort(byName),
        itemsUpdatedAt: stamp(s),
      })),

    removeItem: (id) => set((s) => ({ items: s.items.filter((i) => i.id !== id), itemsUpdatedAt: stamp(s) })),

    setTipEnabled: (tipEnabled) => set({ tipEnabled }),

    addToCart: (item) => set((s) => ({ cart: addItemToCart(s.cart, item) })),

    addCustomAmount: (unitPrice, currency) =>
      set((s) => ({
        cart: [...s.cart, { key: `custom-${newId()}`, name: 'Custom amount', unitPrice, currency, quantity: 1 }],
      })),

    setQuantity: (key, quantity) => set((s) => ({ cart: setLineQuantity(s.cart, key, quantity) })),

    clearCart: () => set({ cart: [] }),

    addSale: (sale) =>
      set((s) =>
        s.sales.some((x) => x.paymentHash === sale.paymentHash)
          ? s
          : { sales: [sale, ...s.sales].slice(0, MAX_SALES) }
      ),

    clearSales: () => set({ sales: [] }),

    clear: () => set({ ...initialPosState }),
  }),
  {
    name: 'starr-wallet-pos',
    storage: createJSONStorage(() => AsyncStorage),
    partialize: (state) => ({
      enabled: state.enabled,
      items: state.items,
      itemsUpdatedAt: state.itemsUpdatedAt,
      sales: state.sales,
      tipEnabled: state.tipEnabled,
    }),
    merge: (persisted, current) => {
      const stored = (persisted ?? {}) as Partial<PosState>;
      const items = Array.isArray(stored.items) ? stored.items : current.items;
      const sales = Array.isArray(stored.sales) ? stored.sales : current.sales;
      return {
        ...current,
        // Someone who used the point of sale before it had a switch keeps it on.
        enabled: typeof stored.enabled === 'boolean' ? stored.enabled : items.length > 0 || sales.length > 0,
        items,
        itemsUpdatedAt: typeof stored.itemsUpdatedAt === 'number' ? stored.itemsUpdatedAt : 0,
        sales,
        tipEnabled: typeof stored.tipEnabled === 'boolean' ? stored.tipEnabled : current.tipEnabled,
      };
    },
  },
));

// --- Backup of the items ---

const BACKUP_NAME = 'starr-wallet/pos-items';
/** The time of the list that is known to match the backup, so it is not sent again. */
let backedUpAt = 0;

async function backUpItems() {
  const { items, itemsUpdatedAt } = usePosStore.getState();
  const at = itemsUpdatedAt || nowSecs();
  backedUpAt = at;
  if (!itemsUpdatedAt) usePosStore.setState({ itemsUpdatedAt: at });
  await ChatService.saveAppData(BACKUP_NAME, JSON.stringify({ items }), at * 1000);
}

/** Takes the backed-up items when they are newer than this device's, else sends this device's. */
async function syncItems() {
  backedUpAt = 0;
  const saved = await ChatService.loadAppData(BACKUP_NAME);
  const savedItems = saved ? parseSavedItems(saved.text) : null;
  const { items, itemsUpdatedAt } = usePosStore.getState();
  if (saved && savedItems && saved.updatedAt > itemsUpdatedAt) {
    // Items saved here before there were backups are kept next to the backed-up ones.
    const extra = itemsUpdatedAt === 0 ? items.filter((i) => !savedItems.some((s) => s.id === i.id)) : [];
    backedUpAt = saved.updatedAt;
    usePosStore.setState({ items: [...savedItems, ...extra].sort(byName), itemsUpdatedAt: saved.updatedAt });
    if (extra.length > 0) usePosStore.setState({ itemsUpdatedAt: saved.updatedAt + 1 });
  } else if (items.length > 0 && (!saved || itemsUpdatedAt === 0 || itemsUpdatedAt > saved.updatedAt)) {
    await backUpItems();
  } else if (saved) {
    backedUpAt = saved.updatedAt;
  }
}

const logFailure = (err: unknown) => console.error('[POS] Could not back up the items:', err);

// The relays are reached through the chat connection: sync once it is up.
useChatStore.subscribe((state, previous) => {
  if (state.status === 'ready' && previous.status !== 'ready') syncItems().catch(logFailure);
});
// Every later change to the items goes out as it is made.
usePosStore.subscribe((state, previous) => {
  if (state.itemsUpdatedAt === previous.itemsUpdatedAt || state.itemsUpdatedAt <= backedUpAt) return;
  if (useChatStore.getState().status === 'ready') backUpItems().catch(logFailure);
});
