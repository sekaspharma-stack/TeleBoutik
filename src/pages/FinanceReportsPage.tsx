import { useCallback, useEffect, useState } from 'react';
import { BarChart3, RefreshCw, Settings2, AlertTriangle } from 'lucide-react';
import { execute, query, generateId, now } from '../db/localDb';
import { addAuditLog } from '../db/audit';
import { scheduleLocalTableSync } from '../db/syncEngine';
import { useAuth } from '../context/AuthContext';
import { formatCurrency, lubumbashiDate, addDaysStr, sqlLocalDate } from '../lib/utils';

type Currency='USD'|'CDF';type Service='airtel_money'|'telecom'|'sim'|'retail';interface Totals{airtelCount:number;airtelDeposits:number;airtelWithdrawals:number;airtelVolume:number;airtelCommission:number;telecomCount:number;telecomSales:number;telecomCost:number;simCount:number;simSales:number;simCost:number;retailCount:number;retailSales:number;expenses:number}
interface Rule{id:string;service_type:Service;rate_percent:number;fixed_amount:number;currency_code:Currency;active:boolean}
const services:{value:Service;label:string}[]=[{value:'airtel_money',label:'Airtel Money'},{value:'telecom',label:'Unités & Megas'},{value:'sim',label:'Cartes SIM'},{value:'retail',label:'Boutique'}];
export default function FinanceReportsPage(){const {user,store}=useAuth();const [period,setPeriod]=useState('today');const [start,setStart]=useState(lubumbashiDate());const [end,setEnd]=useState(lubumbashiDate());const [currency,setCurrency]=useState<Currency>('CDF');const [totals,setTotals]=useState<Totals>({airtelCount:0,airtelDeposits:0,airtelWithdrawals:0,airtelVolume:0,airtelCommission:0,telecomCount:0,telecomSales:0,telecomCost:0,simCount:0,simSales:0,simCost:0,retailCount:0,retailSales:0,expenses:0});const [rules,setRules]=useState<Rule[]>([]);const [draft,setDraft]=useState<Record<Service,{rate:string;fixed:string;currency:Currency}>>({airtel_money:{rate:'',fixed:'',currency:'CDF'},telecom:{rate:'',fixed:'',currency:'CDF'},sim:{rate:'',fixed:'',currency:'CDF'},retail:{rate:'',fixed:'',currency:'CDF'}});const [error,setError]=useState('');const [busy,setBusy]=useState(false);
 const range=()=>{const t=lubumbashiDate();if(period==='today')return[t,t];if(period==='yesterday'){const d=addDaysStr(t,-1);return[d,d]}if(period==='week')return[addDaysStr(t,-6),t];if(period==='month')return[t.slice(0,8)+'01',t];return[start,end]};
 const load=useCallback(async()=>{if(!store)return;setError('');const [from,to]=range();if(from>to){setError('La date de début doit être antérieure ou égale à la date de fin.');return}try{const [airtel,telecom,sims,simBatchSales,sales,expenses,ruleRows]=await Promise.all([
 query<{n:number|string;deposits:number|string;withdrawals:number|string;volume:number|string;commission:number|string}>('SELECT COUNT(*) n, SUM(CASE WHEN operation_type=\'cash_in\' THEN 1 ELSE 0 END) deposits, SUM(CASE WHEN operation_type=\'cash_out\' THEN 1 ELSE 0 END) withdrawals, COALESCE(SUM(amount),0) volume, COALESCE(SUM(commission),0) commission FROM airtel_transactions WHERE store_id=$1 AND status=\'completed\' AND '+sqlLocalDate('created_at')+' BETWEEN $2 AND $3 AND currency_code=$4',[store.id,from,to,currency]),
 query<{n:number|string;sales:number|string;cost:number|string}>('SELECT COUNT(*) n, COALESCE(SUM(sale_amount),0) sales, COALESCE(SUM(cost_amount),0) cost FROM telecom_transactions WHERE store_id=$1 AND status=\'completed\' AND '+sqlLocalDate('created_at')+' BETWEEN $2 AND $3 AND currency_code=$4',[store.id,from,to,currency]),
 query<{n:number|string;sales:number|string;cost:number|string}>('SELECT COUNT(*) n, COALESCE(SUM(sale_price),0) sales, COALESCE(SUM(purchase_cost),0) cost FROM sim_cards WHERE store_id=$1 AND status=\'sold\' AND '+sqlLocalDate('sold_at')+' BETWEEN $2 AND $3 AND currency_code=$4',[store.id,from,to,currency]),
 query<{n:number|string;sales:number|string;cost:number|string}>('SELECT COUNT(*) n, COALESCE(SUM(sale_amount),0) sales, COALESCE(SUM(cost_amount),0) cost FROM sim_batch_sales WHERE store_id=$1 AND '+sqlLocalDate('created_at')+' BETWEEN $2 AND $3 AND currency_code=$4',[store.id,from,to,currency]),
 query<{n:number|string;sales:number|string}>('SELECT COUNT(*) n, COALESCE(SUM(total),0) sales FROM sales WHERE store_id=$1 AND status=\'completed\' AND '+sqlLocalDate('sale_date')+' BETWEEN $2 AND $3 AND currency_code=$4',[store.id,from,to,currency]),
 query<{total:number|string}>('SELECT COALESCE(SUM(amount),0) total FROM expenses WHERE store_id=$1 AND '+sqlLocalDate('expense_date')+' BETWEEN $2 AND $3 AND currency_code=$4',[store.id,from,to,currency]),
 query<Rule>('SELECT * FROM commission_rules WHERE store_id=$1',[store.id])]);const a=airtel[0],t=telecom[0],si=sims[0],sb=simBatchSales[0],sa=sales[0];setTotals({airtelCount:Number(a?.n||0),airtelDeposits:Number(a?.deposits||0),airtelWithdrawals:Number(a?.withdrawals||0),airtelVolume:Number(a?.volume||0),airtelCommission:Number(a?.commission||0),telecomCount:Number(t?.n||0),telecomSales:Number(t?.sales||0),telecomCost:Number(t?.cost||0),simCount:Number(si?.n||0)+Number(sb?.n||0),simSales:Number(si?.sales||0)+Number(sb?.sales||0),simCost:Number(si?.cost||0)+Number(sb?.cost||0),retailCount:Number(sa?.n||0),retailSales:Number(sa?.sales||0),expenses:Number(expenses[0]?.total||0)});setRules(ruleRows);const next:Record<Service,{rate:string;fixed:string;currency:Currency}>={airtel_money:{rate:'',fixed:'',currency:'CDF'},telecom:{rate:'',fixed:'',currency:'CDF'},sim:{rate:'',fixed:'',currency:'CDF'},retail:{rate:'',fixed:'',currency:'CDF'}};for(const r of ruleRows)next[r.service_type]={rate:String(r.rate_percent),fixed:String(r.fixed_amount),currency:r.currency_code};setDraft(next)}catch(err){setError(`Rapport non chargé : ${err instanceof Error?err.message:String(err)}`)}},[store,period,start,end,currency]);useEffect(()=>{void load()},[load]);if(!user||!store)return null;
 const saveRule=async(service:Service)=>{if(!['owner','manager'].includes(user.role)){setError('Seul le propriétaire ou le gérant peut modifier les commissions.');return}const d=draft[service],rate=Number(d.rate||0),fixed=Number(d.fixed||0);if(!Number.isFinite(rate)||rate<0||rate>100||!Number.isFinite(fixed)||fixed<0){setError('Taux ou montant fixe invalide.');return}setBusy(true);try{const existing=rules.find(r=>r.service_type===service);const id=existing?.id||generateId();await execute('INSERT INTO commission_rules (id,store_id,service_type,rate_percent,fixed_amount,currency_code,active,updated_at) VALUES ($1,$2,$3,$4,$5,$6,true,$7) ON CONFLICT(store_id,service_type) DO UPDATE SET rate_percent=EXCLUDED.rate_percent,fixed_amount=EXCLUDED.fixed_amount,currency_code=EXCLUDED.currency_code,active=true,updated_at=EXCLUDED.updated_at',[id,store.id,service,rate,fixed,d.currency,now()]);scheduleLocalTableSync('commission_rules',id);await addAuditLog(user,'commission_rule','upsert',existing||null,{service,rate,fixed,currency:d.currency});await load()}catch(err){setError(err instanceof Error?err.message:String(err))}finally{setBusy(false)}};
 const telecomMargin=totals.telecomSales-totals.telecomCost,simMargin=totals.simSales-totals.simCost;const ruleFor=(s:Service)=>rules.find(r=>r.service_type===s&&r.active);const estimated=(s:Service,base:number,count:number)=>{const r=ruleFor(s);return r?base*Number(r.rate_percent||0)/100+Number(r.fixed_amount||0)*count:0};
  return (
    <div className="space-y-5">
      <div className="page-header">
        <div>
          <h1 className="page-title flex items-center gap-2.5">
            <BarChart3 className="h-6 w-6 text-primary-600" />
            Rapports &amp; commissions
          </h1>
          <p className="page-subtitle">Synthèse par période, devise et service</p>
        </div>
        <button type="button" className="btn-secondary btn-sm self-start sm:self-auto" onClick={() => void load()}>
          <RefreshCw className="h-4 w-4" />
          Actualiser
        </button>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="card p-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
        <div>
          <label className="label">Période</label>
          <select className="input" value={period} onChange={(e) => setPeriod(e.target.value)}>
            <option value="today">Aujourd’hui</option>
            <option value="yesterday">Hier</option>
            <option value="week">7 derniers jours</option>
            <option value="month">Mois en cours</option>
            <option value="custom">Période personnalisée</option>
          </select>
        </div>
        {period === 'custom' && (
          <>
            <div>
              <label className="label">Du</label>
              <input type="date" className="input" value={start} onChange={(e) => setStart(e.target.value)} />
            </div>
            <div>
              <label className="label">Au</label>
              <input type="date" className="input" value={end} onChange={(e) => setEnd(e.target.value)} />
            </div>
          </>
        )}
        <div>
          <label className="label">Devise</label>
          <select className="input" value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
            <option>USD</option>
            <option>CDF</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {[
          {
            label: 'Airtel Money — opérations',
            value: String(totals.airtelCount),
            sub: `Dépôts : ${totals.airtelDeposits} · Retraits : ${totals.airtelWithdrawals} · Volume ${formatCurrency(totals.airtelVolume, currency)}`,
          },
          {
            label: 'Unités & Megas — ventes',
            value: formatCurrency(totals.telecomSales, currency),
            sub: `Marge brute ${formatCurrency(telecomMargin, currency)}`,
          },
          {
            label: 'Cartes SIM — ventes',
            value: formatCurrency(totals.simSales, currency),
            sub: `Marge brute ${formatCurrency(simMargin, currency)}`,
          },
          {
            label: 'Boutique — ventes terminées',
            value: formatCurrency(totals.retailSales, currency),
            sub: `${totals.retailCount} ticket(s)`,
          },
          {
            label: 'Dépenses enregistrées',
            value: formatCurrency(totals.expenses, currency),
            sub: 'Toutes catégories de dépenses',
          },
          {
            label: 'Marge brute télécom + SIM',
            value: formatCurrency(telecomMargin + simMargin, currency),
            sub: 'Hors commissions Airtel Money et charges fixes',
          },
        ].map((k) => (
          <div className="kpi-card" key={k.label}>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{k.label}</p>
            <p className="mt-1.5 font-display text-xl font-bold tabular-nums text-slate-900">{k.value}</p>
            <p className="mt-1 text-xs tabular-nums text-slate-500">{k.sub}</p>
          </div>
        ))}
      </div>

      <div className="card p-4 sm:p-5">
        <div className="mb-4">
          <h2 className="flex items-center gap-2 font-display text-base font-bold text-slate-900">
            <Settings2 className="h-4 w-4 text-primary-600" />
            Règles de commission
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Ces règles configurent une estimation à titre indicatif. Elles ne modifient pas automatiquement les soldes de caisse et doivent être validées avec les accords réels des opérateurs.
          </p>
        </div>

        <div className="divide-y divide-slate-100">
          {services.map((s) => {
            const d = draft[s.value];
            const base =
              s.value === 'telecom'
                ? totals.telecomSales
                : s.value === 'sim'
                  ? totals.simSales
                  : s.value === 'retail'
                    ? totals.retailSales
                    : totals.airtelVolume;
            const count =
              s.value === 'telecom'
                ? totals.telecomCount
                : s.value === 'sim'
                  ? totals.simCount
                  : s.value === 'retail'
                    ? totals.retailCount
                    : totals.airtelCount;
            return (
              <div className="grid grid-cols-1 gap-3 py-3.5 first:pt-0 last:pb-0 sm:grid-cols-5 sm:items-end" key={s.value}>
                <div className="self-center text-sm font-semibold text-slate-800">{s.label}</div>
                <div>
                  <label className="label">Taux (%)</label>
                  <input
                    className="input tabular-nums"
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    value={d?.rate ?? ''}
                    onChange={(e) => setDraft((p) => ({ ...p, [s.value]: { ...p[s.value], rate: e.target.value } }))}
                  />
                </div>
                <div>
                  <label className="label">Fixe par opération</label>
                  <input
                    className="input tabular-nums"
                    type="number"
                    min="0"
                    step="0.01"
                    value={d?.fixed ?? ''}
                    onChange={(e) => setDraft((p) => ({ ...p, [s.value]: { ...p[s.value], fixed: e.target.value } }))}
                  />
                </div>
                <div>
                  <label className="label">Devise</label>
                  <select
                    className="input"
                    value={d?.currency || 'CDF'}
                    onChange={(e) => setDraft((p) => ({ ...p, [s.value]: { ...p[s.value], currency: e.target.value as Currency } }))}
                  >
                    <option>USD</option>
                    <option>CDF</option>
                  </select>
                </div>
                <div className="flex flex-col gap-1">
                  <button type="button" className="btn-primary btn-sm w-full" disabled={busy} onClick={() => void saveRule(s.value)}>
                    Enregistrer
                  </button>
                  <span className="text-[11px] tabular-nums text-slate-500">
                    Est. : {formatCurrency(estimated(s.value, base, count), ruleFor(s.value)?.currency_code || currency)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
