/**
 * Point of Sale Store
 *
 * The merchant's saved items, the tip setting and the completed sales. They
 * live on this device only, in AsyncStorage, like the wallet settings. The
 * sale being built (`cart`) is kept in memory and is not stored.
 */

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  addItemToCart,
  setLineQuantity,
  type CartLine,
  type PosItem,
  type SaleRecord,
} from '@/utils/pos';

/** The oldest sales are dropped past this, so the stored list cannot grow without end. */
const MAX_SALES = 500;

interface PosState {
  items: PosItem[];
  sales: SaleRecord[];
  tipEnabled: boolean;
  cart: CartLine[];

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

const initialPosState = {
  items: [] as PosItem[],
  sales: [] as SaleRecord[],
  tipEnabled: true,
  cart: [] as CartLine[],
};

export const usePosStore = create<PosState>()(persist(
  (set) => ({
    ...initialPosState,

    addItem: (item) => set((s) => ({ items: [...s.items, { ...item, id: newId() }].sort(byName) })),

    updateItem: (id, item) =>
      set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...item, id } : i)).sort(byName) })),

    removeItem: (id) => set((s) => ({ items: s.items.filter((i) => i.id !== id) })),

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
    partialize: (state) => ({ items: state.items, sales: state.sales, tipEnabled: state.tipEnabled }),
    merge: (persisted, current) => {
      const stored = (persisted ?? {}) as Partial<PosState>;
      return {
        ...current,
        items: Array.isArray(stored.items) ? stored.items : current.items,
        sales: Array.isArray(stored.sales) ? stored.sales : current.sales,
        tipEnabled: typeof stored.tipEnabled === 'boolean' ? stored.tipEnabled : current.tipEnabled,
      };
    },
  },
));
