import { useState, useEffect, useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import { Search, Package, Smartphone, Plus, X, Edit2, Tag, AlertTriangle, Archive, Camera, Download } from 'lucide-react';
import { query, queryOne, generateId, now, withLocalTransaction } from '../db/localDb';
import { addAuditLog } from '../db/audit';
import { extractImeiDigits, findExistingImei, formatExistingImeiError } from '../db/imeiLookup';
import { useAuth } from '../context/AuthContext';
import { formatCurrency, lifecycleLabel, canSeeMargin, generateBarcode, generateSku } from '../lib/utils';
import type { Product, ProductVariant, ImeiUnit } from '../types';
import LoadingButton from '../components/LoadingButton';
import SoldImeiArchive from '../components/SoldImeiArchive';
import CameraScanner from '../components/CameraScanner';
import { exportStockCsv, totalsByCurrency } from '../lib/stockExport';

interface StockItem {
  product: Product;
  variant: ProductVariant;
  stock_qty: number;
  imei_count: number;
  imei_in_stock: number;
  imei_sold: number;
  /** Somme réelle des coûts d'achat des IMEI encore en stock (0 si aucun coût saisi). */
  imei_cost_in_stock: number;
}

export default function StockPage() {
  const { user, store } = useAuth();
  const location = useLocation();
  const [items, setItems] = useState<StockItem[]>([]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'phones' | 'accessories' | 'low'>('all');
  const [showAdd, setShowAdd] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [initialBarcode, setInitialBarcode] = useState('');
  const [initialImei, setInitialImei] = useState('');
  const [scanFeedback, setScanFeedback] = useState<{ type: 'error' | 'info'; message: string; imei?: string; variantId?: string; status?: string } | null>(null);
  const [showImeis, setShowImeis] = useState<string | null>(null);
  const [editingItem, setEditingItem] = useState<StockItem | null>(null);
  const [tab, setTab] = useState<'active' | 'archive'>('active');
  const [archiveSearch, setArchiveSearch] = useState('');

  const loadStock = useCallback(async () => {
    const rows = await query<{
      p_id: string; p_brand: string; p_family: string; p_model: string; p_category: string;
      p_image_url: string | null; p_is_serialized: boolean; p_created_at: string; p_updated_at: string;
      pv_id: string; pv_sku: string; pv_barcode: string; pv_attributes: string;
      pv_purchase_price: number; pv_sale_price: number; pv_wholesale_price: number; pv_currency_code: string;
      pv_min_stock: number; pv_max_stock: number; pv_created_at: string; pv_updated_at: string;
      stock_qty: number; imei_count: number; imei_in_stock: number; imei_sold: number; imei_cost_in_stock: number;
    }>(`
      SELECT p.id as p_id, p.brand as p_brand, p.family as p_family, p.model as p_model,
             p.category as p_category, p.image_url as p_image_url, p.is_serialized as p_is_serialized,
             p.created_at as p_created_at, p.updated_at as p_updated_at,
             pv.id as pv_id, pv.sku as pv_sku, pv.barcode as pv_barcode, pv.attributes as pv_attributes,
             pv.purchase_price as pv_purchase_price, pv.sale_price as pv_sale_price,
             pv.wholesale_price as pv_wholesale_price, pv.currency_code as pv_currency_code, pv.min_stock as pv_min_stock,
             pv.max_stock as pv_max_stock, pv.created_at as pv_created_at, pv.updated_at as pv_updated_at,
             COALESCE(
               (SELECT SUM(CASE WHEN direction='in' THEN quantity ELSE -quantity END)
                FROM stock_movements WHERE variant_id = pv.id), 0
             ) as stock_qty,
             (SELECT COUNT(*) FROM imei_units WHERE variant_id = pv.id) as imei_count,
             (SELECT COUNT(*) FROM imei_units WHERE variant_id = pv.id AND lifecycle_status = 'in_stock') as imei_in_stock,
             (SELECT COUNT(*) FROM imei_units WHERE variant_id = pv.id AND lifecycle_status <> 'in_stock') as imei_sold,
             COALESCE((SELECT SUM(CASE WHEN COALESCE(cost, 0) > 0 THEN cost ELSE pv.purchase_price END)
                       FROM imei_units WHERE variant_id = pv.id AND lifecycle_status = 'in_stock'), 0) as imei_cost_in_stock
      FROM products p
      JOIN product_variants pv ON pv.product_id = p.id
      ORDER BY p.brand, p.model
    `);

    const mapped: StockItem[] = rows.map((r) => ({
      product: {
        id: r.p_id, brand: r.p_brand, family: r.p_family, model: r.p_model,
        category: r.p_category, image_url: r.p_image_url, is_serialized: r.p_is_serialized,
        created_at: r.p_created_at, updated_at: r.p_updated_at,
      },
      variant: {
        id: r.pv_id, product_id: r.p_id, sku: r.pv_sku, barcode: r.pv_barcode,
        attributes: typeof r.pv_attributes === 'string' ? JSON.parse(r.pv_attributes) : r.pv_attributes,
        purchase_price: r.pv_purchase_price, sale_price: r.pv_sale_price,
        wholesale_price: r.pv_wholesale_price, currency_code: r.pv_currency_code || 'USD', min_stock: r.pv_min_stock, max_stock: r.pv_max_stock,
        created_at: r.pv_created_at, updated_at: r.pv_updated_at,
      },
      stock_qty: Number(r.stock_qty) || 0,
      imei_count: Number(r.imei_count) || 0,
      imei_in_stock: Number(r.imei_in_stock) || 0,
      imei_sold: Number(r.imei_sold) || 0,
      imei_cost_in_stock: Number(r.imei_cost_in_stock) || 0,
    }));

    setItems(mapped);
  }, []);

  useEffect(() => { loadStock(); }, [loadStock]);
  useEffect(() => {
    const state = location.state as { scannedBarcode?: string; openCreateProduct?: boolean } | null;
    if (!state?.openCreateProduct || !state.scannedBarcode) return;
    window.history.replaceState({}, document.title);
    const scanned = state.scannedBarcode.trim();
    let active = true;
    void (async () => {
      const existingImei = await findExistingImei(scanned);
      if (!active) return;
      if (existingImei) {
        setScanFeedback({
          type: 'error',
          message: formatExistingImeiError(existingImei),
          imei: existingImei.imei1,
          variantId: existingImei.variant_id,
          status: existingImei.lifecycle_status,
        });
        return;
      }
      const imeiDigits = extractImeiDigits(scanned);
      if (imeiDigits) {
        setInitialImei(imeiDigits);
        setInitialBarcode('');
      } else {
        setInitialImei('');
        setInitialBarcode(scanned);
      }
      setShowAdd(true);
    })();
    return () => { active = false; };
  }, [location.state]);

  if (!user || !store) return null;
  const showMargin = canSeeMargin(user.role);
  const currency = store.currency;

  const filtered = items.filter((item) => {
    const q = search.toLowerCase();
    const matches = !q ||
      item.product.brand.toLowerCase().includes(q) ||
      item.product.model.toLowerCase().includes(q) ||
      item.variant.sku.toLowerCase().includes(q) || item.variant.barcode.toLowerCase().includes(q);
    if (!matches) return false;
    if (filter === 'phones') return item.product.is_serialized;
    if (filter === 'accessories') return !item.product.is_serialized;
    if (filter === 'low') {
      const qty = item.product.is_serialized ? item.imei_in_stock : item.stock_qty;
      return qty <= item.variant.min_stock;
    }
    return true;
  });

  // Les valeurs sont calculées PAR DEVISE : on ne mélange jamais USD et CDF dans une même somme.
  const fmt = (v: number, cur: string) => formatCurrency(v, cur, cur === 'CDF' ? 0 : 2);
  const joinByCurrency = (totals: ReturnType<typeof totalsByCurrency>, pick: (t: { qty: number; cost: number; sale: number }) => number) =>
    Object.entries(totals).filter(([, t]) => pick(t) > 0).map(([cur, t]) => fmt(pick(t), cur)).join(' + ') || fmt(0, currency);
  const stockValueLabel = joinByCurrency(totalsByCurrency(items, currency), (t) => t.cost);
  const shownTotals = totalsByCurrency(filtered, currency);
  const shownQty = Object.values(shownTotals).reduce((n, t) => n + t.qty, 0);

  return (
    <div className="space-y-4">
      <div className="page-header">
        <div>
          <h1 className="page-title">Stock & Inventaire</h1>
          <p className="page-subtitle tabular-nums">
            {items.length} références · Valeur stock : {showMargin ? stockValueLabel : '—'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => { setScanFeedback(null); setScanOpen(true); }} className="btn-secondary"><Package className="w-4 h-4" /> Scanner un produit</button>
          <button type="button" onClick={() => { setScanFeedback(null); setInitialBarcode(''); setInitialImei(''); setShowAdd(true); }} className="btn-primary"><Plus className="w-4 h-4" /> Nouveau produit</button>
        </div>
      </div>

      {scanFeedback && (
        <div
          role={scanFeedback.type === 'error' ? 'alert' : 'status'}
          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
            scanFeedback.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-primary-200 bg-primary-50 text-primary-900'
          }`}
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <p className="font-medium leading-snug">{scanFeedback.message}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {scanFeedback.imei && scanFeedback.status && scanFeedback.status !== 'in_stock' && (
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => {
                  setArchiveSearch(scanFeedback.imei ?? '');
                  setTab('archive');
                  setScanFeedback(null);
                }}
              >
                <Archive className="h-3.5 w-3.5" /> Voir dans l’archive
              </button>
            )}
            {scanFeedback.variantId && scanFeedback.status === 'in_stock' && (
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => {
                  setShowImeis(scanFeedback.variantId ?? null);
                  setScanFeedback(null);
                }}
              >
                <Tag className="h-3.5 w-3.5" /> Voir les IMEI
              </button>
            )}
            <button
              type="button"
              onClick={() => setScanFeedback(null)}
              aria-label="Fermer le message"
              className="rounded-lg p-1 opacity-70 hover:bg-black/5 hover:opacity-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      <div className="segmented" role="tablist" aria-label="Sections du stock">
        <button type="button" role="tab" aria-selected={tab === 'active'} onClick={() => setTab('active')} className={`segmented-btn ${tab === 'active' ? 'segmented-btn-active' : ''}`}>Stock actif</button>
        <button type="button" role="tab" aria-selected={tab === 'archive'} onClick={() => setTab('archive')} className={`segmented-btn inline-flex items-center gap-1.5 ${tab === 'archive' ? 'segmented-btn-active' : ''}`}><Archive className="h-3.5 w-3.5" /> Archive vendus (IMEI)</button>
      </div>

      {tab === 'archive' ? <SoldImeiArchive key={archiveSearch} initialSearch={archiveSearch} /> : (<>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher produit, SKU ou code-barres..."
            className="input pl-9"
          />
        </div>
        <div className="segmented" role="tablist" aria-label="Filtrer le stock">
          <button type="button" role="tab" aria-selected={filter === 'all'} onClick={() => setFilter('all')} className={`segmented-btn ${filter === 'all' ? 'segmented-btn-active' : ''}`}>Tous</button>
          <button type="button" role="tab" aria-selected={filter === 'phones'} onClick={() => setFilter('phones')} className={`segmented-btn ${filter === 'phones' ? 'segmented-btn-active' : ''}`}>Téléphones</button>
          <button type="button" role="tab" aria-selected={filter === 'accessories'} onClick={() => setFilter('accessories')} className={`segmented-btn ${filter === 'accessories' ? 'segmented-btn-active' : ''}`}>Accessoires</button>
          <button type="button" role="tab" aria-selected={filter === 'low'} onClick={() => setFilter('low')} className={`segmented-btn inline-flex items-center gap-1.5 ${filter === 'low' ? '!bg-error-600 !text-white shadow-sm' : ''}`}>
            <AlertTriangle className="h-3.5 w-3.5" /> Stock bas
          </button>
        </div>
      </div>

      <div className="card flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm" role="status" aria-label="Totaux de l’affichage en cours">
        <p className="text-slate-600 tabular-nums">
          <strong className="text-slate-900">{filtered.length}</strong> référence{filtered.length > 1 ? 's' : ''} · <strong className="text-slate-900">{shownQty}</strong> en stock
          {showMargin && <> · Achat : <strong className="text-slate-900">{joinByCurrency(shownTotals, (t) => t.cost)}</strong> · Vente potentielle : <strong className="text-primary-700">{joinByCurrency(shownTotals, (t) => t.sale)}</strong></>}
        </p>
        <button type="button" className="btn-secondary btn-sm" disabled={filtered.length === 0} onClick={() => exportStockCsv(filtered, { fallbackCurrency: currency, includeCosts: showMargin })}><Download className="w-3.5 h-3.5" /> Exporter CSV</button>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr>
              <th className="px-4 py-2.5 text-left">Produit</th>
              <th className="px-4 py-2.5 text-left">SKU</th>
              <th className="px-4 py-2.5 text-right">Stock</th>
              {showMargin && <th className="px-4 py-2.5 text-right">PA</th>}
              <th className="px-4 py-2.5 text-right">PV</th>
              <th className="px-4 py-2.5 text-center">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((item) => {
              const qty = item.product.is_serialized ? item.imei_in_stock : item.stock_qty;
              const isLow = qty <= item.variant.min_stock;
              return (
                <tr key={item.variant.id}>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2.5">
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-500">
                        {item.product.is_serialized ? <Smartphone className="w-4 h-4" /> : <Package className="w-4 h-4" />}
                      </span>
                      <div>
                        <p className="font-semibold text-slate-900">{item.product.brand} {item.product.model}</p>
                        <p className="text-xs text-slate-400">
                          {item.variant.attributes && typeof item.variant.attributes === 'object'
                            ? Object.entries(item.variant.attributes as Record<string, string>).map(([, v]) => v).join(' · ')
                            : item.product.category}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-500">{item.variant.sku}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    <span className={isLow ? 'font-bold text-error-600' : 'font-semibold text-slate-800'}>
                      {qty}
                    </span>
                    {item.product.is_serialized && item.imei_in_stock === 0 && item.imei_sold > 0 && (
                      <button
                        type="button"
                        onClick={() => { setArchiveSearch(`${item.product.brand} ${item.product.model}`); setTab('archive'); }}
                        className="badge-slate ml-2 hover:border-slate-300"
                        title="Épuisé : les unités vendues restent tracées dans l'archive"
                      >
                        <Archive className="h-3 w-3" /> Épuisé · {item.imei_sold}
                      </button>
                    )}
                    {item.product.is_serialized && item.imei_in_stock > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowImeis(item.variant.id)}
                        className="ml-2 text-xs font-semibold text-primary-600 hover:underline"
                      >
                        Voir IMEI
                      </button>
                    )}
                  </td>
                  {showMargin && (
                    <td className="px-4 py-2.5 text-right text-slate-600 tabular-nums">
                      {formatCurrency(item.variant.purchase_price, item.variant.currency_code || currency, (item.variant.currency_code || currency) === 'CDF' ? 0 : 2)}
                    </td>
                  )}
                  <td className="px-4 py-2.5 text-right font-semibold text-slate-900 tabular-nums">
                    {formatCurrency(item.variant.sale_price, item.variant.currency_code || currency, (item.variant.currency_code || currency) === 'CDF' ? 0 : 2)}
                  </td>
                  <td className="px-4 py-2.5 text-center">
                    <div className="flex justify-center gap-1">
                      <button type="button" title="Modifier les prix, le code commercial ou ajouter un IMEI" onClick={() => setEditingItem(item)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-primary-600">
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button type="button" title="Voir les IMEI / unités" onClick={() => setShowImeis(item.variant.id)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-primary-600">
                        <Tag className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {filtered.length === 0 && (
          <div className="p-10 text-center text-sm text-slate-400">Aucun produit trouvé</div>
        )}
      </div>
      </>)}

      {showAdd && (
        <AddProductModal
          initialBarcode={initialBarcode}
          initialImei={initialImei}
          onClose={() => { setShowAdd(false); setInitialBarcode(''); setInitialImei(''); }}
          onSaved={() => { setShowAdd(false); setInitialBarcode(''); setInitialImei(''); loadStock(); }}
        />
      )}

      {editingItem && (
        <EditProductPricesModal item={editingItem} onClose={() => setEditingItem(null)} onSaved={() => { setEditingItem(null); loadStock(); }} />
      )}

      {showImeis && (
        <ImeiListModal
          variantId={showImeis}
          onClose={() => setShowImeis(null)}
        />
      )}
      {scanOpen && (
        <CameraScanner
          onDetected={async (rawCode) => {
            const code = rawCode.trim();
            setScanOpen(false);
            setScanFeedback(null);
            if (!code) return;

            const existingImei = await findExistingImei(code);
            if (existingImei) {
              setScanFeedback({
                type: 'error',
                message: formatExistingImeiError(existingImei),
                imei: existingImei.imei1,
                variantId: existingImei.variant_id,
                status: existingImei.lifecycle_status,
              });
              return;
            }

            const found = await queryOne<{ id: string }>(
              'SELECT id FROM product_variants WHERE barcode = $1 OR sku = $1 LIMIT 1',
              [code]
            );
            if (found) {
              setTab('active');
              setSearch(code);
              setScanFeedback({
                type: 'info',
                message: `Produit trouvé dans le catalogue pour le code « ${code} ».`,
                variantId: found.id,
              });
              return;
            }

            const imeiDigits = extractImeiDigits(code);
            if (imeiDigits) {
              setInitialImei(imeiDigits);
              setInitialBarcode('');
            } else {
              setInitialImei('');
              setInitialBarcode(code);
            }
            setShowAdd(true);
          }}
          onClose={() => setScanOpen(false)}
        />
      )}
    </div>
  );
}

function AddProductModal({ onClose, onSaved, initialBarcode = '', initialImei = '' }: { onClose: () => void; onSaved: () => void; initialBarcode?: string; initialImei?: string }) {
  const { user, store } = useAuth();
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [category, setCategory] = useState('telephone');
  const [isSerialized, setIsSerialized] = useState(true);
  const [color, setColor] = useState('');
  const [capacity, setCapacity] = useState('');
  const [purchasePrice, setPurchasePrice] = useState('');
  const [salePrice, setSalePrice] = useState('');
  const [wholesalePrice, setWholesalePrice] = useState('');
  const [initialQuantity, setInitialQuantity] = useState('1');
  const [priceCurrency, setPriceCurrency] = useState<'USD' | 'CDF'>((store?.currency === 'CDF' ? 'CDF' : 'USD'));
  const [imei, setImei] = useState(initialImei);
  const [imei2, setImei2] = useState('');
  const [barcode, setBarcode] = useState(initialBarcode);
  const [scanField, setScanField] = useState<'barcode' | 'imei' | 'imei2' | null>(null);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => { setBarcode(initialBarcode); }, [initialBarcode]);
  useEffect(() => { setImei(initialImei); }, [initialImei]);

  useEffect(() => {
    if (!isSerialized) return;
    const c1 = imei.trim();
    const c2 = imei2.trim();
    const target = c1.length === 15 ? c1 : c2.length === 15 ? c2 : '';
    if (!target) return;
    let active = true;
    void (async () => {
      const existing = (c1.length === 15 ? await findExistingImei(c1) : null)
        || (c2.length === 15 ? await findExistingImei(c2) : null);
      if (active && existing) setFormError(formatExistingImeiError(existing));
    })();
    return () => { active = false; };
  }, [isSerialized, imei, imei2]);

  if (!user || !store) return null;

  const handleScanDetected = async (value: string) => {
    const field = scanField;
    setScanField(null);
    if (!field) return;
    setFormError('');

    const existing = await findExistingImei(value);
    if (existing) {
      setFormError(formatExistingImeiError(existing));
      return;
    }

    if (field === 'barcode') {
      const clean = value.trim();
      const duplicate = clean ? await queryOne<{ id: string }>('SELECT id FROM product_variants WHERE barcode = $1 LIMIT 1', [clean]) : null;
      if (duplicate) {
        setFormError('Ce code-barres est déjà associé à un autre produit du catalogue.');
        return;
      }
      setBarcode(clean);
      return;
    }

    const digits = value.replace(/\D/g, '').slice(0, 15);
    if (!/^\d{15}$/.test(digits)) {
      setFormError('Le code scanné n’est pas un IMEI valide à 15 chiffres.');
      return;
    }
    if (field === 'imei') setImei(digits);
    else setImei2(digits);
  };

  const handleSave = async () => {
    setFormError('');
    if (!brand.trim() || !model.trim()) { setFormError('La marque et le modèle sont obligatoires.'); return; }
    if (saving) return;
    setSaving(true);
    try {
      const cleanBarcode = barcode.trim();
      if (cleanBarcode) {
        const duplicate = await queryOne<{ id: string }>('SELECT id FROM product_variants WHERE barcode = $1 LIMIT 1', [cleanBarcode]);
        if (duplicate) { setFormError('Ce code-barres est déjà associé à un produit.'); return; }
        const barcodeAsImei = await findExistingImei(cleanBarcode);
        if (barcodeAsImei) { setFormError(formatExistingImeiError(barcodeAsImei)); return; }
      }

      const cleanImei = imei.trim();
      const cleanImei2 = imei2.trim();
      if (isSerialized && (cleanImei || cleanImei2)) {
        if (cleanImei && !/^\d{15}$/.test(cleanImei)) { setFormError('L’IMEI 1 doit contenir exactement 15 chiffres.'); return; }
        if (cleanImei2 && !/^\d{15}$/.test(cleanImei2)) { setFormError('L’IMEI 2 doit contenir exactement 15 chiffres.'); return; }
        if (cleanImei2 && !cleanImei) { setFormError('Pour enregistrer un IMEI 2, renseigne aussi l’IMEI 1.'); return; }
        if (cleanImei && cleanImei === cleanImei2) { setFormError('IMEI 1 et IMEI 2 doivent être différents.'); return; }
        const existing1 = cleanImei ? await findExistingImei(cleanImei) : null;
        if (existing1) { setFormError(formatExistingImeiError(existing1)); return; }
        const existing2 = cleanImei2 ? await findExistingImei(cleanImei2) : null;
        if (existing2) { setFormError(formatExistingImeiError(existing2)); return; }
      }

      const productId = generateId();
      const attrs: Record<string, string> = {};
      if (color) attrs['Couleur'] = color;
      if (capacity) attrs['Capacité'] = capacity;
      if (isSerialized) attrs['État'] = 'Neuf';
      else attrs['Qualité'] = 'Original';

      const variantId = generateId();
      const sku = generateSku(brand, model, Object.values(attrs).join('-'));
      const productBarcode = cleanBarcode || generateBarcode();

      await withLocalTransaction(async (tx) => {
        if (isSerialized && cleanImei) {
          const clash = await tx.queryOne<{ id: string }>(
            'SELECT id FROM imei_units WHERE imei1 IN ($1, $2) OR imei2 IN ($1, $2) LIMIT 1',
            [cleanImei, cleanImei2 || '__none__']
          );
          if (clash) throw new Error('Cet IMEI existe déjà en stock ou dans l’archive des articles vendus.');
        }

        await tx.execute(
          `INSERT INTO products (id, brand, family, model, category, is_serialized, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [productId, brand, category, model, category, isSerialized, now(), now()]
        );

        await tx.execute(
          `INSERT INTO product_variants (id, product_id, sku, barcode, attributes, purchase_price, sale_price, wholesale_price, currency_code, min_stock, max_stock, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 5, 100, $10, $11)`,
          [variantId, productId, sku, productBarcode, JSON.stringify(attrs),
           parseFloat(purchasePrice) || 0, parseFloat(salePrice) || 0, parseFloat(wholesalePrice) || 0, priceCurrency, now(), now()]
        );

        if (isSerialized && cleanImei) {
          const imeiId = generateId();
          await tx.execute(
            `INSERT INTO imei_units (id, variant_id, imei1, imei2, lifecycle_status, cost, grade, received_at)
             VALUES ($1, $2, $3, $4, 'in_stock', $5, 'new', $6)`,
            [imeiId, variantId, cleanImei, cleanImei2 || null, parseFloat(purchasePrice) || 0, now()]
          );
          await tx.execute(
            `INSERT INTO stock_movements (id, variant_id, imei_unit_id, movement_type, direction, quantity, unit_cost, reference_type, user_id, reason, created_at)
             VALUES ($1, $2, $3, 'purchase', 'in', 1, $4, 'manual_entry', $5, 'Entrée manuelle', $6)`,
            [generateId(), variantId, imeiId, parseFloat(purchasePrice) || 0, user.id, now()]
          );
        } else if (!isSerialized) {
          await tx.execute(
            `INSERT INTO stock_movements (id, variant_id, movement_type, direction, quantity, unit_cost, reference_type, user_id, reason, created_at)
             VALUES ($1, $2, 'purchase', 'in', $3, $4, 'manual_entry', $5, 'Stock initial', $6)`,
            [generateId(), variantId, Math.max(0, Math.floor(Number(initialQuantity) || 0)), parseFloat(purchasePrice) || 0, user.id, now()]
          );
        }

        await addAuditLog(user, 'product', 'create', null, { brand, model, sku, barcode: productBarcode }, tx);
      });
      onSaved();
    } catch (error) {
      console.error('Échec création produit', error);
      setFormError(error instanceof Error ? error.message : 'Impossible d’enregistrer le produit. Vérifiez les données et réessayez.');
    } finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px] animate-fade-in" onClick={onClose}>
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl animate-scale-in" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-3.5">
          <h2 className="font-display text-base font-bold text-slate-900">Nouveau produit</h2>
          <button type="button" onClick={onClose} aria-label="Fermer" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="space-y-3 p-5">
          {formError && (
            <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-medium text-red-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => { setIsSerialized(true); setCategory('telephone'); }}
              className={`rounded-xl border p-3 text-center transition-all ${isSerialized ? 'border-primary-600 bg-primary-50/70 text-primary-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}
            >
              <Smartphone className="mx-auto mb-1 h-5 w-5" />
              <span className="text-xs font-semibold">Téléphone (IMEI)</span>
            </button>
            <button
              type="button"
              onClick={() => { setIsSerialized(false); setCategory('accessoire'); }}
              className={`rounded-xl border p-3 text-center transition-all ${!isSerialized ? 'border-primary-600 bg-primary-50/70 text-primary-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}
            >
              <Package className="mx-auto mb-1 h-5 w-5" />
              <span className="text-xs font-semibold">Accessoire</span>
            </button>
          </div>
          <div>
            <label className="label">Marque</label>
            <input value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Samsung, Tecno, iPhone..." className="input" />
          </div>
          <div>
            <label className="label">Modèle</label>
            <input value={model} onChange={(e) => setModel(e.target.value)} placeholder="Galaxy A15, iPhone 13..." className="input" />
          </div>
          <div>
            <label className="label">Code commercial (code-barres)</label>
            <div className="flex gap-2"><input value={barcode} onChange={(e) => { setBarcode(e.target.value); setFormError(''); }} placeholder="Scanner ou saisir le code commercial" className="input min-w-0 flex-1" /><button type="button" className="btn-secondary shrink-0" onClick={() => setScanField('barcode')} aria-label="Scanner le code commercial"><Camera className="h-4 w-4" /> Scanner</button></div>
          </div>
          {isSerialized && (
            <>
              <div>
                <label className="label">IMEI 1</label>
                <div className="flex gap-2"><input inputMode="numeric" value={imei} onChange={(e) => { setImei(e.target.value.replace(/\D/g, '').slice(0, 15)); setFormError(''); }} placeholder="Scanner l’IMEI (15 chiffres)" className="input min-w-0 flex-1 font-mono" maxLength={15} /><button type="button" className="btn-secondary shrink-0" onClick={() => setScanField('imei')} aria-label="Scanner IMEI 1"><Camera className="h-4 w-4" /> Scanner</button></div>
              </div>
              <div>
                <label className="label">IMEI 2 (optionnel)</label>
                <div className="flex gap-2"><input inputMode="numeric" value={imei2} onChange={(e) => { setImei2(e.target.value.replace(/\D/g, '').slice(0, 15)); setFormError(''); }} placeholder="IMEI 2" className="input min-w-0 flex-1 font-mono" maxLength={15} /><button type="button" className="btn-secondary shrink-0" onClick={() => setScanField('imei2')} aria-label="Scanner IMEI 2"><Camera className="h-4 w-4" /> Scanner</button></div>
              </div>
            </>
          )}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label">Couleur</label>
              <input value={color} onChange={(e) => setColor(e.target.value)} placeholder="Noir" className="input" />
            </div>
            <div>
              <label className="label">Capacité</label>
              <input value={capacity} onChange={(e) => setCapacity(e.target.value)} placeholder="128 Go" className="input" />
            </div>
          </div>
          <div>
            <label className="label">Devise du produit</label>
            <select value={priceCurrency} onChange={(e) => setPriceCurrency(e.target.value as 'USD' | 'CDF')} className="input">
              <option value="USD">USD — Dollar américain</option>
              <option value="CDF">CDF — Franc congolais</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label">Prix d'achat ({priceCurrency})</label>
              <input type="number" step={priceCurrency === 'CDF' ? '1' : '0.01'} value={purchasePrice} onChange={(e) => setPurchasePrice(e.target.value)} placeholder="50000" className="input" />
            </div>
            <div>
              <label className="label">Prix de vente ({priceCurrency})</label>
              <input type="number" step={priceCurrency === 'CDF' ? '1' : '0.01'} value={salePrice} onChange={(e) => setSalePrice(e.target.value)} placeholder="65000" className="input" />
            </div>
          </div>
          {!isSerialized && <div><label className="label">Quantité initiale en stock</label><input type="number" min="0" step="1" value={initialQuantity} onChange={(e) => setInitialQuantity(e.target.value)} className="input" placeholder="Ex. 25 écouteurs" /></div>}
          <div><label className="label">Prix de gros ({priceCurrency})</label><input type="number" min="0" step={priceCurrency === 'CDF' ? '1' : '0.01'} value={wholesalePrice} onChange={(e) => setWholesalePrice(e.target.value)} className="input" placeholder="Prix appliqué aux ventes en gros" /></div>
          <LoadingButton onClick={handleSave} disabled={!brand || !model} loadingText="Enregistrement…" className="btn-primary w-full">
            Enregistrer
          </LoadingButton>
        </div>
      </div>
      {scanField && <CameraScanner onDetected={(value) => void handleScanDetected(value)} onClose={() => setScanField(null)} />}
    </div>
  );
}


function EditProductPricesModal({ item, onClose, onSaved }: { item: StockItem; onClose: () => void; onSaved: () => void }) {
  const { user, store } = useAuth();
  const [salePrice, setSalePrice] = useState(String(item.variant.sale_price));
  const [purchasePrice, setPurchasePrice] = useState(String(item.variant.purchase_price));
  const [wholesalePrice, setWholesalePrice] = useState(String(item.variant.wholesale_price));
  const [barcode, setBarcode] = useState(item.variant.barcode || '');
  const [newImei, setNewImei] = useState('');
  const [newImei2, setNewImei2] = useState('');
  const [scanField, setScanField] = useState<'barcode' | 'imei' | 'imei2' | null>(null);
  const [priceCurrency, setPriceCurrency] = useState<'USD' | 'CDF'>((item.variant.currency_code === 'CDF' ? 'CDF' : 'USD'));
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const c1 = newImei.trim();
    const c2 = newImei2.trim();
    const target = c1.length === 15 ? c1 : c2.length === 15 ? c2 : '';
    if (!target) return;
    let active = true;
    void (async () => {
      const existing = (c1.length === 15 ? await findExistingImei(c1) : null)
        || (c2.length === 15 ? await findExistingImei(c2) : null);
      if (active && existing) setFormError(formatExistingImeiError(existing));
    })();
    return () => { active = false; };
  }, [newImei, newImei2]);

  if (!user || !store) return null;

  const handleScanDetected = async (value: string) => {
    const field = scanField;
    setScanField(null);
    if (!field) return;
    setFormError('');

    const existing = await findExistingImei(value);
    if (existing) {
      setFormError(formatExistingImeiError(existing));
      return;
    }

    if (field === 'barcode') {
      const clean = value.trim();
      const duplicate = clean ? await queryOne<{ id: string }>('SELECT id FROM product_variants WHERE barcode = $1 AND id <> $2 LIMIT 1', [clean, item.variant.id]) : null;
      if (duplicate) {
        setFormError('Ce code commercial est déjà associé à un autre produit.');
        return;
      }
      setBarcode(clean);
      return;
    }

    const digits = value.replace(/\D/g, '').slice(0, 15);
    if (!/^\d{15}$/.test(digits)) {
      setFormError('Le code scanné n’est pas un IMEI valide à 15 chiffres.');
      return;
    }
    if (field === 'imei') setNewImei(digits);
    else setNewImei2(digits);
  };

  const save = async () => {
    setFormError('');
    const sale = Number(salePrice);
    const purchase = Number(purchasePrice);
    const wholesale = Number(wholesalePrice || 0);
    if (![sale, purchase, wholesale].every(Number.isFinite) || sale < 0 || purchase < 0 || wholesale < 0) {
      setFormError('Les prix doivent être des nombres positifs ou nuls.');
      return;
    }
    const cleanBarcode = barcode.trim();
    if (cleanBarcode) {
      const duplicateBarcode = await queryOne<{ id: string }>('SELECT id FROM product_variants WHERE barcode = $1 AND id <> $2 LIMIT 1', [cleanBarcode, item.variant.id]);
      if (duplicateBarcode) { setFormError('Ce code commercial est déjà associé à un autre produit.'); return; }
      const barcodeAsImei = await findExistingImei(cleanBarcode);
      if (barcodeAsImei) { setFormError(formatExistingImeiError(barcodeAsImei)); return; }
    }
    const cleanImei = newImei.trim();
    const cleanImei2 = newImei2.trim();
    if (cleanImei && !/^\d{15}$/.test(cleanImei)) { setFormError('L’IMEI doit contenir exactement 15 chiffres.'); return; }
    if (cleanImei2 && !/^\d{15}$/.test(cleanImei2)) { setFormError('L’IMEI 2 doit contenir exactement 15 chiffres.'); return; }
    if (cleanImei2 && !cleanImei) { setFormError('Pour enregistrer un IMEI 2, renseigne aussi l’IMEI 1.'); return; }
    if (cleanImei && cleanImei === cleanImei2) { setFormError('IMEI 1 et IMEI 2 doivent être différents.'); return; }
    if (cleanImei || cleanImei2) {
      const existing1 = cleanImei ? await findExistingImei(cleanImei) : null;
      if (existing1) { setFormError(formatExistingImeiError(existing1)); return; }
      const existing2 = cleanImei2 ? await findExistingImei(cleanImei2) : null;
      if (existing2) { setFormError(formatExistingImeiError(existing2)); return; }
    }
    setSaving(true);
    try {
      await withLocalTransaction(async (tx) => {
        if (cleanImei) {
          const duplicateImei = await tx.queryOne<{ id: string }>('SELECT id FROM imei_units WHERE imei1 IN ($1, $2) OR imei2 IN ($1, $2) LIMIT 1', [cleanImei, cleanImei2 || '__none__']);
          if (duplicateImei) throw new Error('Cet IMEI existe déjà en stock ou dans l’archive des ventes.');
        }
        await tx.execute('UPDATE product_variants SET sale_price = $1, purchase_price = $2, wholesale_price = $3, currency_code = $4, barcode = $5, updated_at = $6 WHERE id = $7', [sale, purchase, wholesale, priceCurrency, cleanBarcode, now(), item.variant.id]);
        if (cleanImei) {
          const imeiId = generateId();
          await tx.execute(`INSERT INTO imei_units (id, variant_id, imei1, imei2, lifecycle_status, cost, grade, received_at) VALUES ($1, $2, $3, $4, 'in_stock', $5, 'new', $6)`, [imeiId, item.variant.id, cleanImei, cleanImei2 || null, purchase, now()]);
          await tx.execute(`INSERT INTO stock_movements (id, variant_id, imei_unit_id, movement_type, direction, quantity, unit_cost, reference_type, user_id, reason, created_at) VALUES ($1, $2, $3, 'purchase', 'in', 1, $4, 'manual_entry', $5, 'Ajout IMEI depuis modification produit', $6)`, [generateId(), item.variant.id, imeiId, purchase, user.id, now()]);
        }
        await addAuditLog(user, 'product_variant', 'update_product_identifiers', { barcode: item.variant.barcode }, { barcode: cleanBarcode, imei_added: cleanImei || null, product: `${item.product.brand} ${item.product.model}` }, tx);
      });
      onSaved();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Impossible de modifier le produit.');
    } finally { setSaving(false); }
  };
  return <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/60 p-3 backdrop-blur-[2px] sm:p-4" onClick={onClose}>
    <div className="mx-auto my-0 flex max-h-[calc(100dvh-1.5rem)] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl sm:my-2" onClick={(e) => e.stopPropagation()}>
      <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-5 py-3.5"><div><h2 className="font-display text-base font-bold text-slate-900">Modifier le produit</h2><p className="text-xs text-slate-500">{item.product.brand} {item.product.model}</p></div><button type="button" onClick={onClose} aria-label="Fermer" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X className="w-5 h-5" /></button></div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-5">
        <div className="rounded-xl border border-primary-200 bg-primary-50/70 p-3 text-xs text-primary-800">Tu peux mettre à jour le code commercial et ajouter une unité IMEI. Un nouvel IMEI valide sera ajouté au stock avec son mouvement d’entrée ; les IMEI existants et vendus ne sont pas modifiés.</div>
        {formError && (
          <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-medium text-red-700">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{formError}</span>
          </div>
        )}
        <div><label className="label">Code commercial (code-barres)</label><div className="flex gap-2"><input className="input min-w-0 flex-1 font-mono" value={barcode} onChange={e => { setBarcode(e.target.value); setFormError(''); }} placeholder="Code commercial"/><button type="button" className="btn-secondary shrink-0" onClick={() => setScanField('barcode')}><Camera className="h-4 w-4"/> Scanner</button></div></div>
        {item.product.is_serialized && <><div><label className="label">Nouvel IMEI 1 (15 chiffres)</label><div className="flex gap-2"><input inputMode="numeric" className="input min-w-0 flex-1 font-mono" maxLength={15} value={newImei} onChange={e => { setNewImei(e.target.value.replace(/\D/g, '').slice(0,15)); setFormError(''); }} placeholder="Scanner l’IMEI"/><button type="button" className="btn-secondary shrink-0" onClick={() => setScanField('imei')}><Camera className="h-4 w-4"/> Scanner</button></div></div><div><label className="label">IMEI 2 (facultatif)</label><div className="flex gap-2"><input inputMode="numeric" className="input min-w-0 flex-1 font-mono" maxLength={15} value={newImei2} onChange={e => { setNewImei2(e.target.value.replace(/\D/g, '').slice(0,15)); setFormError(''); }} placeholder="IMEI 2"/><button type="button" className="btn-secondary shrink-0" onClick={() => setScanField('imei2')}><Camera className="h-4 w-4"/> Scanner</button></div></div></>}
        <div><label className="label">Devise des prix</label><select value={priceCurrency} onChange={(e) => setPriceCurrency(e.target.value as 'USD' | 'CDF')} className="input"><option value="USD">USD — Dollar</option><option value="CDF">CDF — Franc congolais</option></select></div>
        <div><label className="label">Prix de vente ({priceCurrency})</label><input type="number" min="0" step={priceCurrency === 'CDF' ? '1' : '0.01'} className="input tabular-nums" value={salePrice} onChange={(e) => setSalePrice(e.target.value)} /></div>
        <div><label className="label">Prix d’achat ({priceCurrency})</label><input type="number" min="0" step={priceCurrency === 'CDF' ? '1' : '0.01'} className="input tabular-nums" value={purchasePrice} onChange={(e) => setPurchasePrice(e.target.value)} /></div>
        <div><label className="label">Prix de gros ({priceCurrency})</label><input type="number" min="0" step={priceCurrency === 'CDF' ? '1' : '0.01'} className="input tabular-nums" value={wholesalePrice} onChange={(e) => setWholesalePrice(e.target.value)} /></div>
        <div className="sticky bottom-0 -mx-5 -mb-5 mt-2 flex shrink-0 gap-2 border-t border-slate-200 bg-white px-5 py-3"><button type="button" onClick={onClose} className="btn-secondary flex-1">Annuler</button><LoadingButton onClick={save} loading={saving} loadingText="Enregistrement…" className="btn-primary flex-1">Enregistrer</LoadingButton></div>
      </div>
      {scanField && <CameraScanner onDetected={(value) => void handleScanDetected(value)} onClose={() => setScanField(null)} />}
    </div>
  </div>;
}

function ImeiListModal({ variantId, onClose }: { variantId: string; onClose: () => void }) {
  const [imeis, setImeis] = useState<ImeiUnit[]>([]);

  useEffect(() => {
    (async () => {
      setImeis(await query<ImeiUnit>(
        'SELECT * FROM imei_units WHERE variant_id = $1 ORDER BY lifecycle_status, received_at DESC',
        [variantId]
      ));
    })();
  }, [variantId]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px] animate-fade-in" onClick={onClose}>
      <div className="max-h-[80vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl animate-scale-in" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-3.5">
          <h2 className="font-display text-base font-bold text-slate-900">IMEI / Unités</h2>
          <button type="button" onClick={onClose} aria-label="Fermer" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="divide-y divide-slate-100 p-2">
          {imeis.map((iu) => (
            <div key={iu.id} className="flex items-center justify-between rounded-lg px-3 py-2.5 hover:bg-slate-50">
              <div>
                <p className="font-mono text-sm font-medium text-slate-800">{iu.imei1}</p>
                {iu.imei2 && <p className="font-mono text-xs text-slate-400">IMEI2: {iu.imei2}</p>}
              </div>
              <span className={
                iu.lifecycle_status === 'in_stock' ? 'badge-success' :
                iu.lifecycle_status === 'sold' ? 'badge-slate' :
                'badge-warning'
              }>
                {lifecycleLabel(iu.lifecycle_status)}
              </span>
            </div>
          ))}
          {imeis.length === 0 && (
            <p className="py-6 text-center text-sm text-slate-400">Aucune unité enregistrée</p>
          )}
        </div>
      </div>
    </div>
  );
}
