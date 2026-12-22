import { useState, useEffect, useCallback } from 'react';
import { TrendingUp, ShoppingBag, Wallet, Banknote, Package, Users, AlertTriangle, Receipt, RefreshCw } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, LineChart, Line } from 'recharts';
import { query } from '../db/localDb';
import { useAuth } from '../context/AuthContext';
import { useSync } from '../context/SyncContext';
import { formatCurrency, canSeeMargin, paymentLabel, lubumbashiDate, addDaysStr, dayStartUtc, dayEndUtc, sqlLocalDate } from '../lib/utils';
import { MoneyCard, KpiCard } from '../components/MoneyCard';

interface KpiData {
  todayRevenue: number;
  todayTickets: number;
  todayMargin: number;
  monthRevenue: number;
  monthMargin: number;
  stockValue: number;
  activeCredits: number;
  lowStockCount: number;
  soldPhones: number;
  soldItems: number;
  collectedUSD: number;
  collectedCDF: number;
  revenueUSD: number;
  revenueCDF: number;
  marginUSD: number;
  marginCDF: number;
}

interface DayRevenue {
  date: string;
  revenue: number;
  margin: number;
}

interface PaymentBreakdown {
  method: string;
  amount: number;
}

const COLORS = ['#0f7d82', '#10b981', '#0284c7', '#f59e0b', '#64748b', '#8b5cf6'];

const PERIOD_OPTIONS: Array<{ value: 'today' | 'yesterday' | 'week' | 'month' | 'year' | 'custom'; label: string }> = [
  { value: 'today', label: 'Aujourd’hui' },
  { value: 'yesterday', label: 'Hier' },
  { value: 'week', label: '7 jours' },
  { value: 'month', label: 'Mois' },
  { value: 'year', label: 'Année' },
  { value: 'custom', label: 'Personnalisé' },
];

export default function DashboardPage() {
  const { user, store } = useAuth();
  const [kpi, setKpi] = useState<KpiData | null>(null);
  const [dailyRevenue, setDailyRevenue] = useState<DayRevenue[]>([]);
  const [paymentBreakdown, setPaymentBreakdown] = useState<PaymentBreakdown[]>([]);
  const [topProducts, setTopProducts] = useState<Array<{ name: string; qty: number; revenue: number }>>([]);
  const [recentSales, setRecentSales] = useState<Array<{ ticket: string; total: number; currency_code: string; date: string }>>([]);
  const [period, setPeriod] = useState<'yesterday' | 'today' | 'week' | 'month' | 'year' | 'custom'>('today');
  const [chartCurrency, setChartCurrency] = useState<'USD' | 'CDF'>('USD');
  const [customStart, setCustomStart] = useState(lubumbashiDate());
  const [customEnd, setCustomEnd] = useState(lubumbashiDate());
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const dataVersion = useSync((s) => s.dataVersion);

  const loadData = useCallback(async () => {
    if (!store) { setLoading(false); return; }
    setLoadError('');
    try {
    const storeId = store.id;
    const today = lubumbashiDate();
    const monthStart = today.substring(0, 7) + '-01';
    let rangeStart = today; let rangeEnd = today;
    if (period === 'yesterday') { rangeStart = rangeEnd = addDaysStr(today, -1); }
    else if (period === 'week') { rangeStart = addDaysStr(today, -6); }
    else if (period === 'month') rangeStart = monthStart;
    else if (period === 'year') rangeStart = `${today.slice(0, 4)}-01-01`;
    else if (period === 'custom') { rangeStart = customStart || today; rangeEnd = customEnd || today; }
    // Les ventes sont stockées en UTC : les bornes du jour de Lubumbashi (UTC+2) sont converties en UTC.
    const rangeStartTs = dayStartUtc(rangeStart);
    const rangeEndTs = dayEndUtc(rangeEnd);

    const todayRow = await query<{ total: number; count: number; margin: number }>(
      `SELECT COALESCE(SUM(total), 0) as total, COUNT(*) as count, COALESCE(SUM(total - total_cost), 0) as margin
       FROM sales WHERE store_id = $1 AND status = 'completed' AND sale_date >= $2 AND sale_date <= $3`,
      [storeId, rangeStartTs, rangeEndTs]
    );
    const soldRow = await query<{ phones: number; items: number }>(
      `SELECT COALESCE(SUM(CASE WHEN p.is_serialized THEN sl.quantity ELSE 0 END), 0) AS phones,
              COALESCE(SUM(sl.quantity), 0) AS items
       FROM sale_lines sl JOIN sales s ON s.id = sl.sale_id
       LEFT JOIN product_variants pv ON pv.id = sl.variant_id
       LEFT JOIN products p ON p.id = pv.product_id
       WHERE s.store_id = $1 AND s.status = 'completed' AND s.sale_date >= $2 AND s.sale_date <= $3`, [storeId, rangeStartTs, rangeEndTs]
    );
    const collectedRows = await query<{ currency_code: string; total: number }>(
      `SELECT COALESCE(sp.currency_code, s.currency_code, 'USD') AS currency_code,
              COALESCE(SUM(CASE WHEN sp.original_amount > 0 THEN sp.original_amount ELSE sp.amount END), 0) AS total
       FROM sale_payments sp JOIN sales s ON s.id = sp.sale_id
       WHERE s.store_id = $1 AND s.status = 'completed' AND s.sale_date >= $2 AND s.sale_date <= $3 AND sp.payment_method NOT IN ('credit','voucher')
       GROUP BY COALESCE(sp.currency_code, s.currency_code, 'USD')`, [storeId, rangeStartTs, rangeEndTs]
    );
    const revenueRows = await query<{ currency_code: string; total: number; margin: number }>(
      `SELECT COALESCE(currency_code, 'USD') AS currency_code, COALESCE(SUM(total), 0) AS total, COALESCE(SUM(total - total_cost), 0) AS margin FROM sales
       WHERE store_id = $1 AND status = 'completed' AND sale_date >= $2 AND sale_date <= $3 GROUP BY COALESCE(currency_code, 'USD')`, [storeId, rangeStartTs, rangeEndTs]
    );
    const monthRow = await query<{ total: number; margin: number }>(
      `SELECT COALESCE(SUM(total), 0) as total, COALESCE(SUM(total - total_cost), 0) as margin
       FROM sales WHERE store_id = $1 AND status = 'completed' AND sale_date >= $2`,
      [storeId, dayStartUtc(monthStart)]
    );
    const stockRow = await query<{ value: number }>(
      `SELECT COALESCE(SUM(
        CASE WHEN p.is_serialized
          THEN COALESCE((SELECT SUM(CASE WHEN COALESCE(cost, 0) > 0 THEN cost ELSE pv.purchase_price END) FROM imei_units WHERE variant_id = pv.id AND lifecycle_status = 'in_stock'), 0)
          ELSE COALESCE((SELECT SUM(CASE WHEN direction='in' THEN quantity ELSE -quantity END) FROM stock_movements WHERE variant_id = pv.id), 0) * pv.purchase_price
        END
      ), 0) as value
      FROM product_variants pv JOIN products p ON p.id = pv.product_id`
    );
    const creditRow = await query<{ count: number }>(
      `SELECT COUNT(*) as count FROM credit_plans cp JOIN sales s ON s.id = cp.sale_id WHERE s.store_id = $1 AND cp.status IN ('active', 'late')`,
      [storeId]
    );
    const lowStockRow = await query<{ count: number }>(
      `SELECT COUNT(*) as count FROM (
        SELECT pv.id
        FROM product_variants pv
        JOIN products p ON p.id = pv.product_id
        WHERE CASE WHEN p.is_serialized
          THEN (SELECT COUNT(*) FROM imei_units WHERE variant_id = pv.id AND lifecycle_status = 'in_stock')
          ELSE COALESCE((SELECT SUM(CASE WHEN direction='in' THEN quantity ELSE -quantity END) FROM stock_movements WHERE variant_id = pv.id), 0)
        END <= pv.min_stock
      ) as sub`
    );

    setKpi({
      todayRevenue: todayRow[0]?.total ?? 0,
      todayTickets: todayRow[0]?.count ?? 0,
      todayMargin: todayRow[0]?.margin ?? 0,
      monthRevenue: monthRow[0]?.total ?? 0,
      monthMargin: monthRow[0]?.margin ?? 0,
      stockValue: stockRow[0]?.value ?? 0,
      activeCredits: creditRow[0]?.count ?? 0,
      lowStockCount: lowStockRow[0]?.count ?? 0,
      soldPhones: Number(soldRow[0]?.phones ?? 0),
      soldItems: Number(soldRow[0]?.items ?? 0),
      collectedUSD: Number(collectedRows.filter((r) => r.currency_code === 'USD').reduce((sum, r) => sum + Number(r.total || 0), 0)),
      collectedCDF: Number(collectedRows.filter((r) => r.currency_code === 'CDF').reduce((sum, r) => sum + Number(r.total || 0), 0)),
      revenueUSD: Number(revenueRows.filter((r) => r.currency_code === 'USD').reduce((sum, r) => sum + Number(r.total || 0), 0)),
      revenueCDF: Number(revenueRows.filter((r) => r.currency_code === 'CDF').reduce((sum, r) => sum + Number(r.total || 0), 0)),
      marginUSD: Number(revenueRows.filter((r) => r.currency_code === 'USD').reduce((sum, r) => sum + Number(r.margin || 0), 0)),
      marginCDF: Number(revenueRows.filter((r) => r.currency_code === 'CDF').reduce((sum, r) => sum + Number(r.margin || 0), 0)),
    });

    const dailyRows = await query<{ date: string; revenue: number; margin: number }>(
      `SELECT ${sqlLocalDate('sale_date')} as date, SUM(total) as revenue, SUM(total - total_cost) as margin
       FROM sales WHERE store_id = $1 AND status = 'completed' AND sale_date >= $2 AND currency_code = $3
       GROUP BY ${sqlLocalDate('sale_date')} ORDER BY date`,
      [storeId, dayStartUtc(addDaysStr(today, -29)), chartCurrency]
    );
    setDailyRevenue(dailyRows.map((r) => ({
      date: r.date,
      revenue: r.revenue,
      margin: r.margin,
    })));

    const payRows = await query<{ method: string; amount: number }>(
      `SELECT payment_method as method, SUM(amount) as amount
       FROM sale_payments sp JOIN sales s ON s.id = sp.sale_id
       WHERE s.store_id = $1 AND s.status = 'completed' AND s.sale_date >= $2 AND s.currency_code = $3
       GROUP BY payment_method ORDER BY amount DESC`,
      [storeId, dayStartUtc(monthStart), chartCurrency]
    );
    setPaymentBreakdown(payRows.map((r) => ({ method: paymentLabel(r.method), amount: r.amount })));

    const topRows = await query<{ name: string; qty: number; revenue: number }>(
      `SELECT sl.product_name as name, SUM(sl.quantity) as qty, SUM(sl.line_total) as revenue
       FROM sale_lines sl JOIN sales s ON s.id = sl.sale_id
       WHERE s.store_id = $1 AND s.status = 'completed' AND s.sale_date >= $2 AND s.currency_code = $3
       GROUP BY sl.product_name ORDER BY revenue DESC LIMIT 10`,
      [storeId, dayStartUtc(monthStart), chartCurrency]
    );
    setTopProducts(topRows.map((r) => ({ name: r.name, qty: r.qty, revenue: r.revenue })));

    const recentRows = await query<{ ticket: string; total: number; currency_code: string; date: string }>(
      `SELECT ticket_number as ticket, total, COALESCE(currency_code, 'USD') as currency_code, sale_date as date FROM sales
       WHERE store_id = $1 AND status = 'completed' ORDER BY sale_date DESC LIMIT 10`,
      [storeId]
    );
    setRecentSales(recentRows.map((r) => ({ ticket: r.ticket, total: r.total, currency_code: r.currency_code, date: r.date })));
    } catch (err) {
      console.error('Erreur chargement tableau de bord :', err);
      setLoadError(err instanceof Error ? err.message : 'Impossible de charger le tableau de bord.');
    } finally {
      setLoading(false);
    }
  }, [store, period, customStart, customEnd, chartCurrency]);

  useEffect(() => { void loadData(); }, [loadData, dataVersion]);

  if (!user) return null;
  if (!store) {
    return (
      <div className="card p-6 text-center space-y-2">
        <p className="font-display text-base font-bold text-slate-900">Boutique introuvable</p>
        <p className="text-sm text-slate-500">Aucune boutique active n’est chargée dans la base locale.</p>
      </div>
    );
  }
  if (loadError) {
    return (
      <div className="card p-6 text-center space-y-3" role="alert">
        <AlertTriangle className="mx-auto h-7 w-7 text-error-600" />
        <p className="font-display text-base font-bold text-slate-900">Impossible de charger le tableau de bord</p>
        <p className="text-sm text-slate-500">{loadError}</p>
        <button type="button" onClick={() => { setLoading(true); void loadData(); }} className="btn-primary mx-auto">
          <RefreshCw className="h-4 w-4" /> Réessayer
        </button>
      </div>
    );
  }
  if (!kpi || loading) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Chargement du tableau de bord">
        <div className="skeleton h-8 w-56" />
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-3">
          {[0, 1, 2].map((i) => <div key={i} className="skeleton h-28" />)}
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {[0, 1, 2, 3, 4].map((i) => <div key={i} className="skeleton h-20" />)}
        </div>
      </div>
    );
  }
  const showMargin = canSeeMargin(user.role);
  const currency = store.currency;
  const chartDecimals = chartCurrency === 'CDF' ? 0 : 2;

  return (
    <div className="space-y-5">
      <header className="page-header !mb-0">
        <div>
          <h1 className="page-title">Tableau de Bord</h1>
          <p className="page-subtitle">{store.name} · Synthèse commerciale et financière</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="segmented" role="tablist" aria-label="Période du tableau de bord">
            {PERIOD_OPTIONS.map((p) => (
              <button
                key={p.value}
                type="button"
                role="tab"
                aria-selected={period === p.value}
                onClick={() => setPeriod(p.value)}
                className="segmented-btn"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {period === 'custom' && (
        <div className="card p-3.5 flex flex-wrap items-end gap-3">
          <div className="min-w-[150px]">
            <label className="label">Date de début</label>
            <input type="date" value={customStart} onChange={(e) => setCustomStart(e.target.value)} className="input" />
          </div>
          <div className="min-w-[150px]">
            <label className="label">Date de fin</label>
            <input type="date" min={customStart} value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} className="input" />
          </div>
        </div>
      )}

      {/* Cartes financières exécutives */}
      <div className={`grid grid-cols-1 gap-3.5 ${showMargin ? 'lg:grid-cols-3' : 'lg:grid-cols-2'}`}>
        <MoneyCard
          title="Chiffre d'affaires"
          subtitle="Ventes terminées sur la période"
          icon={Wallet}
          usd={kpi.revenueUSD}
          cdf={kpi.revenueCDF}
          from="#0b2d31"
          to="#114147"
        />
        <MoneyCard
          title="Encaissé"
          subtitle="Flux réellement reçu (hors crédit)"
          icon={Banknote}
          usd={kpi.collectedUSD}
          cdf={kpi.collectedCDF}
          from="#112236"
          to="#18314d"
        />
        {showMargin && (
          <MoneyCard
            title="Marge brute"
            subtitle="Prix de vente − coût d'achat"
            icon={TrendingUp}
            usd={kpi.marginUSD}
            cdf={kpi.marginCDF}
            from="#1c1f33"
            to="#2a2d47"
          />
        )}
      </div>

      {/* Indicateurs opérationnels */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <KpiCard label="Tickets émis" value={kpi.todayTickets.toString()} icon={Receipt} color="#0f7d82" />
        <KpiCard label="Téléphones vendus" value={kpi.soldPhones.toString()} icon={ShoppingBag} color="#0284c7" />
        <KpiCard label="Articles vendus" value={kpi.soldItems.toString()} icon={Package} color="#475569" />
        <KpiCard label="Crédits actifs" value={kpi.activeCredits.toString()} icon={Users} color="#d97706" />
        <KpiCard
          label="Alertes stock"
          value={kpi.lowStockCount.toString()}
          icon={AlertTriangle}
          color={kpi.lowStockCount > 0 ? '#dc2626' : '#059669'}
          hint={kpi.lowStockCount > 0 ? 'À réapprovisionner' : 'Stock sain'}
        />
      </div>

      {/* Graphiques analytiques */}
      <div className="flex items-center justify-between pt-1">
        <h2 className="font-display text-sm font-bold uppercase tracking-wider text-slate-500">Analytique · 30 jours & Mois</h2>
        <div className="segmented" role="tablist" aria-label="Devise des graphiques">
          <button type="button" role="tab" aria-selected={chartCurrency === 'USD'} onClick={() => setChartCurrency('USD')} className="segmented-btn">USD</button>
          <button type="button" role="tab" aria-selected={chartCurrency === 'CDF'} onClick={() => setChartCurrency('CDF')} className="segmented-btn">CDF</button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="card p-4 sm:p-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-bold text-slate-800">CA et marge — 30 derniers jours ({chartCurrency})</h3>
            {showMargin && (
              <div className="flex items-center gap-3 text-[11px] font-medium text-slate-500">
                <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-[#0f7d82]" />CA</span>
                <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-[#10b981]" />Marge</span>
              </div>
            )}
          </div>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={dailyRevenue}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis dataKey="date" tick={{ fontSize: 10 }} axisLine={false} tickLine={false} tickFormatter={(v: unknown) => { const text = v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? ''); return text.length >= 6 ? text.slice(5) : text; }} />
              <YAxis tick={{ fontSize: 10 }} axisLine={false} tickLine={false} width={52} />
              <Tooltip
                formatter={(value: number) => formatCurrency(value, chartCurrency, chartDecimals)}
                labelFormatter={(label: string) => label}
              />
              <Bar dataKey="revenue" name="CA" fill="#0f7d82" radius={[4, 4, 0, 0]} />
              {showMargin && <Bar dataKey="margin" name="Marge" fill="#10b981" radius={[4, 4, 0, 0]} />}
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="card p-4 sm:p-5">
          <h3 className="font-display text-sm font-bold text-slate-800 mb-4">Mix de paiements (mois en cours · {chartCurrency})</h3>
          {paymentBreakdown.length > 0 ? (
            <ResponsiveContainer width="100%" height={240}>
              <PieChart>
                <Pie data={paymentBreakdown} dataKey="amount" nameKey="method" cx="50%" cy="50%" innerRadius={48} outerRadius={80} paddingAngle={2} label={(entry) => entry.method}>
                  {paymentBreakdown.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                </Pie>
                <Tooltip formatter={(value: number) => formatCurrency(value, chartCurrency, chartDecimals)} />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-[240px] flex items-center justify-center text-slate-400 text-sm">Aucune donnée pour {chartCurrency}</div>
          )}
        </div>
      </div>

      {/* Tableaux de synthèse */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="card overflow-hidden">
          <div className="border-b border-slate-200 px-4 py-3 flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-slate-800">Top 10 produits · {chartCurrency}</h3>
            <span className="text-[11px] font-medium text-slate-400">Mois en cours</span>
          </div>
          {topProducts.length > 0 ? (
            <div className="divide-y divide-slate-100">
              {topProducts.map((p, i) => (
                <div key={i} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="grid h-5 w-5 shrink-0 place-items-center rounded bg-slate-100 font-mono text-[11px] font-semibold text-slate-500">{i + 1}</span>
                    <span className="font-medium text-slate-800 truncate">{p.name}</span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 text-right">
                    <span className="text-xs text-slate-400">{p.qty} u.</span>
                    <span className="font-semibold text-slate-900 tabular-nums">{formatCurrency(p.revenue, chartCurrency, chartDecimals)}</span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-slate-400 text-sm text-center py-10">Aucune vente enregistrée</p>
          )}
        </div>

        <div className="card overflow-hidden">
          <div className="border-b border-slate-200 px-4 py-3 flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-slate-800">Dernières ventes</h3>
            <span className="text-[11px] font-medium text-slate-400">10 plus récentes</span>
          </div>
          {recentSales.length > 0 ? (
            <div className="divide-y divide-slate-100">
              {recentSales.map((s, i) => {
                const saleCur = s.currency_code || currency;
                return (
                  <div key={i} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="font-mono text-xs font-semibold text-slate-700 truncate">{s.ticket}</span>
                      <span className="text-xs text-slate-400">{String(s.date ?? '').slice(11, 16)}</span>
                    </div>
                    <span className="font-semibold text-slate-900 tabular-nums shrink-0">{formatCurrency(s.total, saleCur, saleCur === 'CDF' ? 0 : 2)}</span>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-slate-400 text-sm text-center py-10">Aucune vente enregistrée</p>
          )}
        </div>
      </div>
    </div>
  );
}
