import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RadioTower, Ban, CheckCircle2, AlertTriangle, Printer, RotateCcw, X, PlusCircle, Calendar } from 'lucide-react';
import { getDb, query, queryOne, execute, generateId, now } from '../db/localDb';
import { addAuditLog } from '../db/audit';
import { scheduleLocalTableSync } from '../db/syncEngine';
import { useAuth } from '../context/AuthContext';
import { formatCurrency, formatDate, formatDateTime, todayStr, canBackdateSale, toLubumbashiDateTimeInput, fromLubumbashiDateTimeInput, parseStoredDate } from '../lib/utils';
import { useSync } from '../context/SyncContext';
import ServiceHistoryBar from '../components/ServiceHistoryBar';
import type { CashSession, TelecomTransaction } from '../types';
import CustomerSelect, { type SelectedCustomer } from '../components/CustomerSelect';
import LoadingButton from '../components/LoadingButton';
import ServiceReceiptModal from '../components/ServiceReceiptModal';
import WorkingSessionBanner from '../components/WorkingSessionBanner';
import { resolveWorkingSession, type WorkingSession } from '../lib/workingSession';
import { getUserName, type ServiceReceiptInput } from '../lib/serviceReceipt';

type Currency = 'USD' | 'CDF';
type Operator = TelecomTransaction['operator'];
type PaymentMethod = TelecomTransaction['payment_method'];
interface MovementRow { currency_code: Currency; payment_method: string; direction: 'in' | 'out'; amount: number; original_amount: number | null }
const operators: { value: Operator; label: string; method: PaymentMethod }[] = [
  { value: 'airtel', label: 'Airtel', method: 'airtel_money' },
];
const paymentOptions: { value: PaymentMethod; label: string }[] = [
  { value: 'cash', label: 'Espèces' }, { value: 'airtel_money', label: 'Airtel Money' },
];

async function buildTelecomReceipt(row: TelecomTransaction): Promise<ServiceReceiptInput> {
  const label = row.service_type === 'units' ? 'Unités' : 'Megas';
  const op = row.operator.toUpperCase();
  const qty = Math.trunc(Number(row.quantity ?? row.face_value ?? 1));
  const cur = row.currency_code;
  return {
    title: `REÇU ${label.toUpperCase()} ${op}`,
    ticket: row.reference,
    date: row.created_at,
    sellerName: await getUserName(row.agent_user_id),
    customerName: row.customer_name || row.customer_phone || 'Client comptoir',
    details: [
      ...(row.customer_phone ? [{ label: 'Tél client', value: row.customer_phone }] : []),
      { label: 'Quantité', value: `${qty.toLocaleString('fr-FR')} ${label.toLowerCase()}` },
    ],
    lines: [{ name: `${label} ${op}${row.service_name && !/^(unités|megas) /i.test(row.service_name) ? ` ${row.service_name}` : ''}`, qty: 1, unitPrice: Number(row.sale_amount), total: Number(row.sale_amount) }],
    currency: cur,
    total: Number(row.sale_amount),
    payments: [{ method: row.payment_method, currency: cur, amount: Number(row.sale_amount) }],
    change: row.payment_method === 'cash' ? 0 : null,
    warning: 'Vérifier le reçu car les unités / Megas vendus ne sont ni échangés ni remboursés',
    cancelled: row.status === 'cancelled',
  };
}

export default function TelecomSalesPage() {
  const { user, store } = useAuth();
  const [session, setSession] = useState<CashSession | null>(null);
  const [sessionOptions, setSessionOptions] = useState<WorkingSession[]>([]);
  const [rows, setRows] = useState<TelecomTransaction[]>([]);
  const [balances, setBalances] = useState<Record<string, number>>({});
  const [unitStock, setUnitStock] = useState<Record<string, number>>({ units: 0, data_bundle: 0 });
  const [serviceType, setServiceType] = useState<'units' | 'data_bundle'>('units');
  const [operator, setOperator] = useState<Operator>('airtel');
  const [phone, setPhone] = useState('');
  const [customerNameInput, setCustomerNameInput] = useState('');
  const [serviceName, setServiceName] = useState('');
  const [faceValue, setFaceValue] = useState('');
  const [costAmount, setCostAmount] = useState('');
  const [saleAmount, setSaleAmount] = useState('');
  const [currency, setCurrency] = useState<Currency>('CDF');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'completed' | 'cancelled'>('all');
  const dataVersion = useSync((state) => state.dataVersion);
  const [busy, setBusy] = useState(false);
  const [customer, setCustomer] = useState<SelectedCustomer | null>(null);
  const submitLock = useRef(false); // verrou synchrone anti double-soumission
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [receipt, setReceipt] = useState<ServiceReceiptInput | null>(null);
  const [showStockModal, setShowStockModal] = useState(false);
  const [stockModalType, setStockModalType] = useState<'units' | 'data_bundle'>('units');
  const [stockModalMode, setStockModalMode] = useState<'reset' | 'add'>('reset');
  const [stockModalQty, setStockModalQty] = useState('');
  const [stockModalReason, setStockModalReason] = useState('');
  const [stockModalBusy, setStockModalBusy] = useState(false);
  const [stockModalError, setStockModalError] = useState('');
  const [stockSoldCounts, setStockSoldCounts] = useState<Record<'units' | 'data_bundle', number>>({ units: 0, data_bundle: 0 });
  const [backdateEnabled, setBackdateEnabled] = useState(false);
  const [customDateInput, setCustomDateInput] = useState(() => toLubumbashiDateTimeInput());
  const [backdateReason, setBackdateReason] = useState('');
  const [backdatingRow, setBackdatingRow] = useState<TelecomTransaction | null>(null);

  const load = useCallback(async () => {
    if (!user || !store) return;
    try {
      const resolved = await resolveWorkingSession(user, store.id);
      const active = resolved.session;
      setSession(active);
      setSessionOptions(resolved.options);
      // Tout le monde voit toutes les ventes du magasin, avec le nom du vendeur.
      const history = await query<TelecomTransaction>(
        'SELECT t.*, u.name AS agent_name FROM telecom_transactions t LEFT JOIN users u ON u.id = t.agent_user_id WHERE t.store_id = $1 ORDER BY t.created_at DESC LIMIT 200',
        [store.id]
      );
      setRows(history);
      const stockRows = await query<{ service_type: 'units' | 'data_bundle'; quantity: number }>(`SELECT service_type, quantity FROM telecom_stock WHERE store_id = $1 AND operator = 'airtel'`, [store.id]);
      setUnitStock({ units: Number(stockRows.find(r => r.service_type === 'units')?.quantity ?? 0), data_bundle: Number(stockRows.find(r => r.service_type === 'data_bundle')?.quantity ?? 0) });
      const countRows = await query<{ service_type: 'units' | 'data_bundle'; n: number | string }>(
        `SELECT service_type, COUNT(*) AS n FROM telecom_transactions WHERE store_id = $1 AND status = 'completed' GROUP BY service_type`,
        [store.id]
      );
      setStockSoldCounts({
        units: Number(countRows.find((r) => r.service_type === 'units')?.n ?? 0),
        data_bundle: Number(countRows.find((r) => r.service_type === 'data_bundle')?.n ?? 0),
      });
      if (!active) { setBalances({}); return; }
      const movements = await query<MovementRow>('SELECT currency_code, payment_method, direction, amount, original_amount FROM cash_movements WHERE cash_session_id = $1', [active.id]);
      const next: Record<string, number> = {};
      for (const code of ['USD', 'CDF'] as Currency[]) for (const method of ['cash', 'airtel_money', 'orange_money', 'mtn_momo', 'vodacom_money']) {
        next[`${method}_${code}`] = movements.filter(m => (m.currency_code || store.currency || 'CDF') === code && m.payment_method === method)
          .reduce((sum, m) => sum + (m.direction === 'in' ? 1 : -1) * (Number(m.original_amount || 0) || Number(m.amount || 0)), 0);
      }
      setBalances(next);
    } catch (err) {
      console.error('Erreur chargement ventes unités/Megas :', err);
      setError(`Impossible de charger les ventes unités/Megas : ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [user, store]);
  useEffect(() => { void load(); }, [load, dataVersion]); // recharge aussi quand les ventes des autres arrivent

  const visibleRows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows.filter(r => (statusFilter === 'all' || r.status === statusFilter)
      && (!needle || [r.customer_phone, r.customer_name, r.service_name, r.reference, r.operator, r.service_type, r.agent_name].some(v => String(v ?? '').toLowerCase().includes(needle))));
  }, [rows, search, statusFilter]);
  const todayRows = rows.filter(r => r.status === 'completed' && formatDate(r.created_at, 'yyyy-MM-dd') === todayStr());
  const todayUsd = todayRows.filter(r => r.currency_code === 'USD').reduce((sum, r) => sum + Number(r.sale_amount), 0);
  const todayCdf = todayRows.filter(r => r.currency_code === 'CDF').reduce((sum, r) => sum + Number(r.sale_amount), 0);
  const margin = Number(saleAmount || 0) - Number(costAmount || 0);
  if (!user) return null;
  if (!store) return <div className="card p-6 text-center text-sm text-slate-500">Aucune boutique active n’est chargée dans la base locale.</div>;
  if (!['owner', 'manager', 'seller'].includes(user.role)) return <div className="card p-6">Accès réservé au propriétaire, au gérant et aux agents de vente.</div>;
  const canBackdate = canBackdateSale(user.role);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitLock.current) return;
    submitLock.current = true; setBusy(true);
    try { await submitSale(); } finally { submitLock.current = false; setBusy(false); }
  };

  const submitSale = async () => {
    setError(''); setSuccess('');
    const quantity = Number(faceValue); const face = quantity; const cost = Number(costAmount); const sale = Number(saleAmount); const ref = reference.trim() || `TB-${Date.now()}`; const clientPhone = phone.trim();
    if (!session) { setError('Ouvre une session de caisse avant d’enregistrer une vente.'); return; }
    if (clientPhone && !/^[+0-9][0-9\s()-]{6,18}$/.test(clientPhone)) { setError('Vérifie le numéro du client ou laisse ce champ vide.'); return; }
    const effectiveServiceName = serviceName.trim() || (serviceType === 'units' ? 'Unités Airtel' : 'Megas Airtel');
    if (![face, cost, sale].every(Number.isFinite) || !Number.isInteger(quantity) || quantity <= 0 || cost < 0 || sale <= 0 || cost > sale) { setError('Vérifie les montants : valeur et vente positives, coût non négatif et coût inférieur ou égal au prix de vente.'); return; }
    const stockRow = await queryOne<{ id: string; quantity: number }>('SELECT id, quantity FROM telecom_stock WHERE store_id = $1 AND service_type = $2 AND operator = $3', [store.id, serviceType, operator]);
    if (!stockRow || Number(stockRow.quantity) < quantity) { setError(`Stock ${serviceType === 'units' ? 'unités' : 'Megas'} insuffisant. Disponible : ${Number(stockRow?.quantity ?? 0).toLocaleString('fr-FR')} unités.`); return; }
    if (await queryOne<{ id: string }>('SELECT id FROM telecom_transactions WHERE reference = $1', [ref])) { setError('Cette référence existe déjà. Vérifie le reçu de l’opérateur.'); return; }
    let timestamp = now();
    let isBackdated = false;
    let trimmedBackdateReason = '';
    if (backdateEnabled) {
      if (!canBackdate) { setError('Seul le propriétaire est autorisé à antidater une vente.'); return; }
      try {
        const utc = fromLubumbashiDateTimeInput(customDateInput);
        const parsed = parseStoredDate(utc);
        if (Number.isNaN(parsed.getTime()) || parsed.getUTCFullYear() < 2000) { setError('La date doit être valide et postérieure à l’an 2000.'); return; }
        if (parsed.getTime() > Date.now() + 120000) { setError('Une vente ne peut pas être datée dans le futur.'); return; }
        timestamp = utc;
      } catch (e) { setError(e instanceof Error ? e.message : 'Date personnalisée invalide.'); return; }
      trimmedBackdateReason = backdateReason.trim();
      if (!trimmedBackdateReason) { setError('Indiquez un motif obligatoire pour antidater cette vente.'); return; }
      isBackdated = true;
    }
    const id = generateId(); const incomingId = generateId();
    try {
      const db = await getDb();
      await db.exec('BEGIN');
      try {
        await db.query(`INSERT INTO telecom_transactions (id, store_id, cash_session_id, agent_user_id, service_type, operator, customer_phone, service_name, face_value, quantity, cost_amount, sale_amount, currency_code, payment_method, reference, status, notes, created_at, customer_id, customer_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'completed',$16,$17,$18,$19)`, [id, store.id, session.id, user.id, serviceType, operator, clientPhone, effectiveServiceName, face, quantity, cost, sale, currency, paymentMethod, ref, notes.trim(), timestamp, customer?.id ?? null, customer?.name || customerNameInput.trim()]);
        const sql = `INSERT INTO cash_movements (id, cash_session_id, movement_type, payment_method, amount, direction, reference_type, reference_id, user_id, reason, created_at, currency_code, original_amount, applied_rate) VALUES ($1,$2,'sale',$3,$4,$5,'telecom_transaction',$6,$7,$8,$9,$10,$4,1)`;
        await db.query(sql, [incomingId, session.id, paymentMethod, sale, 'in', id, user.id, `Vente ${serviceType === 'units' ? 'unités' : 'Megas'} ${operator.toUpperCase()} - paiement client`, timestamp, currency]);
        const currentStock = await db.query<{ quantity: number }>('SELECT quantity FROM telecom_stock WHERE id = $1', [stockRow.id]);
        if (Number(currentStock.rows[0]?.quantity ?? 0) < quantity) throw new Error('Le stock vient de changer et est insuffisant. Actualise la page avant de réessayer.');
        await db.query('UPDATE telecom_stock SET quantity = quantity - $1, updated_at = $2 WHERE id = $3 AND quantity >= $1', [quantity, now(), stockRow.id]);
        await db.exec('COMMIT');
      } catch (err) { await db.exec('ROLLBACK'); throw err; }
      for (const [table, recordId] of [['telecom_transactions', id], ['cash_movements', incomingId], ['telecom_stock', stockRow.id]]) {
        await db.query("INSERT INTO app_meta (key, value) VALUES ($1, 'upsert') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [`cloud_pending:${table}:${recordId}`]);
        scheduleLocalTableSync(table, recordId);
      }
      await addAuditLog(user, 'telecom_transaction', 'create', null, { id, serviceType, operator, faceValue: face, costAmount: cost, saleAmount: sale, currency, reference: ref, cashSessionId: session.id, created_at: timestamp, ...(isBackdated ? { backdated: true, backdate_reason: trimmedBackdateReason } : {}) });
      setSuccess(`Vente enregistrée. Marge brute estimée : ${formatCurrency(sale - cost, currency)}. Référence : ${ref}`);
      setPhone(''); setCustomerNameInput(''); setCustomer(null); setServiceName(''); setFaceValue(''); setCostAmount(''); setSaleAmount(''); setReference(''); setNotes('');
      setBackdateEnabled(false); setBackdateReason(''); setCustomDateInput(toLubumbashiDateTimeInput());
      await load();
      const saved = await queryOne<TelecomTransaction>('SELECT * FROM telecom_transactions WHERE id = $1', [id]);
      if (saved) setReceipt(await buildTelecomReceipt(saved)); // la vente est déjà enregistrée : le reçu s’ouvre pour impression
    } catch (err) { const msg = err instanceof Error ? err.message : String(err); setError(/unique|duplicate/i.test(msg) ? 'Référence déjà utilisée.' : `Vente non enregistrée : ${msg}`); }
  };

  const openStockModal = (type: 'units' | 'data_bundle' = serviceType) => {
    setStockModalType(type);
    setStockModalMode('reset');
    setStockModalQty(String(unitStock[type] ?? 0));
    setStockModalReason('');
    setStockModalError('');
    setShowStockModal(true);
  };

  const saveTelecomStock = async (event: FormEvent) => {
    event.preventDefault();
    if (!user || !store || stockModalBusy) return;
    setStockModalError('');
    setError('');
    setSuccess('');

    const rawAmount = Number(stockModalQty);
    if (!Number.isFinite(rawAmount) || !Number.isInteger(rawAmount) || rawAmount < 0) {
      setStockModalError('Saisis un nombre entier positif ou zéro.');
      return;
    }
    if (stockModalMode === 'add' && rawAmount <= 0) {
      setStockModalError('Pour un ajout au stock, saisis une quantité supérieure à 0.');
      return;
    }

    const existing = await queryOne<{ id: string; quantity: number; initial_quantity: number }>(
      "SELECT id, quantity, initial_quantity FROM telecom_stock WHERE store_id=$1 AND service_type=$2 AND operator='airtel'",
      [store.id, stockModalType]
    );
    const soldCount = stockSoldCounts[stockModalType] ?? 0;
    const isResettingWithHistory = stockModalMode === 'reset' && Boolean(existing) && soldCount > 0;

    if (isResettingWithHistory && !['owner', 'manager'].includes(user.role)) {
      setStockModalError('Seul le propriétaire ou le gérant peut réinitialiser un stock ayant déjà des ventes.');
      return;
    }

    const reason = stockModalReason.trim();
    if (isResettingWithHistory && !reason) {
      setStockModalError('Indique un motif (ex. nouveau lot, inventaire réel, correction).');
      return;
    }

    const prevQty = Number(existing?.quantity ?? 0);
    const nextQty = stockModalMode === 'add' ? prevQty + rawAmount : rawAmount;
    const nextInitial = stockModalMode === 'add'
      ? Number(existing?.initial_quantity ?? 0) + rawAmount
      : rawAmount;
    const id = existing?.id ?? generateId();
    const timestamp = now();

    setStockModalBusy(true);
    try {
      await execute(
        `INSERT INTO telecom_stock (id,store_id,service_type,operator,quantity,initial_quantity,created_by,updated_at)
         VALUES ($1,$2,$3,'airtel',$4,$5,$6,$7)
         ON CONFLICT (store_id,service_type,operator)
         DO UPDATE SET quantity=EXCLUDED.quantity,initial_quantity=EXCLUDED.initial_quantity,updated_at=EXCLUDED.updated_at`,
        [id, store.id, stockModalType, nextQty, nextInitial, user.id, timestamp]
      );
      await execute(
        "INSERT INTO app_meta (key,value) VALUES ($1,'upsert') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value",
        [`cloud_pending:telecom_stock:${id}`]
      );
      scheduleLocalTableSync('telecom_stock', id);
      await addAuditLog(
        user,
        'telecom_stock',
        stockModalMode === 'add' ? 'restock' : existing ? 'reset' : 'set_initial',
        existing ? { id, service_type: stockModalType, quantity: prevQty, initial_quantity: Number(existing.initial_quantity ?? 0) } : null,
        { id, service_type: stockModalType, quantity: nextQty, initial_quantity: nextInitial, added: stockModalMode === 'add' ? rawAmount : null, reason: reason || null, sold_count: soldCount }
      );

      const typeLabel = stockModalType === 'units' ? 'unités' : 'Megas';
      setSuccess(
        stockModalMode === 'add'
          ? `Stock ${typeLabel} augmenté de ${rawAmount.toLocaleString('fr-FR')} (nouveau total : ${nextQty.toLocaleString('fr-FR')}).`
          : `Stock ${typeLabel} réinitialisé et redéfini à ${nextQty.toLocaleString('fr-FR')} unités.`
      );
      setShowStockModal(false);
      await load();
    } catch (err) {
      setStockModalError(`Stock non enregistré : ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setStockModalBusy(false);
    }
  };

  const cancel = async (row: TelecomTransaction) => {
    if (!['owner', 'manager'].includes(user.role) || row.status !== 'completed') return;
    const reason = window.prompt(`Motif obligatoire pour annuler ${row.reference} :`);
    if (!reason?.trim() || !window.confirm('Confirmer l’annulation ? Les mouvements inverses seront conservés dans l’historique.')) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const db = await getDb(); const timestamp = now(); const reversalIds: string[] = [];
      await db.exec('BEGIN');
      try {
        const current = await db.query<{ status: string }>('SELECT status FROM telecom_transactions WHERE id = $1', [row.id]);
        if (current.rows[0]?.status !== 'completed') throw new Error('Cette vente est déjà annulée. Actualise la page.');
        const original = await db.query<{ cash_session_id: string; payment_method: string; amount: number; direction: 'in'|'out'; user_id: string; currency_code: string }>("SELECT cash_session_id, payment_method, amount, direction, user_id, currency_code FROM cash_movements WHERE reference_type = 'telecom_transaction' AND reference_id = $1", [row.id]);
        if (original.rows.length !== 1) throw new Error('L’écriture de caisse d’origine est absente ou ambiguë. Annulation bloquée pour protéger la caisse.');
        for (const movement of original.rows) {
          const reversalId = generateId(); reversalIds.push(reversalId);
          await db.query(`INSERT INTO cash_movements (id, cash_session_id, movement_type, payment_method, amount, direction, reference_type, reference_id, user_id, reason, created_at, currency_code, original_amount, applied_rate) VALUES ($1,$2,'adjustment',$3,$4,$5,'telecom_cancellation',$6,$7,$8,$9,$10,$4,1)`, [reversalId, movement.cash_session_id, movement.payment_method, movement.amount, movement.direction === 'in' ? 'out' : 'in', row.id, user.id, `Annulation vente télécom : ${reason.trim()}`, timestamp, movement.currency_code]);
        }
        await db.query("UPDATE telecom_transactions SET status = 'cancelled', cancel_reason = $1, cancelled_by = $2, cancelled_at = $3 WHERE id = $4", [reason.trim(), user.id, timestamp, row.id]);
        const stock = await db.query<{ id: string }>("SELECT id FROM telecom_stock WHERE store_id=$1 AND service_type=$2 AND operator=$3", [store.id, row.service_type, row.operator]);
        if (stock.rows[0]) await db.query('UPDATE telecom_stock SET quantity = quantity + $1, updated_at = $2 WHERE id = $3', [Math.trunc(Number(row.quantity ?? 1)), timestamp, stock.rows[0].id]);
        await db.exec('COMMIT');
      } catch (err) { await db.exec('ROLLBACK'); throw err; }
      const stockId = await queryOne<{id:string}>("SELECT id FROM telecom_stock WHERE store_id=$1 AND service_type=$2 AND operator=$3", [store.id,row.service_type,row.operator]);
      if (stockId) { await db.query("INSERT INTO app_meta (key,value) VALUES ($1,'upsert') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value", [`cloud_pending:telecom_stock:${stockId.id}`]); scheduleLocalTableSync('telecom_stock', stockId.id); }
      for (const rid of reversalIds) { await db.query("INSERT INTO app_meta (key, value) VALUES ($1, 'upsert') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [`cloud_pending:cash_movements:${rid}`]); scheduleLocalTableSync('cash_movements', rid); }
      await db.query("INSERT INTO app_meta (key, value) VALUES ($1, 'upsert') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [`cloud_pending:telecom_transactions:${row.id}`]); scheduleLocalTableSync('telecom_transactions', row.id);
      await addAuditLog(user, 'telecom_transaction', 'cancel', { id: row.id, status: 'completed' }, { id: row.id, status: 'cancelled', reason: reason.trim() });
      setSuccess(`Vente ${row.reference} annulée avec écritures inverses.`); await load();
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  };

  const labelOperator = (value: string) => operators.find(o => o.value === value)?.label ?? value;
  return <div className="space-y-5">
    <WorkingSessionBanner session={session as WorkingSession | null} userId={user.id} />
    <div className="page-header">
      <div>
        <h1 className="page-title flex items-center gap-2.5"><RadioTower className="h-6 w-6 text-primary-600" /> Vente d’unités & Megas</h1>
        <p className="page-subtitle">Ventes Airtel : quantité / valeur, coût d’achat et prix reçu.</p>
      </div>
      <button type="button" onClick={() => openStockModal(serviceType)} className="btn-secondary shrink-0"><RotateCcw className="h-4 w-4" /> Gérer / Réinitialiser le stock</button>
    </div>
    {error && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"><AlertTriangle className="mr-2 inline h-4 w-4" />{error}</div>}
    {success && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700"><CheckCircle2 className="mr-2 inline h-4 w-4" />{success}</div>}
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {(['cash','airtel_money'] as const).map(method => <div key={method} className="card p-4"><p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{({cash:'Espèces disponibles',airtel_money:'Solde e-float Airtel'})[method]} · USD</p><p className="mt-1.5 font-display text-xl font-bold text-slate-900 tabular-nums">{formatCurrency(balances[`${method}_USD`] ?? 0, 'USD')}</p><p className="mt-1 text-xs text-slate-500 tabular-nums">CDF : {formatCurrency(balances[`${method}_CDF`] ?? 0, 'CDF')}</p></div>)}
      <div className="card p-4"><p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Stock unités disponible</p><p className="mt-1.5 font-display text-xl font-bold text-slate-900 tabular-nums">{unitStock.units.toLocaleString('fr-FR')} unités</p></div>
      <div className="card p-4"><p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Stock Megas disponible</p><p className="mt-1.5 font-display text-xl font-bold text-slate-900 tabular-nums">{unitStock.data_bundle.toLocaleString('fr-FR')} unités</p></div>
    </div>
    <form onSubmit={submit} className="card p-4 sm:p-5">
      <div className="segmented mb-4" role="tablist" aria-label="Type de produit télécom">
        <button type="button" role="tab" aria-selected={serviceType === 'units'} onClick={() => setServiceType('units')} className={`segmented-btn ${serviceType === 'units' ? 'segmented-btn-active' : ''}`}>Vente d’unités</button>
        <button type="button" role="tab" aria-selected={serviceType === 'data_bundle'} onClick={() => setServiceType('data_bundle')} className={`segmented-btn ${serviceType === 'data_bundle' ? 'segmented-btn-active' : ''}`}>Vente de Megas / Data</button>
      </div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <div className="text-sm font-medium text-slate-700"><span>Opérateur</span><div className="input mt-1 bg-slate-50 font-semibold">Airtel</div></div>
        <CustomerSelect value={customer} phoneHint={phone} onSelect={(c) => { setCustomer(c); if (c) { setPhone(c.phone); setCustomerNameInput(c.name); } }} />
        <label className="text-sm font-medium text-slate-700">Nom du client (facultatif)<input className="input mt-1" value={customerNameInput} onChange={e => setCustomerNameInput(e.target.value)} maxLength={120} placeholder="Nom qui apparaîtra sur le reçu" /></label>
        <label className="text-sm font-medium text-slate-700">Téléphone client (facultatif)<input className="input mt-1 font-mono" value={phone} onChange={e => setPhone(e.target.value)} maxLength={24} placeholder="+243…" /></label>
        <label className="text-sm font-medium text-slate-700">Nom / quantité (facultatif)<input className="input mt-1" value={serviceName} onChange={e => setServiceName(e.target.value)} maxLength={120} placeholder="Ex. 5000" /></label>
        <label className="text-sm font-medium text-slate-700">{serviceType === 'units' ? 'Quantité d’unités vendues *' : 'Quantité de Megas vendus (en unités) *'}<input className="input mt-1 tabular-nums" type="number" min="1" step="1" value={faceValue} onChange={e => setFaceValue(e.target.value)} required /></label>
        <label className="text-sm font-medium text-slate-700">Coût d’achat du stock vendu *<input className="input mt-1 tabular-nums" type="number" min="0" step="0.01" value={costAmount} onChange={e => setCostAmount(e.target.value)} required /></label>
        <label className="text-sm font-medium text-slate-700">Prix payé par le client *<input className="input mt-1 tabular-nums" type="number" min="0.01" step="0.01" value={saleAmount} onChange={e => setSaleAmount(e.target.value)} required /></label>
        <label className="text-sm font-medium text-slate-700">Devise<select className="input mt-1" value={currency} onChange={e => setCurrency(e.target.value as Currency)}><option value="CDF">CDF</option><option value="USD">USD</option></select></label>
        <label className="text-sm font-medium text-slate-700">Mode de paiement reçu<select className="input mt-1" value={paymentMethod} onChange={e => setPaymentMethod(e.target.value as PaymentMethod)}>{paymentOptions.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}</select></label>
        <label className="text-sm font-medium text-slate-700">Référence (facultatif)<input className="input mt-1 font-mono" value={reference} onChange={e => setReference(e.target.value)} maxLength={100} placeholder="Générée automatiquement si vide" /></label>
      </div>
      {canBackdate && (
        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2.5">
          <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-semibold text-slate-800">
            <span className="flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5 text-amber-600" />
              Antidater la vente (Propriétaire)
            </span>
            <input
              type="checkbox"
              checked={backdateEnabled}
              onChange={(e) => setBackdateEnabled(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-primary-600"
            />
          </label>
          {backdateEnabled && (
            <div className="grid gap-3 pt-1 sm:grid-cols-2">
              <input
                type="datetime-local"
                value={customDateInput}
                max={toLubumbashiDateTimeInput()}
                onChange={(e) => setCustomDateInput(e.target.value)}
                aria-label="Date et heure personnalisées de la vente"
                className="input tabular-nums"
              />
              <input
                type="text"
                value={backdateReason}
                onChange={(e) => setBackdateReason(e.target.value)}
                placeholder="Motif obligatoire (ex. Vente du mois passé)"
                maxLength={200}
                className="input"
              />
            </div>
          )}
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4"><p className={`text-sm font-semibold tabular-nums ${margin < 0 ? 'text-error-600' : 'text-success-600'}`}>Marge brute estimée : {formatCurrency(margin, currency)}<span className="block text-xs font-normal text-slate-500">Calcul : prix reçu − coût d’achat. Le nombre d’unités vendu est déduit du stock unités/Megas, séparément du solde e-float Airtel.</span></p><LoadingButton className="btn-primary" type="submit" loading={busy} loadingText="Enregistrement…" disabled={!session}>Enregistrer la vente</LoadingButton></div>
      {!session && <p className="mt-3 text-xs text-amber-700">Ouvre une session de caisse pour enregistrer une vente.</p>}
    </form>
    <div className="card overflow-hidden"><div className="px-4 pt-4 pb-0"><h2 className="font-display text-base font-bold text-slate-900">Historique des recharges</h2><p className="mt-0.5 text-xs text-slate-500">Toutes les ventes du magasin, de tous les vendeurs (propriétaire, gérant, vendeuses).</p></div>
      <ServiceHistoryBar
        summary={<>Ventes du jour : <strong>{formatCurrency(todayUsd, 'USD', 2)}</strong> · <strong>{formatCurrency(todayCdf, 'CDF', 0)}</strong> · {todayRows.length} opération{todayRows.length > 1 ? 's' : ''} · {rows.length} au total</>}
        search={search} onSearch={setSearch} placeholder="Téléphone, client, vendeur, référence…"
        filter={statusFilter} onFilter={(v) => setStatusFilter(v as 'all' | 'completed' | 'cancelled')}
        filters={[{ value: 'all', label: 'Toutes' }, { value: 'completed', label: 'Réussies' }, { value: 'cancelled', label: 'Annulées' }]}
      />
      <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th className="px-4 py-2.5 text-left">Date</th><th className="px-4 py-2.5 text-left">Type / opérateur</th><th className="px-4 py-2.5 text-left">Client</th><th className="px-4 py-2.5 text-left">Vendeur</th><th className="px-4 py-2.5 text-left">Référence</th><th className="px-4 py-2.5 text-right">Coût</th><th className="px-4 py-2.5 text-right">Vente</th><th className="px-4 py-2.5 text-right">Marge</th><th className="px-4 py-2.5 text-left">Statut</th><th className="sticky right-0 z-10 border-l border-slate-200 bg-slate-50 px-4 py-2.5 text-center dark:border-[#212e37] dark:bg-[#162027]">Action</th></tr></thead><tbody>{visibleRows.map(r => <tr key={r.id}><td className="whitespace-nowrap px-4 py-2.5 text-xs text-slate-500 tabular-nums">{formatDateTime(r.created_at)}</td><td className="px-4 py-2.5"><span className="font-medium text-slate-900">{r.service_type === 'units' ? 'Unités' : 'Megas / Data'}</span><div className="text-xs text-slate-500">{labelOperator(r.operator)} · {r.service_name}</div></td><td className="whitespace-nowrap px-4 py-2.5">{r.customer_name && <span className="block font-medium text-slate-900">{r.customer_name}</span>}<span className="font-mono text-xs text-slate-500">{r.customer_phone}</span></td><td className="whitespace-nowrap px-4 py-2.5 text-xs text-slate-600">{r.agent_name || '—'}</td><td className="px-4 py-2.5 font-mono text-xs text-slate-700">{r.reference}</td><td className="whitespace-nowrap px-4 py-2.5 text-right text-slate-600 tabular-nums">{formatCurrency(r.cost_amount, r.currency_code)}</td><td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold text-slate-900 tabular-nums">{formatCurrency(r.sale_amount, r.currency_code)}</td><td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold text-success-600 tabular-nums">{formatCurrency(r.sale_amount - r.cost_amount, r.currency_code)}</td><td className="px-4 py-2.5">{r.status === 'cancelled' ? <><span className="badge-error">Annulée</span>{r.cancel_reason && <div className="mt-0.5 text-xs text-slate-400">{r.cancel_reason}</div>}</> : <span className="badge-success">Réussie</span>}</td><td className="sticky right-0 z-10 whitespace-nowrap border-l border-slate-200 bg-white px-3 py-2.5 text-center dark:border-[#212e37] dark:bg-[#121a20]"><div className="inline-flex items-center gap-2"><button type="button" onClick={() => void buildTelecomReceipt(r).then(setReceipt)} className="text-xs font-semibold text-primary-700 hover:underline"><Printer className="mr-1 inline h-3.5 w-3.5"/>Reçu</button>{canBackdate && r.status !== 'cancelled' && <button type="button" onClick={() => setBackdatingRow(r)} title="Modifier la date (antidater)" className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200"><Calendar className="h-3.5 w-3.5"/>Antidater</button>}{r.status === 'completed' && ['owner','manager'].includes(user.role) && <button type="button" disabled={busy} onClick={() => void cancel(r)} className="text-xs font-semibold text-error-600 hover:underline disabled:opacity-50"><Ban className="mr-1 inline h-3.5 w-3.5"/>Annuler</button>}</div></td></tr>)}{visibleRows.length === 0 && <tr><td colSpan={10} className="p-10 text-center text-sm text-slate-400">Aucune recharge à afficher.</td></tr>}</tbody></table></div></div>
    {receipt && <ServiceReceiptModal input={receipt} onClose={() => setReceipt(null)} />}
    {backdatingRow && (
      <BackdateTelecomModal
        row={backdatingRow}
        onClose={() => setBackdatingRow(null)}
        onSaved={async (updated, openReceipt) => {
          setBackdatingRow(null);
          setSuccess(`Date de la vente ${updated.reference} modifiée au ${formatDateTime(updated.created_at)}.`);
          await load();
          if (openReceipt) setReceipt(await buildTelecomReceipt(updated));
        }}
      />
    )}
    {showStockModal && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px] animate-fade-in" onClick={() => { if (!stockModalBusy) setShowStockModal(false); }}>
        <form onSubmit={saveTelecomStock} onClick={(e) => e.stopPropagation()} className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl animate-scale-in">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <h2 className="font-display text-base font-bold text-slate-900">Gérer le stock unités / Megas</h2>
            <button type="button" onClick={() => setShowStockModal(false)} disabled={stockModalBusy} aria-label="Fermer" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="space-y-4 p-5">
            <div>
              <span className="label">Type de stock Airtel</span>
              <div className="segmented mt-1 w-full">
                <button type="button" onClick={() => { setStockModalType('units'); setStockModalQty(stockModalMode === 'reset' ? String(unitStock.units ?? 0) : ''); setStockModalError(''); }} className={`segmented-btn flex-1 ${stockModalType === 'units' ? 'segmented-btn-active' : ''}`}>Unités ({unitStock.units.toLocaleString('fr-FR')})</button>
                <button type="button" onClick={() => { setStockModalType('data_bundle'); setStockModalQty(stockModalMode === 'reset' ? String(unitStock.data_bundle ?? 0) : ''); setStockModalError(''); }} className={`segmented-btn flex-1 ${stockModalType === 'data_bundle' ? 'segmented-btn-active' : ''}`}>Megas ({unitStock.data_bundle.toLocaleString('fr-FR')})</button>
              </div>
              <p className="mt-1.5 text-xs text-slate-500">
                Stock actuel : <strong className="text-slate-900 tabular-nums">{unitStock[stockModalType].toLocaleString('fr-FR')}</strong> · {stockSoldCounts[stockModalType]} vente{stockSoldCounts[stockModalType] > 1 ? 's' : ''} enregistrée{stockSoldCounts[stockModalType] > 1 ? 's' : ''}.
              </p>
            </div>

            <div>
              <span className="label">Action</span>
              <div className="mt-1 grid grid-cols-2 gap-2">
                <button type="button" onClick={() => { setStockModalMode('reset'); setStockModalQty(String(unitStock[stockModalType] ?? 0)); setStockModalError(''); }} className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${stockModalMode === 'reset' ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                  <RotateCcw className="h-3.5 w-3.5" /> Réinitialiser / Redéfinir
                </button>
                <button type="button" onClick={() => { setStockModalMode('add'); setStockModalQty(''); setStockModalError(''); }} className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${stockModalMode === 'add' ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                  <PlusCircle className="h-3.5 w-3.5" /> Ajouter au stock
                </button>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label className="label" htmlFor="telecom-stock-qty">
                  {stockModalMode === 'reset' ? 'Nouveau stock total *' : 'Quantité à ajouter *'}
                </label>
                {stockModalMode === 'reset' && (
                  <button type="button" onClick={() => setStockModalQty('0')} className="text-xs font-semibold text-error-600 hover:underline">
                    Remettre à 0
                  </button>
                )}
              </div>
              <input
                id="telecom-stock-qty"
                type="number"
                min={stockModalMode === 'add' ? 1 : 0}
                step="1"
                value={stockModalQty}
                onChange={(e) => setStockModalQty(e.target.value)}
                className="input mt-1 tabular-nums"
                placeholder="Ex. 50000"
                required
              />
              {stockModalMode === 'add' && Number.isInteger(Number(stockModalQty)) && Number(stockModalQty) > 0 && (
                <p className="mt-1 text-xs text-slate-500 tabular-nums">
                  Nouveau stock estimé : <strong className="text-slate-900">{(unitStock[stockModalType] + Number(stockModalQty)).toLocaleString('fr-FR')}</strong>
                </p>
              )}
            </div>

            <div>
              <label className="label" htmlFor="telecom-stock-reason">
                Motif {stockModalMode === 'reset' && stockSoldCounts[stockModalType] > 0 ? '*' : '(facultatif)'}
              </label>
              <input
                id="telecom-stock-reason"
                type="text"
                maxLength={160}
                value={stockModalReason}
                onChange={(e) => setStockModalReason(e.target.value)}
                className="input mt-1"
                placeholder={stockModalMode === 'reset' ? 'Ex. Nouveau lot / Inventaire physique' : 'Ex. Approvisionnement Airtel'}
              />
              {stockModalMode === 'reset' && stockSoldCounts[stockModalType] > 0 && (
                <p className="mt-1 text-xs text-amber-700">
                  L’historique des ventes est conservé. Cette réinitialisation est enregistrée dans le journal d’audit.
                </p>
              )}
            </div>

            {stockModalError && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs text-red-700" role="alert">
                {stockModalError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowStockModal(false)} disabled={stockModalBusy} className="btn-secondary">Annuler</button>
              <LoadingButton type="submit" loading={stockModalBusy} loadingText="Enregistrement…" className="btn-primary">
                {stockModalMode === 'reset' ? 'Enregistrer le nouveau stock' : 'Ajouter au stock'}
              </LoadingButton>
            </div>
          </div>
        </form>
      </div>
    )}
  </div>;
}

function BackdateTelecomModal({
  row,
  onClose,
  onSaved,
}: {
  row: TelecomTransaction;
  onClose: () => void;
  onSaved: (updated: TelecomTransaction, openReceipt: boolean) => void | Promise<void>;
}) {
  const { user } = useAuth();
  const [dateInput, setDateInput] = useState(() => toLubumbashiDateTimeInput(row.created_at));
  const [reason, setReason] = useState('');
  const [openReceiptAfter, setOpenReceiptAfter] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const maxDateInput = toLubumbashiDateTimeInput();

  const handleSave = async () => {
    if (!user) return;
    if (user.role !== 'owner') {
      setError('Seul le propriétaire est autorisé à antidater un reçu.');
      return;
    }
    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      setError('Le motif de modification de la date est obligatoire.');
      return;
    }
    let utcDate = '';
    try {
      utcDate = fromLubumbashiDateTimeInput(dateInput);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Date et heure invalides.');
      return;
    }
    const parsed = parseStoredDate(utcDate);
    if (Number.isNaN(parsed.getTime()) || parsed.getUTCFullYear() < 2000) {
      setError('La date doit être valide et postérieure à l’an 2000.');
      return;
    }
    if (parsed.getTime() > Date.now() + 120000) {
      setError('Un reçu ne peut pas être daté dans le futur.');
      return;
    }
    if (utcDate === row.created_at) {
      setError('La nouvelle date est identique à la date actuelle du reçu.');
      return;
    }

    setError('');
    setSaving(true);
    try {
      const db = await getDb();
      let cashIds: string[] = [];
      await db.exec('BEGIN');
      try {
        const current = await db.query<{ id: string; status: string }>('SELECT id, status FROM telecom_transactions WHERE id = $1', [row.id]);
        if (!current.rows[0]) throw new Error('Vente introuvable.');
        if (current.rows[0].status === 'cancelled') throw new Error('Une vente annulée ne peut pas être antidatée.');
        await db.query('UPDATE telecom_transactions SET created_at = $1 WHERE id = $2', [utcDate, row.id]);
        const cashRows = await db.query<{ id: string }>(
          "SELECT id FROM cash_movements WHERE reference_type = 'telecom_transaction' AND reference_id = $1",
          [row.id]
        );
        cashIds = cashRows.rows.map((r) => r.id);
        if (cashIds.length > 0) {
          await db.query(
            "UPDATE cash_movements SET created_at = $1 WHERE reference_type = 'telecom_transaction' AND reference_id = $2",
            [utcDate, row.id]
          );
        }
        await db.exec('COMMIT');
      } catch (err) {
        await db.exec('ROLLBACK');
        throw err;
      }

      for (const [table, recordId] of [
        ['telecom_transactions', row.id] as const,
        ...cashIds.map((cid) => ['cash_movements', cid] as const),
      ]) {
        await db.query(
          "INSERT INTO app_meta (key, value) VALUES ($1, 'upsert') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
          [`cloud_pending:${table}:${recordId}`]
        );
        scheduleLocalTableSync(table, recordId);
      }

      const updated: TelecomTransaction = { ...row, created_at: utcDate };
      await addAuditLog(
        user,
        'telecom_transaction',
        'backdate',
        row,
        { ...updated, previous_created_at: row.created_at, reason: trimmedReason }
      );
      await onSaved(updated, openReceiptAfter);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Impossible de modifier la date du reçu.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px] animate-fade-in" onClick={() => { if (!saving) onClose(); }}>
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl animate-scale-in" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">Antidater le reçu {row.service_type === 'units' ? 'unités' : 'Megas'}</h2>
            <p className="font-mono text-xs text-slate-500">{row.reference}</p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Fermer" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Client :</span>
              <strong className="text-slate-900">{row.customer_name || row.customer_phone || 'Client comptoir'}</strong>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Date actuelle :</span>
              <span className="font-semibold text-slate-800 tabular-nums">{formatDateTime(row.created_at)}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Montant :</span>
              <span className="font-bold text-slate-900 tabular-nums">{formatCurrency(row.sale_amount, row.currency_code)}</span>
            </div>
          </div>

          <div>
            <label className="label">Nouvelle date et heure du reçu</label>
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
              placeholder="Ex. Facture unités du mois passé à envoyer au client"
              maxLength={200}
              className="input"
            />
          </div>

          <div className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
            Réservé au propriétaire : la date du reçu et de son écriture de caisse sera mise à jour, avec trace obligatoire dans l’audit.
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={openReceiptAfter}
              onChange={(e) => setOpenReceiptAfter(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-primary-600"
            />
            Ouvrir le reçu juste après pour l’envoyer ou l’imprimer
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
