import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Smartphone, RefreshCw, Search, AlertTriangle, CheckCircle2, Ban, Printer } from 'lucide-react';
import { getDb, query, queryOne, generateId, now } from '../db/localDb';
import { addAuditLog } from '../db/audit';
import { scheduleLocalTableSync } from '../db/syncEngine';
import { useAuth } from '../context/AuthContext';
import { formatCurrency, formatDate, formatDateTime, todayStr } from '../lib/utils';
import { useSync } from '../context/SyncContext';
import ServiceHistoryBar from '../components/ServiceHistoryBar';
import type { AirtelTransaction, CashSession } from '../types';
import CustomerSelect, { type SelectedCustomer } from '../components/CustomerSelect';
import LoadingButton from '../components/LoadingButton';
import ServiceReceiptModal from '../components/ServiceReceiptModal';
import WorkingSessionBanner from '../components/WorkingSessionBanner';
import { resolveWorkingSession, type WorkingSession } from '../lib/workingSession';
import { getUserName, type ServiceReceiptInput } from '../lib/serviceReceipt';

type Currency = 'USD' | 'CDF';
type Operation = 'cash_in' | 'cash_out';
interface BalanceRow { currency_code: Currency; payment_method: string; direction: 'in' | 'out'; movement_type: string; amount: number; original_amount: number | null }

async function buildAirtelReceipt(t: AirtelTransaction): Promise<ServiceReceiptInput> {
  const deposit = t.operation_type === 'cash_in';
  const amount = Number(t.amount);
  return {
    title: deposit ? 'REÇU AIRTEL MONEY - DÉPÔT' : 'REÇU AIRTEL MONEY - RETRAIT',
    ticket: t.reference,
    date: t.created_at,
    sellerName: await getUserName(t.agent_user_id),
    customerName: t.customer_name || t.customer_phone || 'Client comptoir',
    details: [
      ...(t.customer_phone ? [{ label: 'Tél client', value: t.customer_phone }] : []),
      ...(Number(t.commission) > 0 ? [{ label: 'Commission', value: formatCurrency(Number(t.commission), t.currency_code) }] : []),
    ],
    lines: [{ name: deposit ? 'Dépôt Airtel Money (Cash In)' : 'Retrait Airtel Money (Cash Out)', qty: 1, unitPrice: amount, total: amount }],
    currency: t.currency_code,
    total: amount,
    payments: [{ method: 'cash', currency: t.currency_code, amount, labelOverride: `${deposit ? 'Espèces reçues' : 'Espèces remises'} (${t.currency_code})` }],
    change: null,
    warning: 'Vérifier le reçu et le SMS Airtel Money avant de quitter le comptoir',
    cancelled: t.status === 'cancelled',
  };
}

export default function AirtelMoneyPage() {
  const { user, store } = useAuth();
  const [session, setSession] = useState<CashSession | null>(null);
  const [sessionOptions, setSessionOptions] = useState<WorkingSession[]>([]);
  const [transactions, setTransactions] = useState<AirtelTransaction[]>([]);
  const [balances, setBalances] = useState<Record<string, number>>({});
  const [operation, setOperation] = useState<Operation>('cash_in');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<Currency>('CDF');
  const [reference, setReference] = useState('');
  const [commission, setCommission] = useState('0');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [customer, setCustomer] = useState<SelectedCustomer | null>(null);
  const submitLock = useRef(false); // verrou synchrone anti double-soumission
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'completed' | 'cancelled'>('all');
  const dataVersion = useSync((state) => state.dataVersion);
  const [receipt, setReceipt] = useState<ServiceReceiptInput | null>(null);

  const load = useCallback(async () => {
    if (!user || !store) return;
    const resolved = await resolveWorkingSession(user, store.id);
    const active = resolved.session;
    setSession(active);
    setSessionOptions(resolved.options);
    // Tout le monde voit toutes les opérations du magasin, avec le nom du vendeur.
    const transactionRows = await query<AirtelTransaction>(
      'SELECT t.*, u.name AS agent_name FROM airtel_transactions t LEFT JOIN users u ON u.id = t.agent_user_id WHERE t.store_id = $1 ORDER BY t.created_at DESC LIMIT 200',
      [store.id]
    );
    setTransactions(transactionRows);
    if (!active) { setBalances({}); return; }
    const rows = await query<BalanceRow>('SELECT currency_code, payment_method, direction, movement_type, amount, original_amount FROM cash_movements WHERE cash_session_id = $1', [active.id]);
    const next: Record<string, number> = {};
    for (const code of ['USD', 'CDF'] as Currency[]) for (const method of ['cash', 'airtel_money']) {
      next[`${method}_${code}`] = rows.filter(r => (r.currency_code || store?.currency || 'CDF') === code && (r.payment_method || 'cash') === method)
        .reduce((sum, r) => sum + (r.direction === 'in' ? 1 : -1) * (Number(r.original_amount || 0) || Number(r.amount || 0)), 0);
    }
    setBalances(next);
  }, [user, store, store?.id, store?.currency]);

  useEffect(() => { void load(); }, [load, dataVersion]); // recharge aussi quand les opérations des autres arrivent

  const visibleTransactions = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return transactions.filter(t => (statusFilter === 'all' || t.status === statusFilter)
      && (!needle || [t.customer_name, t.customer_phone, t.reference, t.operation_type, t.agent_name].some(v => String(v ?? '').toLowerCase().includes(needle))));
  }, [transactions, search, statusFilter]);
  const todayTransactions = transactions.filter(t => t.status === 'completed' && formatDate(t.created_at, 'yyyy-MM-dd') === todayStr());
  const todayUsd = todayTransactions.filter(t => t.currency_code === 'USD').reduce((sum, t) => sum + Number(t.amount), 0);
  const todayCdf = todayTransactions.filter(t => t.currency_code === 'CDF').reduce((sum, t) => sum + Number(t.amount), 0);

  if (!user || !store) return null;
  if (!['owner', 'manager', 'seller'].includes(user.role)) return <div className="card p-6">Accès réservé au propriétaire, au gérant et aux agents de vente.</div>;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitLock.current) return;
    submitLock.current = true; setBusy(true);
    try { await submitTransaction(); } finally { submitLock.current = false; setBusy(false); }
  };

  const submitTransaction = async () => {
    setError(''); setSuccess('');
    const value = Number(amount); const fee = Number(commission || 0); const ref = reference.trim(); const phone = customerPhone.trim();
    if (!session) { setError("Ouvre d'abord une session de caisse pour cet agent."); return; }
    if (!phone || !/^[+0-9][0-9\s()-]{6,18}$/.test(phone)) { setError('Saisis un numéro de téléphone client valide.'); return; }
    if (!Number.isFinite(value) || value <= 0) { setError('Le montant doit être supérieur à zéro.'); return; }
    if (!ref) { setError('La référence Airtel Money est obligatoire.'); return; }
    if (!Number.isFinite(fee) || fee < 0 || fee > value) { setError('La commission doit être positive et ne peut pas dépasser le montant.'); return; }
    if (await queryOne<{ id: string }>('SELECT id FROM airtel_transactions WHERE reference = $1', [ref])) { setError('Cette référence Airtel Money existe déjà.'); return; }
    const cash = balances[`cash_${currency}`] ?? 0; const efloat = balances[`airtel_money_${currency}`] ?? 0;
    if (operation === 'cash_in' && efloat < value) { setError(`E-float insuffisant : solde ${formatCurrency(efloat, currency)}.`); return; }
    if (operation === 'cash_out' && cash < value) { setError(`Cash physique insuffisant : solde ${formatCurrency(cash, currency)}.`); return; }

    const id = generateId(); const timestamp = now();
    const cashDirection = operation === 'cash_in' ? 'in' : 'out';
    const floatDirection = operation === 'cash_in' ? 'out' : 'in';
    const cashReason = operation === 'cash_in' ? 'Airtel Money Cash In' : 'Airtel Money Cash Out';
    const floatReason = operation === 'cash_in' ? 'E-float utilisé pour dépôt Airtel Money' : 'E-float reçu pour retrait Airtel Money';
    const cashMoveId = generateId(); const floatMoveId = generateId();
    try {
      const db = await getDb();
      await db.exec('BEGIN');
      try {
        await db.query(`INSERT INTO airtel_transactions (id, store_id, cash_session_id, agent_user_id, operation_type, customer_name, customer_phone, amount, currency_code, reference, commission, status, notes, created_at, customer_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'completed',$12,$13,$14)`, [id, store.id, session.id, user.id, operation, customerName.trim(), phone, value, currency, ref, fee, notes.trim(), timestamp, customer?.id ?? null]);
        const movementSql = `INSERT INTO cash_movements (id, cash_session_id, movement_type, payment_method, amount, direction, reference_type, reference_id, user_id, reason, created_at, currency_code, original_amount, applied_rate) VALUES ($1,$2,$3,$4,$5,$6,'airtel_transaction',$7,$8,$9,$10,$11,$5,1)`;
        await db.query(movementSql, [cashMoveId, session.id, operation === 'cash_in' ? 'deposit' : 'withdrawal', 'cash', value, cashDirection, id, user.id, cashReason, timestamp, currency]);
        await db.query(movementSql, [floatMoveId, session.id, operation === 'cash_in' ? 'deposit' : 'withdrawal', 'airtel_money', value, floatDirection, id, user.id, floatReason, timestamp, currency]);
        await db.exec('COMMIT');
      } catch (err) { await db.exec('ROLLBACK'); throw err; }
      // Persist the sync queue only after the transaction commits successfully.
      const pending = [ ['airtel_transactions', id], ['cash_movements', cashMoveId], ['cash_movements', floatMoveId] ];
      for (const [table, recordId] of pending) {
        await db.query("INSERT INTO app_meta (key, value) VALUES ($1, 'upsert') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [`cloud_pending:${table}:${recordId}`]);
        scheduleLocalTableSync(table, recordId);
      }
      await addAuditLog(user, 'airtel_transaction', 'create', null, { id, operation, amount: value, currency, reference: ref, cash_session_id: session.id });
      setSuccess(`${operation === 'cash_in' ? 'Dépôt' : 'Retrait'} enregistré. Référence : ${ref}`);
      setCustomerName(''); setCustomerPhone(''); setCustomer(null); setAmount(''); setReference(''); setCommission('0'); setNotes('');
      await load();
      const saved = await queryOne<AirtelTransaction>('SELECT * FROM airtel_transactions WHERE id = $1', [id]);
      if (saved) setReceipt(await buildAirtelReceipt(saved)); // opération déjà enregistrée : le reçu s’ouvre pour impression
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(/unique|duplicate/i.test(message) ? 'Référence déjà utilisée. Vérifie le SMS Airtel Money.' : `Opération non enregistrée : ${message}`);
    }
  };

  const cancelTransaction = async (transaction: AirtelTransaction) => {
    if (!user || !['owner', 'manager'].includes(user.role)) return;
    if (transaction.status !== 'completed') return;
    const reason = window.prompt(`Motif obligatoire pour annuler la référence ${transaction.reference} :`);
    if (!reason?.trim()) return;
    if (!window.confirm('Confirmer l’annulation ? Une écriture inverse sera créée, sans supprimer l’opération d’origine.')) return;
    setError(''); setSuccess(''); setBusy(true);
    const timestamp = now();
    const reversalId1 = generateId(); const reversalId2 = generateId();
    const reverseCashDirection = transaction.operation_type === 'cash_in' ? 'out' : 'in';
    const reverseFloatDirection = transaction.operation_type === 'cash_in' ? 'in' : 'out';
    try {
      const db = await getDb();
      await db.exec('BEGIN');
      try {
        const current = await db.query<{ status: string }>('SELECT status FROM airtel_transactions WHERE id = $1', [transaction.id]);
        if (current.rows[0]?.status !== 'completed') throw new Error('Cette opération a déjà été annulée ou modifiée. Actualise l’historique.');
        const original = await db.query<{ id: string; payment_method: string; direction: string; amount: number }>("SELECT id, payment_method, direction, amount FROM cash_movements WHERE reference_type = 'airtel_transaction' AND reference_id = $1", [transaction.id]);
        if (original.rows.length < 2) throw new Error('Les mouvements d’origine sont incomplets. Annulation automatique bloquée.');
        const movementSql = `INSERT INTO cash_movements (id, cash_session_id, movement_type, payment_method, amount, direction, reference_type, reference_id, user_id, reason, created_at, currency_code, original_amount, applied_rate) VALUES ($1,$2,$3,$4,$5,$6,'airtel_cancellation',$7,$8,$9,$10,$11,$5,1)`;
        await db.query(movementSql, [reversalId1, transaction.cash_session_id, 'adjustment', 'cash', transaction.amount, reverseCashDirection, transaction.id, user.id, `Annulation Airtel Money: ${reason.trim()}`, timestamp, transaction.currency_code]);
        await db.query(movementSql, [reversalId2, transaction.cash_session_id, 'adjustment', 'airtel_money', transaction.amount, reverseFloatDirection, transaction.id, user.id, `Annulation Airtel Money: ${reason.trim()}`, timestamp, transaction.currency_code]);
        await db.query("UPDATE airtel_transactions SET status = 'cancelled', cancel_reason = $1, cancelled_by = $2, cancelled_at = $3 WHERE id = $4 AND status = 'completed'", [reason.trim(), user.id, timestamp, transaction.id]);
        await db.exec('COMMIT');
      } catch (err) { await db.exec('ROLLBACK'); throw err; }
      for (const [table, recordId] of [['airtel_transactions', transaction.id], ['cash_movements', reversalId1], ['cash_movements', reversalId2]]) {
        await db.query("INSERT INTO app_meta (key, value) VALUES ($1, 'upsert') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [`cloud_pending:${table}:${recordId}`]);
        scheduleLocalTableSync(table, recordId);
      }
      await addAuditLog(user, 'airtel_transaction', 'cancel', transaction, { ...transaction, status: 'cancelled', cancel_reason: reason.trim(), cancelled_by: user.id, cancelled_at: timestamp });
      setSuccess(`Annulation enregistrée pour ${transaction.reference}. L’historique d’origine est conservé.`);
      await load();
    } catch (err) { setError(err instanceof Error ? err.message : 'Échec de l’annulation.'); }
    finally { setBusy(false); }
  };

  return <div className="space-y-5">
    <WorkingSessionBanner session={session as WorkingSession | null} userId={user.id} />
    <div className="page-header">
      <div>
        <h1 className="page-title flex items-center gap-2.5"><Smartphone className="h-6 w-6 text-red-600" /> Shop Airtel Money</h1>
        <p className="page-subtitle">Dépôts Cash In et retraits Cash Out · Référence obligatoire · {user.name}</p>
      </div>
      <button type="button" className="btn-secondary shrink-0" onClick={() => void useSync.getState().refreshData()}><RefreshCw className="w-4 h-4" /> Actualiser</button>
    </div>

    {!session && <div className="flex gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900"><AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" /><div><p className="font-display text-sm font-bold">Aucune session de caisse ouverte</p><p className="mt-0.5 text-xs">Ouvre une session dans le menu Caisse avant d'enregistrer des dépôts ou retraits. Cela permet de contrôler les soldes réels de cet agent.</p></div></div>}

    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {(['USD','CDF'] as Currency[]).flatMap(code => ([{ method: 'cash', label: 'Cash physique' }, { method: 'airtel_money', label: 'E-float Airtel Money' }].map(item => <div key={`${item.method}_${code}`} className="card p-4"><p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{item.label} · {code}</p><p className="mt-1.5 font-display text-xl font-bold text-slate-900 tabular-nums">{formatCurrency(balances[`${item.method}_${code}`] ?? 0, code)}</p></div>)))}
    </div>

    <div className="card p-4 sm:p-5">
      <div className="segmented mb-5" role="tablist" aria-label="Type d'opération">
        <button type="button" role="tab" aria-selected={operation === 'cash_in'} className={`segmented-btn inline-flex items-center gap-1.5 ${operation === 'cash_in' ? 'segmented-btn-active' : ''}`} onClick={() => setOperation('cash_in')}><ArrowDownLeft className="h-4 w-4" /> Dépôt / Cash In</button>
        <button type="button" role="tab" aria-selected={operation === 'cash_out'} className={`segmented-btn inline-flex items-center gap-1.5 ${operation === 'cash_out' ? 'segmented-btn-active' : ''}`} onClick={() => setOperation('cash_out')}><ArrowUpRight className="h-4 w-4" /> Retrait / Cash Out</button>
      </div>
      {error && <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {success && <div role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700"><CheckCircle2 className="mr-2 inline h-4 w-4" />{success}</div>}
      <form onSubmit={submit} className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <CustomerSelect value={customer} phoneHint={customerPhone} onSelect={(c) => { setCustomer(c); if (c) { setCustomerName(c.name); setCustomerPhone(c.phone); } }} />
        <label className="text-sm font-medium text-slate-700">Nom du client (facultatif)<input className="input mt-1" value={customerName} onChange={e => setCustomerName(e.target.value)} maxLength={120} /></label>
        <label className="text-sm font-medium text-slate-700">Téléphone du client *<input className="input mt-1 font-mono" value={customerPhone} onChange={e => setCustomerPhone(e.target.value)} required maxLength={24} placeholder="+243…" /></label>
        <label className="text-sm font-medium text-slate-700">Montant *<input className="input mt-1 tabular-nums" type="number" min="0.01" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} required /></label>
        <label className="text-sm font-medium text-slate-700">Devise<select className="input mt-1" value={currency} onChange={e => setCurrency(e.target.value as Currency)}><option value="CDF">CDF — Franc congolais</option><option value="USD">USD — Dollar américain</option></select></label>
        <label className="text-sm font-medium text-slate-700">Référence Airtel Money *<input className="input mt-1 font-mono" value={reference} onChange={e => setReference(e.target.value)} required maxLength={100} /></label>
        <label className="text-sm font-medium text-slate-700">Commission constatée<input className="input mt-1 tabular-nums" type="number" min="0" step="0.01" value={commission} onChange={e => setCommission(e.target.value)} /><span className="mt-1 block text-xs font-normal text-slate-400">Enregistrée pour les rapports, sans modifier automatiquement le cash ou l’e-float.</span></label>
        <label className="text-sm font-medium text-slate-700 md:col-span-2">Notes (facultatif)<input className="input mt-1" value={notes} onChange={e => setNotes(e.target.value)} maxLength={500} /></label>
        <div className="flex justify-end md:col-span-2"><LoadingButton className="btn-primary" type="submit" loading={busy} loadingText="Enregistrement…" disabled={!session}>{`Confirmer le ${operation === 'cash_in' ? 'dépôt' : 'retrait'}`}</LoadingButton></div>
      </form>
      <p className="mt-4 text-xs text-slate-500">Attention : confirme toujours l'opération dans le SMS ou l'historique Airtel Money avant de la valider ici. La référence ne doit être utilisée qu'une seule fois.</p>
    </div>

    <div className="card overflow-hidden">
      <div className="px-4 pt-4 pb-0"><h2 className="font-display text-base font-bold text-slate-900">Historique des opérations</h2><p className="mt-0.5 text-xs text-slate-500">Toutes les opérations du magasin, de tous les vendeurs (propriétaire, gérant, vendeuses).</p></div>
      <ServiceHistoryBar
        summary={<>Opérations du jour : <strong>{formatCurrency(todayUsd, 'USD', 2)}</strong> · <strong>{formatCurrency(todayCdf, 'CDF', 0)}</strong> · {todayTransactions.length} opération{todayTransactions.length > 1 ? 's' : ''} · {transactions.length} au total</>}
        search={search} onSearch={setSearch} placeholder="Client, vendeur, référence…"
        filter={statusFilter} onFilter={(v) => setStatusFilter(v as 'all' | 'completed' | 'cancelled')}
        filters={[{ value: 'all', label: 'Toutes' }, { value: 'completed', label: 'Réussies' }, { value: 'cancelled', label: 'Annulées' }]}
      />
      <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th className="px-4 py-2.5 text-left">Date</th><th className="px-4 py-2.5 text-left">Opération</th><th className="px-4 py-2.5 text-left">Client</th><th className="px-4 py-2.5 text-left">Vendeur</th><th className="px-4 py-2.5 text-left">Référence</th><th className="px-4 py-2.5 text-right">Montant</th><th className="px-4 py-2.5 text-right">Commission</th><th className="px-4 py-2.5 text-left">Statut</th><th className="px-4 py-2.5 text-center">Action</th></tr></thead><tbody>{visibleTransactions.map(t => <tr key={t.id}><td className="whitespace-nowrap px-4 py-2.5 text-xs text-slate-500 tabular-nums">{formatDateTime(t.created_at)}</td><td className="px-4 py-2.5">{t.operation_type === 'cash_in' ? <span className="badge-success">Dépôt</span> : <span className="badge-primary">Retrait</span>}</td><td className="px-4 py-2.5"><span className="font-medium text-slate-900">{t.customer_name || t.customer_phone}</span><div className="font-mono text-xs text-slate-400">{t.customer_phone}</div></td><td className="whitespace-nowrap px-4 py-2.5 text-xs text-slate-600">{t.agent_name || '—'}</td><td className="px-4 py-2.5 font-mono text-xs text-slate-700">{t.reference}</td><td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold text-slate-900 tabular-nums">{formatCurrency(t.amount, t.currency_code)}</td><td className="whitespace-nowrap px-4 py-2.5 text-right text-slate-600 tabular-nums">{formatCurrency(t.commission, t.currency_code)}</td><td className="px-4 py-2.5">{t.status === 'cancelled' ? <span className="badge-error">Annulée</span> : <span className="badge-success">Réussie</span>}{t.status === 'cancelled' && t.cancel_reason && <div className="mt-0.5 max-w-48 text-xs text-slate-400">{t.cancel_reason}</div>}</td><td className="whitespace-nowrap px-4 py-2.5 text-center"><div className="inline-flex items-center gap-2"><button type="button" className="text-xs font-semibold text-primary-700 hover:underline" onClick={() => void buildAirtelReceipt(t).then(setReceipt)}><Printer className="mr-1 inline h-3.5 w-3.5"/>Reçu</button>{t.status === 'completed' && ['owner','manager'].includes(user.role) && <button type="button" className="text-xs font-semibold text-error-600 hover:underline disabled:opacity-50" disabled={busy} onClick={() => void cancelTransaction(t)}><Ban className="mr-1 inline h-3.5 w-3.5"/>Annuler</button>}</div></td></tr>)}{visibleTransactions.length === 0 && <tr><td colSpan={9} className="p-10 text-center text-sm text-slate-400">Aucune opération à afficher.</td></tr>}</tbody></table></div>
    </div>
    {receipt && <ServiceReceiptModal input={receipt} onClose={() => setReceipt(null)} />}
  </div>;
}
