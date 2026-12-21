import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Search, Scan, Trash2, ShoppingCart, User, UserCheck, X, Plus, Minus, Check, Tag, Phone, Wallet, AlertCircle } from 'lucide-react';
import { useCart } from '../context/CartContext';
import { useAuth } from '../context/AuthContext';
import { getSharedOpenSession } from '../lib/workingSession';
import { query, queryOne } from '../db/localDb';
import { completeSale, cancelSale } from '../db/saleService';
import { approveSensitiveAction } from '../db/operations';
import { addAuditLog, addSyncOp } from '../db/audit';
import { findExistingImei, findSoldSaleForImei } from '../db/imeiLookup';
import { generateId, now, execute } from '../db/localDb';
import { formatCurrency, paymentLabel, maxDiscount, lifecycleLabel } from '../lib/utils';
import type { Product, ProductVariant, ImeiUnit, Customer, SalePayment } from '../types';
import TicketModal from '../components/TicketModal';
import LoadingButton from '../components/LoadingButton';
import CameraScanner from '../components/CameraScanner';
import { useNavigate } from 'react-router-dom';

interface SearchResult {
  product: Product;
  variant: ProductVariant;
  stock_qty: number;
  imei_available: number;
}

const PAYMENT_METHODS = [
  { value: 'cash', label: 'Espèces' },
  { value: 'airtel_money', label: 'Airtel Money' },
] as const;

export default function POSPage() {
  const { user, store, cashSession, setCashSession } = useAuth();
  const navigate = useNavigate();
  const [unknownBarcode, setUnknownBarcode] = useState('');
  const cart = useCart();
  const [searchQuery, setSearchQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [showPayment, setShowPayment] = useState(false);
  const [showTicket, setShowTicket] = useState<string | null>(null);
  const [scanMode, setScanMode] = useState(false);
  const [loading, setLoading] = useState(false);
  // Verrou synchrone : empêche d'envoyer deux fois la même vente (double clic / double tap).
  const saleInFlight = useRef(false);
  const [error, setError] = useState('');
  const [showCustomerPicker, setShowCustomerPicker] = useState(false);
  // Erreur affichée juste au-dessus du bouton Encaisser (le message du haut n'est pas visible sur téléphone).
  const [checkoutError, setCheckoutError] = useState('');
  const [checkingOut, setCheckingOut] = useState(false);
  // Erreur de vente affichée DANS la fenêtre d'encaissement (sinon elle reste cachée derrière).
  const [paymentError, setPaymentError] = useState('');
  // Session de caisse vérifiée au moment du clic sur Encaisser : évite un état React périmé.
  const activeSessionId = useRef<string | null>(null);
  const [saleRate, setSaleRate] = useState(0);
  const [exchangeRate, setExchangeRate] = useState(0);

  // Recharge la caisse ouverte depuis la base à l'entrée du POS : l'état React peut être périmé
  // après une ouverture de caisse dans un autre écran.
  useEffect(() => {
    let alive = true;
    (async () => {
      if (!user) return;
      try {
        const openSession = await getSharedOpenSession(store?.id ?? null); // caisse commune
        if (alive) setCashSession(openSession ?? null);
      } catch (e) { console.warn('Impossible de vérifier la caisse ouverte', e); }
    })();
    return () => { alive = false; };
  }, [user, store?.id, setCashSession]);

  useEffect(() => {
    (async () => {
      const rows = await query<{ key: string; value: string }>("SELECT key, value FROM settings WHERE key IN ('usd_cdf_sale_rate','usd_cdf_exchange_rate')");
      const rates = Object.fromEntries(rows.map((r) => [r.key, Number(r.value)]));
      setSaleRate(Number.isFinite(rates.usd_cdf_sale_rate) ? rates.usd_cdf_sale_rate : 0);
      setExchangeRate(Number.isFinite(rates.usd_cdf_exchange_rate) ? rates.usd_cdf_exchange_rate : 0);
    })().catch((e) => console.warn('Taux de change indisponibles', e));
  }, []);

  const currency = cart.items[0]?.variant.currency_code || store?.currency || 'CDF';
  const decimals = store?.currency_decimals ?? 0;
  const maxDisc = user ? maxDiscount(user.role, store?.max_seller_discount ?? 5, store?.max_manager_discount ?? 10) : 0;

  const doSearch = useCallback(async (q: string) => {
    if (!q.trim()) {
      setResults([]);
      return;
    }
    const pattern = `%${q.toLowerCase()}%`;
    // Keep product and variant columns separate. Selecting p.* and pv.* together
    // creates a flat row with duplicate column names (notably id), while the POS
    // renderer expects { product, variant, ... }. That mismatch caused the blank
    // screen when it tried to read r.product.brand.
    type SearchRow = {
      p_id: string; p_brand: string; p_family: string; p_model: string;
      p_category: string; p_image_url: string | null; p_is_serialized: boolean;
      p_created_at: string; p_updated_at: string;
      v_id: string; v_product_id: string; v_sku: string; v_barcode: string;
      v_attributes: Record<string, string> | string; v_purchase_price: number;
      v_sale_price: number; v_wholesale_price: number; v_currency_code: string; v_min_stock: number;
      v_max_stock: number; v_created_at: string; v_updated_at: string;
      stock_qty: number; imei_available: number;
    };
    const rows = await query<SearchRow>(
      `SELECT
         p.id AS p_id, p.brand AS p_brand, p.family AS p_family,
         p.model AS p_model, p.category AS p_category, p.image_url AS p_image_url,
         p.is_serialized AS p_is_serialized, p.created_at AS p_created_at,
         p.updated_at AS p_updated_at,
         pv.id AS v_id, pv.product_id AS v_product_id, pv.sku AS v_sku,
         pv.barcode AS v_barcode, pv.attributes AS v_attributes,
         pv.purchase_price AS v_purchase_price, pv.sale_price AS v_sale_price,
         pv.wholesale_price AS v_wholesale_price, pv.currency_code AS v_currency_code, pv.min_stock AS v_min_stock,
         pv.max_stock AS v_max_stock, pv.created_at AS v_created_at,
         pv.updated_at AS v_updated_at,
         COALESCE(
           (SELECT SUM(CASE WHEN sm.direction = 'in' THEN sm.quantity ELSE -sm.quantity END)
            FROM stock_movements sm
            WHERE sm.variant_id = pv.id),
           0
         ) AS stock_qty,
         (SELECT COUNT(*) FROM imei_units iu
          WHERE iu.variant_id = pv.id
            AND iu.lifecycle_status = 'in_stock'
            AND NOT EXISTS (
              SELECT 1 FROM sale_lines sl
              JOIN sales s ON s.id = sl.sale_id
              WHERE sl.imei_unit_id = iu.id AND s.status <> 'cancelled'
            )
            AND NOT EXISTS (
              SELECT 1 FROM imei_units iu2
              WHERE iu2.id <> iu.id
                AND (iu2.imei1 = iu.imei1 OR (iu.imei2 IS NOT NULL AND iu.imei2 <> '' AND iu2.imei2 = iu.imei2))
                AND (
                  iu2.lifecycle_status = 'sold'
                  OR EXISTS (
                    SELECT 1 FROM sale_lines sl2
                    JOIN sales s2 ON s2.id = sl2.sale_id
                    WHERE sl2.imei_unit_id = iu2.id AND s2.status <> 'cancelled'
                  )
                )
            )) AS imei_available
       FROM products p
       JOIN product_variants pv ON pv.product_id = p.id
       WHERE LOWER(p.brand) LIKE $1 OR LOWER(p.model) LIKE $1
          OR LOWER(pv.sku) LIKE $1 OR LOWER(pv.barcode) LIKE $1
       ORDER BY p.brand, p.model
       LIMIT 30`,
      [pattern]
    );
    setResults(rows.map((row) => {
      let attributes: Record<string, string> = {};
      if (typeof row.v_attributes === 'string') {
        try { attributes = JSON.parse(row.v_attributes || '{}'); } catch { attributes = {}; }
      } else if (row.v_attributes && typeof row.v_attributes === 'object') {
        attributes = row.v_attributes;
      }
      return {
        product: {
          id: row.p_id, brand: row.p_brand ?? '', family: row.p_family ?? '',
          model: row.p_model ?? '', category: row.p_category ?? '',
          image_url: row.p_image_url ?? null, is_serialized: Boolean(row.p_is_serialized),
          created_at: row.p_created_at, updated_at: row.p_updated_at,
        },
        variant: {
          id: row.v_id, product_id: row.v_product_id, sku: row.v_sku ?? '',
          barcode: row.v_barcode ?? '', attributes,
          purchase_price: Number(row.v_purchase_price ?? 0),
          sale_price: Number(row.v_sale_price ?? 0),
          wholesale_price: Number(row.v_wholesale_price ?? 0),
          currency_code: row.v_currency_code || 'USD',
          min_stock: Number(row.v_min_stock ?? 0), max_stock: Number(row.v_max_stock ?? 0),
          created_at: row.v_created_at, updated_at: row.v_updated_at,
        },
        stock_qty: Number(row.stock_qty ?? 0),
        imei_available: Number(row.imei_available ?? 0),
      };
    }));
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => doSearch(searchQuery), 200);
    return () => clearTimeout(timer);
  }, [searchQuery, doSearch]);

  const findAvailableImeiForVariant = async (variantId: string): Promise<ImeiUnit | null> => {
    const inCartIds = new Set(
      cart.items.filter((item) => item.imeiUnitId).map((item) => item.imeiUnitId as string)
    );
    const candidates = await query<ImeiUnit>(
      `SELECT iu.*
       FROM imei_units iu
       WHERE iu.variant_id = $1
         AND iu.lifecycle_status = 'in_stock'
         AND NOT EXISTS (
           SELECT 1 FROM sale_lines sl
           JOIN sales s ON s.id = sl.sale_id
           WHERE sl.imei_unit_id = iu.id AND s.status <> 'cancelled'
         )
         AND NOT EXISTS (
           SELECT 1 FROM imei_units iu2
           WHERE iu2.id <> iu.id
             AND (iu2.imei1 = iu.imei1 OR (iu.imei2 IS NOT NULL AND iu.imei2 <> '' AND iu2.imei2 = iu.imei2))
             AND (
               iu2.lifecycle_status = 'sold'
               OR EXISTS (
                 SELECT 1 FROM sale_lines sl2
                 JOIN sales s2 ON s2.id = sl2.sale_id
                 WHERE sl2.imei_unit_id = iu2.id AND s2.status <> 'cancelled'
               )
             )
         )
       ORDER BY iu.received_at ASC`,
      [variantId]
    );
    return candidates.find((unit) => !inCartIds.has(unit.id)) ?? null;
  };

  const handleBarcodeSearch = async (scannedValue?: string) => {
    const code = (scannedValue ?? searchQuery).trim();
    if (!code) return;
    setError(''); setUnknownBarcode('');

    // Vérifier d'abord si le code scanné correspond à un IMEI connu (sold ou non disponible prioritaire),
    // avant tout repli vers le code-barres modèle.
    const existingImei = await findExistingImei(code);
    if (existingImei) {
      const productLabel = [existingImei.brand, existingImei.model].filter(Boolean).join(' ').trim() || 'Appareil enregistré';
      const ticketPart = existingImei.ticket_number ? ` · ticket ${existingImei.ticket_number}` : '';
      if (existingImei.lifecycle_status !== 'in_stock') {
        setSearchQuery('');
        setScanMode(false);
        setError(
          existingImei.lifecycle_status === 'sold'
            ? `Téléphone déjà vendu : ${productLabel} (IMEI ${existingImei.imei1}${ticketPart}). Il ne peut plus être vendu ni enregistré à nouveau.`
            : `Cet IMEI (${existingImei.imei1} · ${productLabel}) n’est pas disponible en stock (statut : ${lifecycleLabel(existingImei.lifecycle_status)}).`
        );
        return;
      }

      const product = existingImei.product_id
        ? await queryOne<Product>('SELECT * FROM products WHERE id = $1', [existingImei.product_id])
        : null;
      const variant = await queryOne<ProductVariant>('SELECT * FROM product_variants WHERE id = $1', [existingImei.variant_id]);
      if (product && variant) {
        const added = cart.addItem(product, variant, existingImei.id, existingImei.imei1);
        if (!added.ok) setError(added.message || 'Ajout impossible.');
        setSearchQuery('');
        setScanMode(false);
        return;
      }
    }

    const barcodeMatch = await queryOne<{ p_id: string; pv_id: string; stock_qty: number }>(
      `SELECT pv.product_id as p_id, pv.id as pv_id,
              COALESCE((SELECT SUM(CASE WHEN sm.direction = 'in' THEN sm.quantity ELSE -sm.quantity END)
                        FROM stock_movements sm WHERE sm.variant_id = pv.id), 0) AS stock_qty
       FROM product_variants pv WHERE pv.barcode = $1 OR pv.sku = $1 LIMIT 1`,
      [code]
    );
    if (barcodeMatch) {
      const product = await queryOne<Product>('SELECT * FROM products WHERE id = $1', [barcodeMatch.p_id]);
      const variant = await queryOne<ProductVariant>('SELECT * FROM product_variants WHERE id = $1', [barcodeMatch.pv_id]);
      if (product && variant) {
        if (product.is_serialized) {
          const imei = await findAvailableImeiForVariant(variant.id);
          if (imei) {
            const added = cart.addItem(product, variant, imei.id, imei.imei1);
            if (!added.ok) setError(added.message || 'Ajout impossible.');
          } else {
            setError('Aucun autre IMEI disponible en stock pour ce modèle');
          }
        } else {
          const available = Math.max(0, Number(barcodeMatch.stock_qty ?? 0));
          const alreadyInCart = cart.items.filter(item => item.variant.id === variant.id && !item.isSerialized).reduce((sum, item) => sum + item.quantity, 0);
          if (alreadyInCart + 1 > available) {
            setError(available <= 0 ? 'Stock épuisé pour ce produit.' : `Stock insuffisant : ${available} unité(s) disponible(s), ${alreadyInCart} déjà dans le panier.`);
            setSearchQuery('');
            setScanMode(false);
            return;
          }
          const added = cart.addItem(product, variant);
          if (!added.ok) setError(added.message || 'Ajout impossible.');
        }
        setSearchQuery('');
        setScanMode(false);
        return;
      }
    }

    setSearchQuery(code);
    setUnknownBarcode(code);
    setError('Produit introuvable');
  };

  const handleAddProduct = async (result: SearchResult) => {
    setError('');
    if (result.product.is_serialized) {
      const imei = await findAvailableImeiForVariant(result.variant.id);
      if (!imei) {
        setError(`Aucun autre IMEI disponible en stock pour ${result.product.brand} ${result.product.model}`);
        return;
      }
      const added = cart.addItem(result.product, result.variant, imei.id, imei.imei1);
      if (!added.ok) setError(added.message || 'Ajout impossible.');
    } else {
      const added = cart.addItem(result.product, result.variant);
      if (!added.ok) setError(added.message || 'Ajout impossible.');
    }
  };

  const handleCheckout = async () => {
    if (checkingOut) return;
    setCheckoutError('');
    if (!user || !store) { setCheckoutError('Session expirée : reconnecte-toi puis réessaie.'); return; }
    if (cart.items.length === 0) { setCheckoutError('Le panier est vide.'); return; }
    setCheckingOut(true);
    try {
      // Vérifie qu'aucun téléphone sérialisé du panier n'a déjà été vendu (sync temps réel ou double scan).
      for (const item of cart.items) {
        if (!item.imeiUnitId) continue;
        const unit = await queryOne<{ lifecycle_status: string; imei1: string; imei2: string | null }>(
          'SELECT lifecycle_status, imei1, imei2 FROM imei_units WHERE id = $1',
          [item.imeiUnitId]
        );
        if (!unit) {
          setCheckoutError(`L’IMEI ${item.imei1 || item.product.model} est introuvable en base. Retire-le du panier.`);
          return;
        }
        const activeSale = await findSoldSaleForImei({ imeiUnitId: item.imeiUnitId, imei1: unit.imei1, imei2: unit.imei2 });
        if (unit.lifecycle_status !== 'in_stock' || activeSale) {
          const ticketPart = activeSale?.ticket_number ? ` (ticket ${activeSale.ticket_number})` : '';
          setCheckoutError(`Téléphone déjà vendu : ${item.product.brand} ${item.product.model} · IMEI ${unit.imei1}${ticketPart}. Retire-le du panier avant d’encaisser.`);
          return;
        }
      }

      // Source de vérité = base locale, pas uniquement l'état potentiellement périmé du contexte.
      let activeCashSession = cashSession;
      try {
        const currentOpenSession = await getSharedOpenSession(store?.id ?? null); // caisse commune
        setCashSession(currentOpenSession ?? null);
        activeCashSession = currentOpenSession ?? null;
      } catch (e) {
        console.error('Vérification de la caisse impossible', e);
      }
      if (!activeCashSession) {
        setCheckoutError('Aucune caisse ouverte. Ouvre une session de caisse avant d’encaisser.');
        return;
      }
      activeSessionId.current = activeCashSession.id;
      setError('');
      setShowPayment(true);
    } catch (e) {
      setCheckoutError(e instanceof Error ? e.message : 'Impossible d’ouvrir l’encaissement.');
    } finally {
      setCheckingOut(false);
    }
  };

  if (!user || !store) return null;

  return (
    <div className="flex flex-col lg:flex-row gap-4 lg:h-[calc(100vh-8.25rem)]">
      {/* Zone recherche & catalogue */}
      <div className="flex-1 flex flex-col min-h-[45vh] lg:min-h-0">
        <div className="mb-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleBarcodeSearch()}
              placeholder="Rechercher produit, SKU, code-barres ou scanner IMEI…"
              className="input h-11 pl-10 pr-12 text-sm"
              autoFocus
            />
            <button
              type="button"
              onClick={() => { setScanMode(true); setError(''); setUnknownBarcode(''); }}
              title="Scanner code-barres / IMEI"
              aria-label="Scanner code-barres ou IMEI"
              className={`absolute right-2 top-1/2 -translate-y-1/2 grid h-8 w-8 place-items-center rounded-lg transition-colors ${scanMode ? 'bg-primary-100 text-primary-700' : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'}`}
            >
              <Scan className="w-4 h-4" />
            </button>
          </div>
          {error && <p className="text-red-600 text-xs font-medium mt-2 animate-fade-in" role="alert">{error}</p>}
          {unknownBarcode && (
            <div className="mt-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs">
              <p className="font-bold text-amber-900">Produit introuvable · <span className="font-mono">{unknownBarcode}</span></p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className="btn-secondary btn-sm" onClick={() => { setUnknownBarcode(''); setScanMode(true); }}>Scanner à nouveau</button>
                <button type="button" className="btn-primary btn-sm" onClick={() => navigate('/stock', { state: { scannedBarcode: unknownBarcode, openCreateProduct: true } })}>Créer dans le stock</button>
              </div>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto pr-0.5">
          {results.length > 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {results.map((r) => {
                const stock = r.product.is_serialized ? r.imei_available : r.stock_qty;
                return (
                  <button
                    key={r.variant.id}
                    type="button"
                    onClick={() => handleAddProduct(r)}
                    className="card p-3.5 flex flex-col justify-between text-left"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-1.5 mb-1.5">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-primary-600 truncate">{r.product.brand}</span>
                        <span className={stock > 0 ? 'badge-success' : 'badge-error'}>
                          {stock > 0 ? `${stock} dispo` : 'Rupture'}
                        </span>
                      </div>
                      <p className="font-display text-sm font-bold text-slate-900 leading-snug line-clamp-2">
                        {r.product.model}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate mt-0.5">
                        {r.variant.attributes && typeof r.variant.attributes === 'object'
                          ? Object.entries(r.variant.attributes as Record<string, string>).map(([, v]) => v).join(' · ')
                          : ''}
                      </p>
                    </div>
                    <p className="font-display text-base font-bold text-slate-900 mt-2.5 tabular-nums">
                      {formatCurrency(r.variant.sale_price, r.variant.currency_code || store?.currency || 'USD', (r.variant.currency_code || store?.currency || 'USD') === 'CDF' ? 0 : (store?.currency_decimals ?? 2))}
                    </p>
                  </button>
                );
              })}
            </div>
          ) : (
            !searchQuery && (
              <div className="card flex flex-col items-center justify-center h-full min-h-[240px] border-dashed text-slate-400 p-6 text-center">
                <div className="mb-3 grid h-12 w-12 place-items-center rounded-xl bg-slate-100 text-slate-400">
                  <ShoppingCart className="w-6 h-6" />
                </div>
                <p className="font-display text-sm font-semibold text-slate-700">Prêt pour l’encaissement</p>
                <p className="text-xs text-slate-500 mt-1 max-w-xs">Tapez un modèle, un SKU ou scannez un code-barres / IMEI pour ajouter un article.</p>
              </div>
            )
          )}
        </div>
      </div>

      {/* Panier fixe droit */}
      <aside className="card w-full lg:w-[23rem] xl:w-[25rem] flex flex-col overflow-hidden h-[58vh] min-h-[340px] lg:h-auto lg:max-h-full lg:min-h-0 shrink-0">
        <div className="p-3.5 border-b border-slate-200 space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
              <ShoppingCart className="w-4 h-4 text-primary-600" />
              <span>Panier</span>
              <span className="badge-slate">{cart.items.length}</span>
            </h2>
            {cart.items.length > 0 && (
              <button type="button" onClick={() => cart.clear()} className="text-xs font-semibold text-slate-400 hover:text-red-600">
                Vider
              </button>
            )}
          </div>
          {cart.customerId ? (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2" aria-live="polite">
              <UserCheck className="h-4 w-4 shrink-0 text-emerald-700" />
              <button type="button" onClick={() => setShowCustomerPicker(true)} className="min-w-0 flex-1 text-left" aria-label="Changer le client">
                <p className="truncate text-xs font-bold text-slate-900">{cart.customerName}</p>
                <p className="flex items-center gap-1 truncate text-[11px] text-slate-500">
                  <Phone className="h-3 w-3 shrink-0" />{cart.customerPhone || 'Sans numéro'}
                </p>
                {(cart.customerDebts.length > 0 || cart.customerBalance > 0) && (
                  <p className="text-[11px] font-semibold text-amber-700">
                    Solde dû :{' '}
                    {cart.customerDebts.length > 0
                      ? cart.customerDebts.map((d) => formatCurrency(d.balance, d.currency_code, d.currency_code === 'CDF' ? 0 : 2)).join(' · ')
                      : formatCurrency(cart.customerBalance, currency, decimals)}
                  </p>
                )}
              </button>
              <button type="button" onClick={() => cart.setCustomer(null, '')} className="grid h-7 w-7 shrink-0 place-items-center rounded-md hover:bg-white/60" aria-label="Retirer le client du panier">
                <X className="h-3.5 w-3.5 text-slate-500" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowCustomerPicker(true)}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              <User className="w-3.5 h-3.5 text-slate-400" />
              <span>Client de passage · Appuyer pour associer</span>
            </button>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 space-y-2">
          {cart.items.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-slate-400 py-8">
              <Tag className="w-8 h-8 mb-2 opacity-35" />
              <p className="text-xs font-medium">Aucun article dans le panier</p>
            </div>
          ) : (
            cart.items.map((item) => (
              <div key={item.key} className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-bold text-slate-900 whitespace-normal break-words leading-snug">
                      {item.product.brand} {item.product.model}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500 whitespace-normal break-all mt-0.5">
                      {item.imei1 ? `IMEI ${item.imei1}` : `SKU ${item.variant.sku || '—'}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => cart.removeItem(item.key)}
                    aria-label="Retirer l'article"
                    className="text-slate-400 hover:text-red-600 p-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2 mt-2">
                  {!item.isSerialized ? (
                    <div className="inline-flex items-center rounded-md border border-slate-200 bg-white">
                      <button
                        type="button"
                        onClick={() => cart.updateQuantity(item.key, item.quantity - 1)}
                        className="h-7 w-7 flex items-center justify-center text-slate-500 hover:bg-slate-100"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="w-7 text-center text-xs font-bold tabular-nums">{item.quantity}</span>
                      <button
                        type="button"
                        onClick={() => cart.updateQuantity(item.key, item.quantity + 1)}
                        className="h-7 w-7 flex items-center justify-center text-slate-500 hover:bg-slate-100"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  ) : (
                    <span className="badge-primary">Unité IMEI</span>
                  )}
                  <div className="text-right">
                    {item.variant.wholesale_price > 0 && (
                      <button type="button" onClick={() => cart.applyWholesalePrice(item.key)} className="text-[11px] font-semibold text-primary-600 hover:underline block ml-auto mb-0.5">
                        Gros : {formatCurrency(item.variant.wholesale_price, currency, decimals)}
                      </button>
                    )}
                    <div className="flex items-center justify-end gap-1">
                      <input
                        type="number"
                        value={item.unitPrice}
                        onChange={(e) => cart.updatePrice(item.key, parseFloat(e.target.value) || 0)}
                        className="w-20 text-right text-xs font-semibold border border-slate-200 bg-white rounded-md px-1.5 py-1 tabular-nums"
                      />
                      <span className="text-[11px] font-medium text-slate-400">{currency}</span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center justify-between mt-2 pt-1.5 border-t border-slate-200/70">
                  <span className="text-xs font-bold text-slate-900 tabular-nums">
                    {formatCurrency(item.unitPrice * item.quantity - item.discount, currency, decimals)}
                  </span>
                  <input
                    type="number"
                    placeholder="Remise"
                    value={item.discount || ''}
                    onChange={(e) => cart.updateItemDiscount(item.key, parseFloat(e.target.value) || 0)}
                    className="w-20 text-right text-[11px] border border-slate-200 bg-white rounded-md px-1.5 py-0.5 tabular-nums"
                  />
                </div>
              </div>
            ))
          )}
        </div>

        <div className="shrink-0 p-3.5 border-t border-slate-200 space-y-2 bg-white">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-500">Sous-total</span>
            <span className="font-semibold text-slate-800 tabular-nums">{formatCurrency(cart.getSubtotal(), currency, decimals)}</span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-500">Remise globale</span>
            <input
              type="number"
              value={cart.globalDiscount || ''}
              onChange={(e) => cart.setGlobalDiscount(parseFloat(e.target.value) || 0)}
              placeholder="0"
              className="w-24 text-right text-xs border border-slate-200 rounded-md px-2 py-1 tabular-nums"
            />
          </div>
          {store.tax_enabled && store.tax_rate > 0 && (
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500">TVA ({store.tax_rate}%)</span>
              <span className="font-semibold text-slate-800 tabular-nums">
                {formatCurrency(cart.getTotal() * store.tax_rate / 100, currency, decimals)}
              </span>
            </div>
          )}
          <div className="flex items-baseline justify-between pt-2 border-t border-slate-200">
            <span className="font-display text-sm font-bold text-slate-900">Total à encaisser</span>
            <span className="font-display text-xl font-bold text-primary-700 tabular-nums">
              {formatCurrency(
                store.tax_enabled ? cart.getTotal() * (1 + store.tax_rate / 100) : cart.getTotal(),
                currency,
                decimals
              )}
            </span>
          </div>
          {checkoutError && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-700" role="alert">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <p>{checkoutError}</p>
                {checkoutError.startsWith('Aucune caisse') && (
                  <button type="button" onClick={() => navigate('/cash')} className="mt-1.5 inline-flex items-center gap-1 font-bold underline">
                    <Wallet className="h-3.5 w-3.5" /> Ouvrir la caisse
                  </button>
                )}
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => { void handleCheckout(); }}
            disabled={cart.items.length === 0 || checkingOut}
            className="btn-primary w-full py-2.5 text-sm"
          >
            <Check className="w-4 h-4" />
            {checkingOut ? 'Vérification…' : 'Encaisser'}
          </button>
        </div>
      </aside>

      {showPayment && (
        <PaymentModal
          error={paymentError}
          onClose={() => { setShowPayment(false); setPaymentError(''); }}
          saleRate={saleRate}
          exchangeRate={exchangeRate}
          onComplete={async ({ payments, changeCurrency, changeAmount }) => {
            if (saleInFlight.current) return;
            if (!activeSessionId.current && !cashSession?.id) { setPaymentError('Aucune caisse ouverte. Ferme cette fenêtre puis ouvre la caisse.'); return; }
            saleInFlight.current = true;
            setLoading(true);
            setError('');
            setPaymentError('');
            try {
              const discountAmount = cart.globalDiscount + cart.items.reduce((sum, item) => sum + item.discount, 0);
              // Pourcentage calculé sur le montant brut (avant remises), comme le fait le service.
              const grossAmount = cart.items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
              const discountPercent = grossAmount > 0 ? (discountAmount / grossAmount) * 100 : 0;
              let discountApprovalId: string | null = null;
              if (discountPercent > maxDisc + 0.0001) {
                const managerPin = window.prompt(`Remise de ${discountPercent.toFixed(1)} % supérieure à votre limite de ${maxDisc} %. Saisis le PIN d’un autre gérant/propriétaire pour autoriser cette remise :`);
                if (!managerPin) throw new Error('Remise annulée : validation du gérant requise.');
                const approval = await approveSensitiveAction({ storeId: store.id, action: 'sale_discount', requesterId: user.id, managerPin, reason: `Remise ${discountPercent.toFixed(2)} % sur panier de ${cart.getSubtotal()}` });
                discountApprovalId = approval.id;
              }
              const taxAmount = store.tax_enabled
                ? cart.getTotal() * store.tax_rate / 100
                : 0;
              const sale = await completeSale(
                {
                  items: cart.items.map((i) => ({
                    variant_id: i.variant.id,
                    imei_unit_id: i.imeiUnitId,
                    product_name: `${i.product.brand} ${i.product.model}`,
                    quantity: i.quantity,
                    unit_price: i.unitPrice,
                    unit_cost: i.variant.purchase_price,
                    discount: i.discount,
                  })),
                  payments,
                  subtotal: cart.getSubtotal(),
                  discount: cart.globalDiscount,
                  discount_approval_id: discountApprovalId,
                  tax_amount: taxAmount,
                  total: cart.getTotal() + taxAmount,
                  customer_id: cart.customerId,
                  customer_name: cart.customerName,
                  currency_code: currency,
                  exchange_rate: saleRate || 1,
                  exchange_rate_buy: exchangeRate || 1,
                  change_currency: changeCurrency,
                  change_amount: changeAmount,
                },
                user,
                store,
                activeSessionId.current || cashSession?.id || ''
              );
              cart.clear();
              setCheckoutError('');
              setShowPayment(false);
              setShowTicket(sale.id);
            } catch (e) {
              const message = e instanceof Error ? e.message : 'Erreur lors de la vente';
              setError(message);
              setPaymentError(message);
            } finally {
              setLoading(false);
              saleInFlight.current = false;
            }
          }}
          total={store.tax_enabled ? cart.getTotal() * (1 + store.tax_rate / 100) : cart.getTotal()}
          currency={currency}
          decimals={decimals}
          loading={loading}
          dualCurrency={currency === 'USD'}
        />
      )}

      {showTicket && (
        <TicketModal saleId={showTicket} onClose={() => setShowTicket(null)} />
      )}

      {showCustomerPicker && (
        <CustomerPickerModal
          storeId={store.id}
          onSelect={(c, debts) => {
            cart.setCustomer(c?.id ?? null, c?.name ?? '', c ? { phone: c.phone, balance: c.outstanding_balance, debts, creditLimit: c.credit_limit } : undefined);
            setShowCustomerPicker(false);
          }}
          onClose={() => setShowCustomerPicker(false)}
        />
      )}
      {scanMode && <CameraScanner onDetected={(value) => { setScanMode(false); void handleBarcodeSearch(value); }} onClose={() => setScanMode(false)} />}
    </div>
  );
}

function PaymentModal({
  error,
  onClose,
  onComplete,
  total,
  currency,
  decimals,
  loading,
  saleRate,
  exchangeRate,
  dualCurrency,
}: {
  error?: string;
  onClose: () => void;
  onComplete: (result: { payments: Array<{ payment_method: SalePayment['payment_method']; amount: number; reference: string | null; currency_code: string; original_amount: number; applied_rate: number }>; changeCurrency: string; changeAmount: number }) => void | Promise<void>;
  total: number;
  currency: string;
  decimals: number;
  loading: boolean;
  saleRate: number;
  exchangeRate: number;
  dualCurrency: boolean;
}) {
  const [methods, setMethods] = useState<Array<{ payment_method: string; amount: string; reference: string; currency_code: string }>>([
    { payment_method: 'cash', amount: total.toFixed(decimals), reference: '', currency_code: currency },
  ]);
  const [changeCurrency, setChangeCurrency] = useState<'USD' | 'CDF'>('USD');
  const validRates = saleRate > 0 && exchangeRate > 0 && exchangeRate < saleRate;
  const paidTotal = methods.reduce((sum, m) => { const amount = parseFloat(m.amount) || 0; return sum + (dualCurrency && m.currency_code === 'CDF' && validRates ? amount / saleRate : amount); }, 0);
  const remaining = total - paidTotal;
  const rawOverpayment = Math.max(0, -remaining);
  const cashChange = methods.length === 1 && methods[0].payment_method === 'cash' ? (() => {
    const m = methods[0]; const amount = parseFloat(m.amount) || 0;
    if (dualCurrency && m.currency_code === 'CDF' && validRates) {
      const excessCdf = Math.max(0, amount - total * saleRate);
      return changeCurrency === 'USD' ? excessCdf / exchangeRate : excessCdf;
    }
    return changeCurrency === 'CDF' && validRates ? rawOverpayment * exchangeRate : rawOverpayment;
  })() : 0;

  const addMethod = () => {
    if (methods.length >= 4) return;
    setMethods([...methods, { payment_method: 'cash', amount: Math.max(0, remaining).toFixed(decimals), reference: '', currency_code: currency }]);
  };

  const updateMethod = (idx: number, field: 'payment_method' | 'amount' | 'reference' | 'currency_code', value: string) => {
    setMethods(methods.map((m, i) => {
      if (i !== idx) return m;
      if (field === 'currency_code' && dualCurrency && validRates) {
        const current = parseFloat(m.amount) || 0;
        const base = m.currency_code === 'CDF' ? current / saleRate : current;
        return { ...m, currency_code: value, amount: (value === 'CDF' ? base * saleRate : base).toFixed(value === 'CDF' ? 0 : decimals) };
      }
      return { ...m, [field]: value };
    }));
  };

  const removeMethod = (idx: number) => {
    setMethods(methods.filter((_, i) => i !== idx));
  };

  const handleConfirm = async () => {
    const payments = methods
      .filter((m) => parseFloat(m.amount) > 0)
      .map((m) => ({
        payment_method: m.payment_method as SalePayment['payment_method'],
        amount: dualCurrency && m.currency_code === 'CDF' && validRates ? (parseFloat(m.amount) || 0) / saleRate : (parseFloat(m.amount) || 0),
        reference: m.reference || null,
        currency_code: m.currency_code,
        original_amount: parseFloat(m.amount) || 0,
        applied_rate: dualCurrency && m.currency_code === 'CDF' && validRates ? saleRate : 1,
      }));
    if (payments.length === 0) return;
    return onComplete({ payments, changeCurrency, changeAmount: cashChange });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px] animate-fade-in" onClick={() => { if (!loading) onClose(); }}>
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl animate-scale-in" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <h2 className="font-display text-base font-bold text-slate-900">Encaissement</h2>
          <button type="button" onClick={onClose} disabled={loading} aria-label="Fermer" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div className="rounded-xl border border-primary-200/80 bg-primary-50/70 p-3.5 text-center">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-primary-700">Total à payer</p>
            <p className="mt-0.5 font-display text-2xl font-bold text-primary-800 tabular-nums">{formatCurrency(total, currency, decimals)}</p>
          </div>

          {methods.map((m, idx) => (
            <div key={idx} className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/40 p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">Paiement {idx + 1}</span>
                {methods.length > 1 && (
                  <button type="button" onClick={() => removeMethod(idx)} aria-label="Supprimer ce mode" className="rounded p-1 text-slate-400 hover:text-error-600">
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <select
                value={m.payment_method}
                onChange={(e) => updateMethod(idx, 'payment_method', e.target.value)}
                className="input"
              >
                {PAYMENT_METHODS.map((pm) => (
                  <option key={pm.value} value={pm.value}>{pm.label}</option>
                ))}
              </select>
              <div className="flex gap-2">
                {dualCurrency && (
                  <select value={m.currency_code} onChange={(e) => updateMethod(idx, 'currency_code', e.target.value)} className="input w-24 shrink-0" disabled={!validRates}>
                    <option value="USD">USD</option><option value="CDF">CDF</option>
                  </select>
                )}
                <input
                  type="number"
                  value={m.amount}
                  onChange={(e) => updateMethod(idx, 'amount', e.target.value)}
                  placeholder={`Montant ${m.currency_code}`}
                  className="input flex-1 tabular-nums"
                />
                {m.payment_method === 'airtel_money' && (
                  <input
                    type="text"
                    value={m.reference}
                    onChange={(e) => updateMethod(idx, 'reference', e.target.value)}
                    placeholder="ID transaction"
                    className="input flex-1 font-mono"
                  />
                )}
              </div>
            </div>
          ))}

          {error && <p className="rounded-xl border border-red-200 bg-red-50 p-2.5 text-sm text-red-700" role="alert">{error}</p>}
          {dualCurrency && !validRates && <p className="rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">Configure d’abord les deux taux USD/CDF dans Paramètres → Finance. Les taux doivent être positifs et le taux d’échange inférieur au taux de vente.</p>}
          {dualCurrency && (
            <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
              <label className="label">Monnaie à rendre (si trop-perçu)</label>
              <select value={changeCurrency} onChange={(e) => setChangeCurrency(e.target.value as 'USD' | 'CDF')} className="input">
                <option value="USD">USD (dollars)</option>
                <option value="CDF">CDF (francs congolais)</option>
              </select>
              <p className="text-xs text-slate-600 tabular-nums">
                Monnaie à rendre estimée : <strong className="text-slate-900">{cashChange.toLocaleString('fr-FR', { maximumFractionDigits: changeCurrency === 'CDF' ? 0 : 2 })} {changeCurrency}</strong>
                {changeCurrency === 'USD' && methods.some((m) => m.currency_code === 'CDF') ? ` — taux d’échange ${exchangeRate.toLocaleString('fr-FR')} CDF/USD` : ''}
              </p>
            </div>
          )}
          {remaining > 0 && methods.length < 4 && (
            <button type="button" onClick={addMethod} className="btn-secondary w-full">
              <Plus className="w-4 h-4" /> Ajouter un mode de paiement
            </button>
          )}

          <div className="flex items-center justify-between border-t border-slate-200 pt-3">
            <div>
              <p className="text-sm font-medium text-slate-600 tabular-nums">
                {remaining > 0
                  ? `Reste : ${formatCurrency(remaining, currency, decimals)}`
                  : remaining < 0
                  ? `Monnaie : ${formatCurrency(-remaining, currency, decimals)}`
                  : 'Tout payé'}
              </p>
            </div>
            <LoadingButton
              onClick={handleConfirm}
              loading={loading}
              loadingText="Traitement…"
              disabled={remaining > 0.01 || (remaining < -0.01 && (methods.length !== 1 || methods[0].payment_method !== 'cash')) || (dualCurrency && !validRates)}
              className="btn-primary"
            >
              Valider la vente
            </LoadingButton>
          </div>
        </div>
      </div>
    </div>
  );

}

function CustomerPickerModal({
  storeId,
  onSelect,
  onClose,
}: {
  storeId: string;
  onSelect: (customer: Customer | null, debts?: Array<{ currency_code: string; balance: number }>) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Customer[]>([]);
  const [debtsByCustomer, setDebtsByCustomer] = useState<Record<string, Array<{ currency_code: string; balance: number }>>>({});

  useEffect(() => {
    let alive = true;
    query<{ customer_id: string; currency_code: string; balance: number }>(
      `SELECT customer_id, COALESCE(currency_code, 'USD') AS currency_code,
              SUM(CASE WHEN entry_type = 'payment' THEN -amount ELSE amount END) AS balance
       FROM customer_debt_ledger
       WHERE store_id = $1
       GROUP BY customer_id, COALESCE(currency_code, 'USD')
       HAVING SUM(CASE WHEN entry_type = 'payment' THEN -amount ELSE amount END) > 0`,
      [storeId]
    ).then((debtRows) => {
      if (!alive) return;
      const grouped: Record<string, Array<{ currency_code: string; balance: number }>> = {};
      for (const row of debtRows) {
        if (!grouped[row.customer_id]) grouped[row.customer_id] = [];
        grouped[row.customer_id].push({ currency_code: row.currency_code, balance: Number(row.balance || 0) });
      }
      setDebtsByCustomer(grouped);
    }).catch(() => {});
    return () => { alive = false; };
  }, [storeId]);

  useEffect(() => {
    let alive = true;
    const timer = setTimeout(async () => {
      try {
        const needle = search.trim().toLowerCase();
        // Champ vide : on propose directement les clients récents, comme l'écran Clients.
        const rows = needle
          ? await query<Customer>(
              "SELECT * FROM customers WHERE LOWER(name) LIKE $1 OR REPLACE(phone, ' ', '') LIKE $2 ORDER BY name LIMIT 20",
              [`%${needle}%`, `%${needle.replace(/\s/g, '')}%`]
            )
          : await query<Customer>('SELECT * FROM customers ORDER BY created_at DESC LIMIT 8');
        if (alive) setResults(rows);
      } catch (e) { console.warn('Recherche client impossible', e); if (alive) setResults([]); }
    }, 150);
    return () => { alive = false; clearTimeout(timer); };
  }, [search]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px] animate-fade-in" onClick={onClose}>
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl animate-scale-in" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <h2 className="font-display text-base font-bold text-slate-900">Sélectionner un client</h2>
          <button type="button" onClick={onClose} aria-label="Fermer" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-4">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Nom ou téléphone..."
            className="input mb-3"
            autoFocus
          />
          <button
            type="button"
            onClick={() => onSelect(null)}
            className="mb-2 flex w-full items-center gap-2 rounded-xl border border-slate-200 px-3 py-2.5 text-left text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <User className="w-4 h-4 text-slate-400" />
            Client de passage (sans compte)
          </button>
          {results.length === 0 && <p className="px-3 py-3 text-center text-sm text-slate-500">{search.trim() ? 'Aucun client trouvé.' : 'Aucun client enregistré.'}</p>}
          <div className="max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
          {results.map((c) => {
            const debts = debtsByCustomer[c.id] ?? [];
            return (
              <button
                type="button"
                key={c.id}
                onClick={() => onSelect(c, debts)}
                className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-sm transition-colors hover:bg-primary-50/70"
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold text-slate-900">{c.name}</p>
                  <p className="font-mono text-xs text-slate-500">{c.phone || 'Sans numéro'}</p>
                </div>
                {debts.length > 0 && (
                  <span className="badge-warning shrink-0 tabular-nums">
                    {debts.map((d) => formatCurrency(d.balance, d.currency_code, d.currency_code === 'CDF' ? 0 : 2)).join(' · ')}
                  </span>
                )}
              </button>
            );
          })}
          </div>
        </div>
      </div>
    </div>
  );
}
