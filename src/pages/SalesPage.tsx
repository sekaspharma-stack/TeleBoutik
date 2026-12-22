import { useState, useEffect, useCallback } from 'react';
import { Search, Receipt, Eye, X, Ban, ScanLine, ShieldCheck, ShieldAlert, ShieldQuestion, FileText, Calendar } from 'lucide-react';
import { query } from '../db/localDb';
import { useAuth } from '../context/AuthContext';
import { useSync } from '../context/SyncContext';
import { formatCurrency, formatDate, todayStr, formatDateTime, paymentLabel, canSeeMargin, canCancelSale, canBackdateSale, toLubumbashiDateTimeInput, fromLubumbashiDateTimeInput } from '../lib/utils';
import { cancelSale, backdateSale, getSaleLines, getSalePayments } from '../db/saleService';
import { approveOwnerSensitiveAction } from '../db/operations';
import type { Sale, SaleLine, SalePayment } from '../types';
import TicketModal from '../components/TicketModal';
import LoadingButton from '../components/LoadingButton';
import { verifyReceipt, type ReceiptVerification } from '../lib/receipt';

export default function SalesPage() {
  const { user, store } = useAuth();
  const [sales, setSales] = useState<Sale[]>([]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'completed' | 'cancelled' | 'on_credit'>('all');
  const [selected, setSelected] = useState<string | null>(null);
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const [checkInput, setCheckInput] = useState('');
  const [checkResult, setCheckResult] = useState<ReceiptVerification | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [backdatingSale, setBackdatingSale] = useState<Sale | null>(null);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [showAllStores, setShowAllStores] = useState(false);
  const [otherStoreSalesCount, setOtherStoreSalesCount] = useState(0);
  const dataVersion = useSync((s) => s.dataVersion);

  const loadSales = useCallback(async () => {
    if (!store) { setLoading(false); return; }
    setLoadError('');
    setLoading(true);
    try {
      const params: unknown[] = [];
      let sql = `SELECT s.*, COALESCE(NULLIF(s.customer_name, ''), c.name, '') AS customer_name
                 FROM sales s
                 LEFT JOIN customers c ON c.id = s.customer_id
                 WHERE 1=1`;
      if (!showAllStores) {
        params.push(store.id);
        sql += ` AND s.store_id = $${params.length}`;
      }
      if (filter !== 'all') {
        params.push(filter);
        sql += ` AND s.status = $${params.length}`;
      }
      sql += ` ORDER BY s.sale_date DESC LIMIT 200`;
      const rows = await query<Sale>(sql, params);
      setSales(rows);

      if (!showAllStores && rows.length === 0) {
        const totalRow = await query<{ count: number | string }>('SELECT COUNT(*) AS count FROM sales');
        const totalCount = Number(totalRow[0]?.count ?? 0);
        setOtherStoreSalesCount(totalCount);
      } else {
        setOtherStoreSalesCount(0);
      }
    } catch (err) {
      console.error('Erreur chargement des ventes :', err);
      setLoadError(err instanceof Error ? err.message : 'Impossible de charger les ventes.');
    } finally {
      setLoading(false);
    }
  }, [store, filter, showAllStores]);

  useEffect(() => { void loadSales(); }, [loadSales, dataVersion]);

  if (!user) return null;
  if (!store) {
    return (
      <div className="card p-6 text-center space-y-2">
        <p className="font-display text-base font-bold text-slate-900">Boutique introuvable</p>
        <p className="text-sm text-slate-500">Aucune boutique active n’est chargée dans la base locale.</p>
      </div>
    );
  }
  const showMargin = canSeeMargin(user.role);
  const canCancel = canCancelSale(user.role);
  const canBackdate = canBackdateSale(user.role);
  const currency = store.currency;
  const decimals = store.currency_decimals;

  const filtered = sales.filter((s) => {
    if (!search) return true;
    const rawNeedle = search.toLowerCase();
    const compactNeedle = rawNeedle.replace(/\s/g, '');
    return (
      String(s.ticket_number ?? '').toLowerCase().includes(compactNeedle) ||
      String(s.receipt_ref ?? '').toLowerCase().includes(compactNeedle) ||
      String(s.customer_name ?? '').toLowerCase().includes(rawNeedle)
    );
  });

  const todaySales = sales.filter((s) => s.status === 'completed' && formatDate(s.sale_date, 'yyyy-MM-dd') === todayStr());
  const todayUSD = todaySales.filter((s) => (s.currency_code || currency) === 'USD').reduce((sum, s) => sum + Number(s.total ?? 0), 0);
  const todayCDF = todaySales.filter((s) => (s.currency_code || currency) === 'CDF').reduce((sum, s) => sum + Number(s.total ?? 0), 0);

  return (
    <div className="space-y-4">
      <div className="page-header">
        <div>
          <h1 className="page-title">Ventes</h1>
          <p className="page-subtitle tabular-nums">
            CA du jour : {formatCurrency(todayUSD, 'USD', 2)} · {formatCurrency(todayCDF, 'CDF', 0)} · {sales.length} ventes
          </p>
        </div>
      </div>

      {loadError && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-medium text-red-700" role="alert">
          Impossible de charger les ventes : {loadError}
        </div>
      )}

      {otherStoreSalesCount > 0 && !showAllStores && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="status">
          <span>
            {otherStoreSalesCount} vente{otherStoreSalesCount > 1 ? 's' : ''} existe{otherStoreSalesCount > 1 ? 'nt' : ''} dans la base locale mais sous un autre identifiant de boutique.
          </span>
          {user.role === 'owner' && (
            <button type="button" onClick={() => setShowAllStores(true)} className="btn-secondary btn-sm shrink-0">
              Afficher toutes les ventes
            </button>
          )}
        </div>
      )}

      <div className="card p-4">
        <div className="mb-2.5 flex items-center gap-2.5">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary-50 text-primary-700"><ScanLine className="h-4 w-4" /></span>
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900">Vérifier un reçu</h2>
            <p className="text-xs text-slate-500">Saisissez ou scannez la référence imprimée sur le reçu (ex. TB2-261028-7K2M9Q-A1B2C3) ou un n° de ticket.</p>
          </div>
        </div>
        <form className="flex flex-wrap gap-2" onSubmit={(e) => e.preventDefault()}>
          <input
            className="input min-w-[220px] flex-1 font-mono uppercase"
            value={checkInput}
            onChange={(e) => { setCheckInput(e.target.value); setCheckResult(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void (async () => setCheckResult(await verifyReceipt(checkInput)))(); } }}
            placeholder="TB2-AAMMJJ-XXXXXX-YYYYYY"
            aria-label="Référence du reçu à vérifier"
            autoComplete="off"
            spellCheck={false}
          />
          <LoadingButton className="btn-primary" disabled={!checkInput.trim()} loadingText="Vérification…" onClick={async () => setCheckResult(await verifyReceipt(checkInput))}>
            <ShieldCheck className="h-4 w-4" /> Vérifier
          </LoadingButton>
        </form>
        {checkResult && <VerificationResult result={checkResult} onOpen={(id) => setReceiptId(id)} />}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filtrer par ticket, référence ou client…"
            className="input pl-9"
          />
        </div>
        <div className="segmented" role="tablist" aria-label="Filtrer les ventes">
          <button type="button" role="tab" aria-selected={filter === 'all'} onClick={() => setFilter('all')} className={`segmented-btn ${filter === 'all' ? 'segmented-btn-active' : ''}`}>Toutes</button>
          <button type="button" role="tab" aria-selected={filter === 'completed'} onClick={() => setFilter('completed')} className={`segmented-btn ${filter === 'completed' ? 'segmented-btn-active' : ''}`}>Terminées</button>
          <button type="button" role="tab" aria-selected={filter === 'cancelled'} onClick={() => setFilter('cancelled')} className={`segmented-btn ${filter === 'cancelled' ? 'segmented-btn-active' : ''}`}>Annulées</button>
          <button type="button" role="tab" aria-selected={filter === 'on_credit'} onClick={() => setFilter('on_credit')} className={`segmented-btn ${filter === 'on_credit' ? 'segmented-btn-active' : ''}`}>Crédit</button>
        </div>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr>
              <th className="px-4 py-2.5 text-left">Ticket / Réf.</th>
              <th className="px-4 py-2.5 text-left">Date</th>
              <th className="px-4 py-2.5 text-right">Total</th>
              {showMargin && <th className="px-4 py-2.5 text-right">Marge</th>}
              <th className="px-4 py-2.5 text-center">Statut</th>
              <th className="px-4 py-2.5 text-center">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((sale) => (
              <tr key={sale.id}>
                <td className="px-4 py-2.5 font-mono text-xs font-medium text-slate-800">
                  {sale.ticket_number}
                  {sale.customer_name && <span className="block font-sans text-xs font-medium text-slate-600">{sale.customer_name}</span>}
                  {sale.receipt_ref && <span className="block text-[10px] font-normal text-slate-400">{sale.receipt_ref}</span>}
                </td>
                <td className="px-4 py-2.5 text-xs text-slate-500 tabular-nums">{formatDateTime(sale.sale_date)}</td>
                <td className="px-4 py-2.5 text-right font-semibold text-slate-900 tabular-nums">
                  {formatCurrency(sale.total, sale.currency_code || currency, (sale.currency_code || currency) === 'CDF' ? 0 : 2)}
                </td>
                {showMargin && (
                  <td className="px-4 py-2.5 text-right font-semibold text-success-600 tabular-nums">
                    {formatCurrency(sale.total - sale.total_cost, sale.currency_code || currency, (sale.currency_code || currency) === 'CDF' ? 0 : 2)}
                  </td>
                )}
                <td className="px-4 py-2.5 text-center">
                  <span className={
                    sale.status === 'completed' ? 'badge-success' :
                    sale.status === 'cancelled' ? 'badge-error' :
                    'badge-warning'
                  }>
                    {sale.status === 'completed' ? 'Terminée' :
                     sale.status === 'cancelled' ? 'Annulée' : 'Crédit'}
                  </span>
                </td>
                <td className="px-4 py-2.5 text-center">
                  <div className="inline-flex items-center gap-1.5">
                    <button type="button" onClick={() => setReceiptId(sale.id)} title="Voir le reçu" aria-label="Voir le reçu" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-primary-600">
                      <FileText className="w-4 h-4" />
                    </button>
                    <button type="button" onClick={() => setSelected(sale.id)} title="Détail de la vente" aria-label="Détail de la vente" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-primary-600">
                      <Eye className="w-4 h-4" />
                    </button>
                    {canBackdate && sale.status !== 'cancelled' && (
                      <button
                        type="button"
                        onClick={() => setBackdatingSale(sale)}
                        title="Modifier la date (antidater)"
                        aria-label="Modifier la date du ticket"
                        className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200"
                      >
                        <Calendar className="w-3.5 h-3.5" /> Antidater
                      </button>
                    )}
                    {canCancel && sale.status === 'completed' && (
                      <button
                        type="button"
                        disabled={cancellingId !== null}
                        onClick={async () => {
                          if (cancellingId) return; // verrou : une seule annulation à la fois
                          if (!confirm('Annuler cette vente? Une contre-passation sera créée.')) return;
                          const reason = window.prompt('Motif obligatoire de l’annulation :');
                          if (!reason?.trim()) return;
                          // Le propriétaire peut annuler seul. Toute autre personne doit obtenir l'accord explicite du propriétaire.
                          const ownerPin = user.role === 'owner' ? null : window.prompt('PIN du PROPRIÉTAIRE pour confirmer cette annulation :');
                          if (user.role !== 'owner' && !ownerPin) return;
                          setCancellingId(sale.id);
                          try {
                            if (user.role !== 'owner' && ownerPin) {
                              await approveOwnerSensitiveAction({ storeId: sale.store_id, action: 'sale_cancel', targetId: sale.id, requesterId: user.id, ownerPin, reason: reason.trim() });
                            }
                            const result = await cancelSale(sale.id, reason.trim(), user);
                            await loadSales();
                            if (result.warnings.length) window.alert(result.warnings.join('\n'));
                          }
                          catch (e) { window.alert(e instanceof Error ? e.message : 'Annulation impossible'); }
                          finally { setCancellingId(null); }
                        }}
                        title="Annuler la vente"
                        aria-label="Annuler la vente"
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-error-600 disabled:opacity-40"
                      >
                        {cancellingId === sale.id ? <span className="spinner inline-block" /> : <Ban className="w-4 h-4" />}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {loading && (
          <div className="p-8 text-center text-sm text-slate-500">Chargement des ventes…</div>
        )}
        {!loading && filtered.length === 0 && (
          <div className="p-10 text-center text-sm text-slate-400">
            <Receipt className="mx-auto mb-2 h-9 w-9 opacity-30" />
            Aucune vente correspondante
          </div>
        )}
      </div>

      {selected && (
        <SaleDetailModal
          saleId={selected}
          onClose={() => setSelected(null)}
          onBackdate={canBackdate ? (s) => { setSelected(null); setBackdatingSale(s); } : undefined}
        />
      )}
      {receiptId && <TicketModal saleId={receiptId} mode="view" onClose={() => setReceiptId(null)} />}
      {backdatingSale && (
        <BackdateSaleModal
          sale={backdatingSale}
          onClose={() => setBackdatingSale(null)}
          onSaved={async (openReceipt) => {
            const updatedId = backdatingSale.id;
            setBackdatingSale(null);
            await loadSales();
            if (openReceipt) setReceiptId(updatedId);
          }}
        />
      )}
    </div>
  );
}

function VerificationResult({ result, onOpen }: { result: ReceiptVerification; onOpen: (saleId: string) => void }) {
  const { store } = useAuth();
  const map = {
    authentic: { icon: ShieldCheck, cls: 'border-success-500/40 bg-success-50 text-success-700', title: 'Reçu authentique', text: 'Le contenu correspond exactement à ce qui a été enregistré lors de la vente.' },
    tampered: { icon: ShieldAlert, cls: 'border-red-300 bg-red-50 text-red-700', title: 'Reçu altéré', text: 'La référence existe mais les montants ou lignes ont été modifiés depuis l’émission. Ne pas accepter ce reçu.' },
    legacy: { icon: ShieldQuestion, cls: 'border-amber-300 bg-amber-50 text-amber-800', title: 'Reçu ancien (legacy)', text: 'Ticket retrouvé, mais émis avant le sceau v2 (paiements, monnaie rendue, client et vendeur non couverts) : son intégrité ne peut pas être certifiée.' },
    ambiguous: { icon: ShieldQuestion, cls: 'border-amber-300 bg-amber-50 text-amber-800', title: 'Plusieurs ventes portent ce n° de ticket', text: 'Anciens tickets en doublon : saisissez la référence complète imprimée sur le reçu (TB2-…) pour identifier la bonne vente.' },
    not_found: { icon: ShieldQuestion, cls: 'border-slate-300 bg-slate-50 text-slate-700', title: 'Aucun reçu trouvé', text: 'Cette référence n’existe pas dans la base de cette boutique. Vérifiez la saisie, ou la synchronisation si la vente vient d’un autre poste.' },
  }[result.status];
  const Icon = map.icon;
  const sale = result.status === 'not_found' || result.status === 'ambiguous' ? null : result.sale;
  const cur = sale ? (sale.currency_code || store?.currency || 'USD') : 'USD';
  return (
    <div className={`mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 ${map.cls}`} role="status">
      <div className="flex min-w-0 items-start gap-2.5">
        <Icon className="mt-0.5 h-5 w-5 shrink-0" />
        <div className="min-w-0">
          <p className="text-sm font-bold">{map.title}</p>
          <p className="text-xs opacity-90">{map.text}</p>
          {sale && <p className="mt-1 font-mono text-xs font-semibold tabular-nums">N° {sale.ticket_number} · {formatDateTime(sale.sale_date)} · {formatCurrency(sale.total, cur, cur === 'CDF' ? 0 : 2)}{sale.status === 'cancelled' ? ' · ANNULÉE' : ''}</p>}
        </div>
      </div>
      {sale && <button type="button" onClick={() => onOpen(sale.id)} className="btn-secondary btn-sm">Afficher le reçu</button>}
    </div>
  );
}

function SaleDetailModal({ saleId, onClose, onBackdate }: { saleId: string; onClose: () => void; onBackdate?: (sale: Sale) => void }) {
  const { store, user } = useAuth();
  const [sale, setSale] = useState<Sale | null>(null);
  const [lines, setLines] = useState<SaleLine[]>([]);
  const [payments, setPayments] = useState<SalePayment[]>([]);
  const [customerLabel, setCustomerLabel] = useState('Client comptoir');

  useEffect(() => {
    let alive = true;
    (async () => {
      const s = await import('../db/saleService');
      const localDb = await import('../db/localDb');
      const loaded = await s.getSaleById(saleId);
      if (!alive) return;
      setSale(loaded);
      setLines(await s.getSaleLines(saleId));
      setPayments(await s.getSalePayments(saleId));
      if (loaded) {
        let name = (loaded.customer_name ?? '').trim();
        if (!name && loaded.customer_id) {
          const cust = await localDb.queryOne<{ name: string }>('SELECT name FROM customers WHERE id = $1', [loaded.customer_id]);
          name = (cust?.name ?? '').trim();
        }
        if (alive) setCustomerLabel(name || (loaded.customer_id ? 'Client enregistré' : 'Client comptoir'));
      }
    })();
    return () => { alive = false; };
  }, [saleId]);

  if (!sale || !store) return null;
  const showMargin = user && canSeeMargin(user.role);
  const currency = store.currency;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px] animate-fade-in" onClick={onClose}>
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl animate-scale-in" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-3.5">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">Détail vente</h2>
            <p className="font-mono text-xs text-slate-400">{sale.ticket_number}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fermer" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <div className="flex items-center gap-2">
              <span className="tabular-nums">{formatDateTime(sale.sale_date)}</span>
              {onBackdate && sale.status !== 'cancelled' && (
                <button
                  type="button"
                  onClick={() => onBackdate(sale)}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100"
                >
                  <Calendar className="h-3 w-3" /> Antidater
                </button>
              )}
            </div>
            <span className="font-semibold text-slate-800">Client : {customerLabel}</span>
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr><th className="pb-2 text-left">Produit</th><th className="pb-2 text-right">Qté</th><th className="pb-2 text-right">Prix</th><th className="pb-2 text-right">Total</th></tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id}>
                  <td className="py-2 font-medium text-slate-800">{l.product_name}</td>
                  <td className="py-2 text-right tabular-nums">{l.quantity}</td>
                  <td className="py-2 text-right tabular-nums">{formatCurrency(l.unit_price, sale.currency_code || currency, (sale.currency_code || currency) === 'CDF' ? 0 : 2)}</td>
                  <td className="py-2 text-right font-semibold tabular-nums">{formatCurrency(l.line_total, sale.currency_code || currency, (sale.currency_code || currency) === 'CDF' ? 0 : 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="space-y-1.5 border-t border-slate-200 pt-3">
            <div className="flex justify-between text-sm"><span className="text-slate-500">Sous-total</span><span className="tabular-nums">{formatCurrency(sale.subtotal, sale.currency_code || currency, (sale.currency_code || currency) === 'CDF' ? 0 : 2)}</span></div>
            {sale.discount > 0 && <div className="flex justify-between text-sm"><span className="text-slate-500">Remise</span><span className="tabular-nums">-{formatCurrency(sale.discount, sale.currency_code || currency, (sale.currency_code || currency) === 'CDF' ? 0 : 2)}</span></div>}
            {sale.tax_amount > 0 && <div className="flex justify-between text-sm"><span className="text-slate-500">TVA</span><span className="tabular-nums">{formatCurrency(sale.tax_amount, sale.currency_code || currency, (sale.currency_code || currency) === 'CDF' ? 0 : 2)}</span></div>}
            <div className="flex justify-between font-display text-base font-bold"><span>Total</span><span className="text-primary-700 tabular-nums">{formatCurrency(sale.total, sale.currency_code || currency, (sale.currency_code || currency) === 'CDF' ? 0 : 2)}</span></div>
          </div>
          <div className="space-y-1 border-t border-slate-200 pt-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Paiements</p>
            {payments.map((p) => (
              <div key={p.id} className="flex justify-between text-sm">
                <span>{paymentLabel(p.payment_method)}{p.reference ? ` (${p.reference})` : ''}</span>
                <span className="font-medium tabular-nums">{formatCurrency(p.original_amount ?? p.amount, p.currency_code || sale.currency_code || currency, (p.currency_code || sale.currency_code || currency) === 'CDF' ? 0 : 2)}</span>
              </div>
            ))}
          </div>
          {showMargin && (
            <div className="space-y-1 border-t border-slate-200 pt-3">
              <div className="flex justify-between text-sm">
                <span className="text-slate-500">Coût (COGS)</span>
                <span className="tabular-nums">{formatCurrency(sale.total_cost, sale.currency_code || currency, (sale.currency_code || currency) === 'CDF' ? 0 : 2)}</span>
              </div>
              <div className="flex justify-between text-sm font-bold text-success-600">
                <span>Marge brute</span>
                <span className="tabular-nums">{formatCurrency(sale.total - sale.total_cost, sale.currency_code || currency, (sale.currency_code || currency) === 'CDF' ? 0 : 2)}</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function BackdateSaleModal({
  sale,
  onClose,
  onSaved,
}: {
  sale: Sale;
  onClose: () => void;
  onSaved: (openReceipt: boolean) => void | Promise<void>;
}) {
  const { user, store } = useAuth();
  const [dateInput, setDateInput] = useState(() => toLubumbashiDateTimeInput(sale.sale_date));
  const [reason, setReason] = useState('');
  const [openReceiptAfter, setOpenReceiptAfter] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const maxDateInput = toLubumbashiDateTimeInput();
  const cur = sale.currency_code || store?.currency || 'USD';

  const handleSave = async () => {
    if (!user) return;
    setError('');
    setSaving(true);
    try {
      const utcDate = fromLubumbashiDateTimeInput(dateInput);
      await backdateSale(sale.id, utcDate, reason, user);
      await onSaved(openReceiptAfter);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Impossible de modifier la date du ticket.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px] animate-fade-in" onClick={() => { if (!saving) onClose(); }}>
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl animate-scale-in" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">Antidater le ticket</h2>
            <p className="font-mono text-xs text-slate-500">{sale.ticket_number}</p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Fermer" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Client :</span>
              <strong className="text-slate-900">{sale.customer_name || 'Client comptoir'}</strong>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Date actuelle :</span>
              <span className="font-semibold text-slate-800 tabular-nums">{formatDateTime(sale.sale_date)}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Total :</span>
              <span className="font-bold text-slate-900 tabular-nums">{formatCurrency(sale.total, cur, cur === 'CDF' ? 0 : 2)}</span>
            </div>
          </div>

          <div>
            <label className="label">Nouvelle date et heure de la facture</label>
            <input
              type="datetime-local"
              value={dateInput}
              max={maxDateInput}
              onChange={(e) => { setDateInput(e.target.value); setError(''); }}
              className="input tabular-nums"
            />
          </div>

          <div>
            <label className="label">Motif obligatoire (enregistré dans l’audit)</label>
            <input
              type="text"
              value={reason}
              onChange={(e) => { setReason(e.target.value); setError(''); }}
              placeholder="Ex. Facture du mois passé à envoyer au client"
              maxLength={200}
              className="input"
            />
          </div>

          <div className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
            Réservé au propriétaire : le sceau d’authenticité du ticket sera recalculé avec la nouvelle date et cette opération restera tracée dans l’audit.
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={openReceiptAfter}
              onChange={(e) => setOpenReceiptAfter(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-primary-600"
            />
            Ouvrir la facture / le reçu juste après pour l’envoyer ou l’imprimer
          </label>

          {error && <p className="rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs font-medium text-red-700" role="alert">{error}</p>}

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
            <button type="button" onClick={onClose} disabled={saving} className="btn-secondary">Annuler</button>
            <LoadingButton
              onClick={handleSave}
              loading={saving}
              loadingText="Enregistrement…"
              disabled={!dateInput || !reason.trim()}
              className="btn-primary"
            >
              Enregistrer la date
            </LoadingButton>
          </div>
        </div>
      </div>
    </div>
  );
}

