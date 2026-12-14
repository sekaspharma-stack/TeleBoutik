import { useState, useEffect, useCallback } from 'react';
import { Users, Search, Plus, X, Phone, Wallet } from 'lucide-react';
import { query, execute, generateId, now } from '../db/localDb';
import { addAuditLog } from '../db/audit';
import { useAuth } from '../context/AuthContext';
import { formatCurrency } from '../lib/utils';
import type { Customer } from '../types';
import LoadingButton from '../components/LoadingButton';

export default function CustomersPage() {
  const { user, store } = useAuth();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [debtsByCustomer, setDebtsByCustomer] = useState<Record<string, Array<{ currency_code: string; balance: number }>>>({});
  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);

  const load = useCallback(async () => {
    if (!store) return;
    const [customerRows, debtRows] = await Promise.all([
      query<Customer>('SELECT * FROM customers ORDER BY name'),
      query<{ customer_id: string; currency_code: string; balance: number }>(
        `SELECT customer_id, COALESCE(currency_code, 'USD') AS currency_code,
                SUM(CASE WHEN entry_type = 'payment' THEN -amount ELSE amount END) AS balance
         FROM customer_debt_ledger
         WHERE store_id = $1
         GROUP BY customer_id, COALESCE(currency_code, 'USD')
         HAVING SUM(CASE WHEN entry_type = 'payment' THEN -amount ELSE amount END) > 0`,
        [store.id]
      ),
    ]);
    const grouped: Record<string, Array<{ currency_code: string; balance: number }>> = {};
    for (const row of debtRows) {
      if (!grouped[row.customer_id]) grouped[row.customer_id] = [];
      grouped[row.customer_id].push({ currency_code: row.currency_code, balance: Number(row.balance || 0) });
    }
    setCustomers(customerRows);
    setDebtsByCustomer(grouped);
  }, [store]);

  useEffect(() => { load(); }, [load]);

  if (!user || !store) return null;
  const currency = store.currency;
  const decimals = store.currency_decimals;

  const filtered = customers.filter((c) => {
    if (!search) return true;
    return c.name.toLowerCase().includes(search.toLowerCase()) || c.phone.includes(search);
  });

  return (
    <div className="space-y-4">
      <div className="page-header">
        <div>
          <h1 className="page-title flex items-center gap-2.5">
            <Users className="h-6 w-6 text-primary-600" /> Clients
          </h1>
          <p className="page-subtitle tabular-nums">{customers.length} clients enregistrés</p>
        </div>
        <button type="button" onClick={() => setShowAdd(true)} className="btn-primary shrink-0">
          <Plus className="w-4 h-4" /> Nouveau client
        </button>
      </div>

      <div className="relative max-w-md">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Nom ou téléphone..."
          className="input pl-9"
        />
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[540px] text-sm">
          <thead>
            <tr>
              <th className="px-4 py-2.5 text-left">Nom</th>
              <th className="px-4 py-2.5 text-left">Téléphone</th>
              <th className="px-4 py-2.5 text-right">Limite crédit</th>
              <th className="px-4 py-2.5 text-right">Solde dû</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((c) => {
              const debts = debtsByCustomer[c.id] ?? [];
              const hasDebts = debts.length > 0 || c.outstanding_balance > 0;
              return (
                <tr key={c.id}>
                  <td className="px-4 py-2.5 font-semibold text-slate-900">{c.name}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-500">
                    <span className="inline-flex items-center gap-1.5"><Phone className="h-3.5 w-3.5 text-slate-400" /> {c.phone || '—'}</span>
                  </td>
                  <td className="px-4 py-2.5 text-right text-slate-600 tabular-nums">{formatCurrency(c.credit_limit, currency, decimals)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    {hasDebts ? (
                      <span className="inline-flex flex-wrap items-center justify-end gap-1 font-semibold text-error-600">
                        <Wallet className="h-3.5 w-3.5 shrink-0" />
                        {debts.length > 0
                          ? debts.map((d) => formatCurrency(d.balance, d.currency_code, d.currency_code === 'CDF' ? 0 : 2)).join(' · ')
                          : formatCurrency(c.outstanding_balance, currency, decimals)}
                      </span>
                    ) : (
                      <span className="text-slate-300">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {filtered.length === 0 && (
          <div className="p-10 text-center text-sm text-slate-400">
            <Users className="mx-auto mb-2 h-9 w-9 opacity-30" />
            Aucun client
          </div>
        )}
      </div>

      {showAdd && (
        <AddCustomerModal
          onSaved={() => { setShowAdd(false); load(); }}
          onClose={() => setShowAdd(false)}
          currentUser={user}
          defaultCreditLimit={store.credit_limit_default}
        />
      )}
    </div>
  );
}

function AddCustomerModal({ onSaved, onClose, currentUser, defaultCreditLimit }: { onSaved: () => void; onClose: () => void; currentUser: import('../types').User; defaultCreditLimit: number }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [creditLimit, setCreditLimit] = useState(defaultCreditLimit.toString());
  const [error, setError] = useState('');

  const handleSave = async () => {
    setError('');
    if (!name.trim()) return;
    if (phone.trim()) {
      const dup = await query<Customer>("SELECT * FROM customers WHERE REPLACE(phone, ' ', '') = $1 LIMIT 1", [phone.replace(/\s/g, '')]);
      if (dup[0]) { setError(`Ce numéro existe déjà : ${dup[0].name}.`); return; }
    }
    await execute(
      'INSERT INTO customers (id, name, phone, credit_limit, outstanding_balance, created_at) VALUES ($1, $2, $3, $4, 0, $5)',
      [generateId(), name, phone, parseFloat(creditLimit) || defaultCreditLimit, now()]
    );
    await addAuditLog(currentUser, 'customer', 'create', null, { name, phone });
    onSaved();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px] animate-fade-in" onClick={onClose}>
      <div className="w-full max-w-sm overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl animate-scale-in" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <h2 className="font-display text-base font-bold text-slate-900">Nouveau client</h2>
          <button type="button" onClick={onClose} aria-label="Fermer" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X className="h-5 w-5" /></button>
        </div>
        <div className="space-y-3 p-5">
          {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">{error}</div>}
          <div>
            <label className="label">Nom (requis)</label>
            <input value={name} onChange={(e) => setName(e.target.value)} className="input" placeholder="Moussa Diallo" />
          </div>
          <div>
            <label className="label">Téléphone</label>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} className="input font-mono" placeholder="+243 ..." />
          </div>
          <div>
            <label className="label">Limite de crédit</label>
            <input type="number" value={creditLimit} onChange={(e) => setCreditLimit(e.target.value)} className="input tabular-nums" />
          </div>
          <LoadingButton onClick={handleSave} disabled={!name.trim()} loadingText="Enregistrement…" className="btn-primary w-full">Enregistrer</LoadingButton>
        </div>
      </div>
    </div>
  );
}
