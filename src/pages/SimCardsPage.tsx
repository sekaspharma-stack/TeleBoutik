import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { CreditCard, Plus, Search, CheckCircle2, AlertTriangle, Printer } from 'lucide-react';
import { execute, query, queryOne, generateId, now } from '../db/localDb';
import { addAuditLog } from '../db/audit';
import { scheduleLocalTableSync } from '../db/syncEngine';
import { useAuth } from '../context/AuthContext';
import { formatCurrency, formatDateTime } from '../lib/utils';
import { useSync } from '../context/SyncContext';
import ServiceHistoryBar from '../components/ServiceHistoryBar';
import type { CashSession, SimCard } from '../types';
import ServiceReceiptModal from '../components/ServiceReceiptModal';
import WorkingSessionBanner from '../components/WorkingSessionBanner';
import { resolveWorkingSession, type WorkingSession } from '../lib/workingSession';
import { getUserName, type ServiceReceiptInput } from '../lib/serviceReceipt';

type BatchSale = { id: string; operator: string; quantity_cards: number; sale_amount: number; currency_code: Currency; payment_method: string; reference: string; user_id: string; created_at: string };
const SIM_WARNING = 'Vérifier le reçu car la carte SIM vendue n’est ni échangée ni remboursée';
async function buildSimReceipt(card: SimCard): Promise<ServiceReceiptInput> {
  const mv = await queryOne<{ payment_method: string }>("SELECT payment_method FROM cash_movements WHERE reference_type='sim_sale' AND reference_id=$1 LIMIT 1", [card.id]).catch(() => null);
  const price = Number(card.sale_price);
  return {
    title: 'REÇU CARTE SIM', ticket: card.sale_reference || card.id, date: card.sold_at || card.created_at,
    sellerName: await getUserName(card.sold_by), customerName: card.sold_to || 'Client comptoir',
    details: [{ label: 'Opérateur', value: card.operator.toUpperCase() }, { label: 'N° SIM', value: card.phone_number }, ...(card.serial_number ? [{ label: 'ICCID', value: card.serial_number }] : [])],
    lines: [{ name: `Carte SIM ${card.operator.toUpperCase()}`, qty: 1, unitPrice: price, total: price }],
    currency: card.currency_code, total: price,
    payments: [{ method: mv?.payment_method || 'cash', currency: card.currency_code, amount: price }],
    change: (mv?.payment_method || 'cash') === 'cash' ? 0 : null, warning: SIM_WARNING,
  };
}
async function buildBatchReceipt(b: BatchSale): Promise<ServiceReceiptInput> {
  const total = Number(b.sale_amount), qty = Number(b.quantity_cards);
  return {
    title: qty === 250 ? 'REÇU CARTON SIM' : 'REÇU CARTES SIM', ticket: b.reference, date: b.created_at,
    sellerName: await getUserName(b.user_id), customerName: 'Client comptoir',
    details: [{ label: 'Opérateur', value: b.operator.toUpperCase() }],
    lines: [{ name: `Carte SIM ${b.operator.toUpperCase()}`, qty, unitPrice: total / qty, total }],
    currency: b.currency_code, total,
    payments: [{ method: b.payment_method, currency: b.currency_code, amount: total }],
    change: b.payment_method === 'cash' ? 0 : null, warning: SIM_WARNING,
  };
}

type Operator = SimCard['operator']; type Currency = 'USD'|'CDF';
const operators: {value:Operator;label:string}[] = [{value:'airtel',label:'Airtel'},{value:'orange',label:'Orange'},{value:'mtn',label:'MTN'},{value:'vodacom',label:'Vodacom'}];
export default function SimCardsPage(){
 const {user,store}=useAuth(); const [rows,setRows]=useState<SimCard[]>([]); const [session,setSession]=useState<CashSession|null>(null); const [sessionOptions,setSessionOptions]=useState<WorkingSession[]>([]); const [batchRows,setBatchRows]=useState<Array<{id:string;operator:string;quantity_cards:number;purchase_cost_per_card:number;sale_price_per_card:number;currency_code:Currency}>>([]); const [batchQty,setBatchQty]=useState('250'); const [batchCost,setBatchCost]=useState(''); const [batchPrice,setBatchPrice]=useState('');
 const [operator,setOperator]=useState<Operator>('airtel'); const [phone,setPhone]=useState(''); const [serial,setSerial]=useState(''); const [cost,setCost]=useState(''); const [price,setPrice]=useState(''); const [currency,setCurrency]=useState<Currency>('CDF'); const [supplier,setSupplier]=useState(''); const [customer,setCustomer]=useState(''); const [reference,setReference]=useState(''); const [search,setSearch]=useState(''); const [error,setError]=useState(''); const [success,setSuccess]=useState(''); const [busy,setBusy]=useState(false); const busyLock=useRef(false); const [receipt,setReceipt]=useState<ServiceReceiptInput|null>(null); const [statusFilter,setStatusFilter]=useState<'all'|'in_stock'|'sold'>('all'); const dataVersion=useSync(state=>state.dataVersion); const [batchSales,setBatchSales]=useState<BatchSale[]>([]);
 const guard=<A extends unknown[]>(fn:(...a:A)=>Promise<void>)=>async(...a:A)=>{if(busyLock.current)return;busyLock.current=true;setBusy(true);try{await fn(...a)}finally{busyLock.current=false;setBusy(false)}};
 const load=useCallback(async()=>{if(!user||!store)return;setRows(await query<SimCard>('SELECT * FROM sim_cards WHERE store_id=$1 ORDER BY created_at DESC LIMIT 300',[store.id]));{const resolved=await resolveWorkingSession(user, store.id);setSession(resolved.session);setSessionOptions(resolved.options)}setBatchRows(await query<{id:string;operator:string;quantity_cards:number;purchase_cost_per_card:number;sale_price_per_card:number;currency_code:Currency}>('SELECT * FROM sim_stock_batches WHERE store_id=$1 ORDER BY created_at DESC',[store.id]));setBatchSales(await query<BatchSale>('SELECT id,operator,quantity_cards,sale_amount,currency_code,payment_method,reference,user_id,created_at FROM sim_batch_sales WHERE store_id=$1 ORDER BY created_at DESC LIMIT 200',[store.id]));},[user,store]); useEffect(()=>{void load()},[load,dataVersion]);
 if(!user||!store)return null;
 if(!['owner','manager','seller'].includes(user.role))return <div className="card p-6">Accès réservé au propriétaire, au gérant et aux agents de vente.</div>;
 const visible=rows.filter(r=>(statusFilter==='all'||r.status===statusFilter)&&(!search||[r.phone_number,r.serial_number,r.operator,r.status,r.sold_to,r.sale_reference].some(v=>String(v||'').toLowerCase().includes(search.toLowerCase()))));
 const addRaw=async(e:FormEvent)=>{e.preventDefault();setError('');setSuccess('');if(!phone.trim()){setError('Le numéro de la SIM est obligatoire.');return}const c=Number(cost),p=Number(price);if(!Number.isFinite(c)||!Number.isFinite(p)||c<0||p<0){setError('Vérifie les montants.');return}if(await queryOne<{id:string}>('SELECT id FROM sim_cards WHERE phone_number=$1 OR (serial_number<>\'\' AND serial_number=$2)',[phone.trim(),serial.trim()])){setError('Ce numéro ou numéro de série existe déjà.');return}setBusy(true);const id=generateId(),at=now();try{await execute('INSERT INTO sim_cards (id,store_id,operator,phone_number,serial_number,purchase_cost,sale_price,currency_code,status,supplier,notes,created_by,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,\'in_stock\',$9,\'\',$10,$11)',[id,store.id,operator,phone.trim(),serial.trim(),c,p,currency,supplier.trim(),user.id,at]);await addAuditLog(user,'sim_card','create',null,{id,operator,phone:phone.trim(),cost:c,price:p,currency});await execute("INSERT INTO app_meta (key,value) VALUES ($1,'upsert') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value",[`cloud_pending:sim_cards:${id}`]);scheduleLocalTableSync('sim_cards',id);setPhone('');setSerial('');setCost('');setPrice('');setSupplier('');setSuccess('Carte SIM ajoutée au stock.');await load()}catch(err){setError(`Enregistrement impossible : ${err instanceof Error?err.message:String(err)}`)}finally{setBusy(false)}};
 const addBatchRaw=async(e:FormEvent)=>{e.preventDefault();setError('');setSuccess('');const qty=Number(batchQty),c=Number(batchCost),p=Number(batchPrice);if(!Number.isInteger(qty)||qty<=0||!Number.isFinite(c)||!Number.isFinite(p)||c<0||p<=0){setError('Saisis un nombre de SIM positif et des coûts/prix valides.');return}setBusy(true);const id=generateId(),at=now();try{await execute('INSERT INTO sim_stock_batches (id,store_id,operator,quantity_cards,purchase_cost_per_card,sale_price_per_card,currency_code,created_by,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)',[id,store.id,operator,qty,c,p,currency,user.id,at]);await execute("INSERT INTO app_meta (key,value) VALUES ($1,'upsert') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value",[`cloud_pending:sim_stock_batches:${id}`]);scheduleLocalTableSync('sim_stock_batches',id);await addAuditLog(user,'sim_stock_batch','create',null,{id,operator,quantity_cards:qty,purchase_cost_per_card:c,sale_price_per_card:p,currency});setBatchQty('250');setBatchCost('');setBatchPrice('');setSuccess(`Stock ajouté : ${qty.toLocaleString('fr-FR')} cartes SIM.`);await load()}catch(err){setError(`Stock carton non enregistré : ${err instanceof Error?err.message:String(err)}`)}finally{setBusy(false)}};
 const sellBatchRaw=async(batch:typeof batchRows[number],quantity:1|250)=>{setError('');setSuccess('');if(!session){setError('Ouvre une session de caisse avant de vendre.');return}if(batch.quantity_cards<quantity){setError(`Stock insuffisant : ${batch.quantity_cards} SIM disponibles; il en faut ${quantity}.`);return}const methodChoice=window.prompt('Paiement : 1 = Espèces, 2 = Airtel Money','1');const method=methodChoice==='1'?'cash':methodChoice==='2'?'airtel_money':null;if(!method){setError('Mode de paiement invalide.');return}const ref=(window.prompt('Référence de vente (facultatif) :')||`SIM-${Date.now()}`).trim();if(await queryOne<{id:string}>('SELECT id FROM sim_batch_sales WHERE reference=$1',[ref])){setError('Cette référence existe déjà.');return}const total=Number(batch.sale_price_per_card)*quantity,costTotal=Number(batch.purchase_cost_per_card)*quantity;if(!window.confirm(`Confirmer ${quantity===250?'un carton de 250 SIM':'une SIM'} pour ${formatCurrency(total,batch.currency_code)} ?`))return;setBusy(true);const saleId=generateId(),movementId=generateId(),at=now();try{const db=(await import('../db/localDb')).getDb;const database=await db();await database.exec('BEGIN');try{const current=await database.query<{quantity_cards:number}>('SELECT quantity_cards FROM sim_stock_batches WHERE id=$1',[batch.id]);if(Number(current.rows[0]?.quantity_cards??0)<quantity)throw new Error('Stock insuffisant au moment de la vente.');await database.query('UPDATE sim_stock_batches SET quantity_cards=quantity_cards-$1,updated_at=$2 WHERE id=$3',[quantity,at,batch.id]);await database.query('INSERT INTO sim_batch_sales (id,batch_id,store_id,cash_session_id,user_id,operator,quantity_cards,sale_amount,cost_amount,currency_code,payment_method,reference,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',[saleId,batch.id,store.id,session.id,user.id,batch.operator,quantity,total,costTotal,batch.currency_code,method,ref,at]);await database.query("INSERT INTO cash_movements (id,cash_session_id,movement_type,payment_method,amount,direction,reference_type,reference_id,user_id,reason,created_at,currency_code,original_amount,applied_rate) VALUES ($1,$2,'sale',$3,$4,'in','sim_batch_sale',$5,$6,$7,$8,$9,$4,1)",[movementId,session.id,method,total,saleId,user.id,`Vente ${quantity===250?'carton de 250 SIM':'SIM à l’unité'} — ${ref}`,at,batch.currency_code]);await database.exec('COMMIT')}catch(err){await database.exec('ROLLBACK');throw err}for(const [table,rid] of [['sim_stock_batches',batch.id],['sim_batch_sales',saleId],['cash_movements',movementId]]){await execute("INSERT INTO app_meta (key,value) VALUES ($1,'upsert') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value",[`cloud_pending:${table}:${rid}`]);scheduleLocalTableSync(table,rid)}await addAuditLog(user,'sim_batch_sale','create',null,{saleId,batchId:batch.id,quantity,reference:ref,total,costTotal});setSuccess(`Vente enregistrée : ${quantity} SIM, ${formatCurrency(total,batch.currency_code)}.`);await load();setReceipt(await buildBatchReceipt({id:saleId,operator:batch.operator,quantity_cards:quantity,sale_amount:total,currency_code:batch.currency_code,payment_method:method,reference:ref,user_id:user.id,created_at:at}))}catch(err){setError(`Vente impossible : ${err instanceof Error?err.message:String(err)}`)}finally{setBusy(false)}};
 const sellRaw=async(card:SimCard)=>{setError('');setSuccess('');if(!session){setError('Ouvre une session de caisse avant de vendre.');return}const to=window.prompt('Nom ou numéro du client (facultatif) :')||'';const methodChoice=window.prompt('Mode de paiement : 1 Espèces, 2 Airtel Money','1');const methods=['cash','airtel_money'];const method=methods[Number(methodChoice)-1];if(!method){setError('Mode de paiement invalide.');return}const ref=window.prompt('Référence unique du reçu de vente :')?.trim();if(!ref)return;if(await queryOne<{id:string}>('SELECT id FROM sim_cards WHERE sale_reference=$1',[ref])){setError('Cette référence existe déjà.');return}if(!window.confirm(`Confirmer la vente de la SIM ${card.phone_number} à ${formatCurrency(Number(card.sale_price),card.currency_code)} ?`))return;setBusy(true);const at=now();const movementId=generateId();try{const db=(await import('../db/localDb')).getDb;const database=await db();await database.exec('BEGIN');try{const cur=await database.query<{status:string}>('SELECT status FROM sim_cards WHERE id=$1',[card.id]);if(cur.rows[0]?.status!=='in_stock')throw new Error('Cette SIM n’est plus disponible.');await database.query("UPDATE sim_cards SET status='sold',sold_at=$1,sold_to=$2,sold_by=$5,sale_reference=$3 WHERE id=$4 AND status='in_stock'",[at,to,ref,card.id,user.id]);await database.query("INSERT INTO cash_movements (id,cash_session_id,movement_type,payment_method,amount,direction,reference_type,reference_id,user_id,reason,created_at,currency_code,original_amount,applied_rate) VALUES ($1,$2,'sale',$9,$3,'in','sim_sale',$4,$5,$6,$7,$8,$3,1)",[movementId,session.id,Number(card.sale_price),card.id,user.id,`Vente carte SIM ${card.phone_number} — ${ref}`,at,card.currency_code,method]);await database.exec('COMMIT')}catch(err){await database.exec('ROLLBACK');throw err}for(const [table,recordId] of [['sim_cards',card.id],['cash_movements',movementId]]){await database.query("INSERT INTO app_meta (key,value) VALUES ($1,'upsert') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value",[`cloud_pending:${table}:${recordId}`]);scheduleLocalTableSync(table,recordId)}await addAuditLog(user,'sim_card','sell',card,{reference:ref,customer:to,sessionId:session.id});setSuccess(`SIM vendue. Marge brute estimée : ${formatCurrency(Number(card.sale_price)-Number(card.purchase_cost),card.currency_code)}.`);await load();setReceipt(await buildSimReceipt({...card,status:'sold',sold_at:at,sold_to:to,sold_by:user.id,sale_reference:ref}))}catch(err){setError(`Vente non enregistrée : ${err instanceof Error?err.message:String(err)}`)}finally{setBusy(false)}};
 const add=guard(addRaw),addBatch=guard(addBatchRaw),sellBatch=guard(sellBatchRaw),sell=guard(sellRaw);
  return (
    <div className="space-y-5">
      <WorkingSessionBanner session={session as WorkingSession | null} userId={user.id} />
      <div className="page-header">
        <div>
          <h1 className="page-title flex items-center gap-2.5"><CreditCard className="h-6 w-6 text-primary-600" /> Cartes SIM</h1>
          <p className="page-subtitle">Stock, ventes unitaires ou par carton et traçabilité par agent</p>
        </div>
      </div>

      {error && <div className="flex gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"><AlertTriangle className="h-4 w-4 shrink-0" />{error}</div>}
      {success && <div className="flex gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700"><CheckCircle2 className="h-4 w-4 shrink-0" />{success}</div>}

      <form onSubmit={addBatch} className="card grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-5">
        <h2 className="font-display text-sm font-bold text-slate-900 sm:col-span-2 lg:col-span-5">Stock SIM en quantité / cartons</h2>
        <div><label className="label">Opérateur</label><select className="input" value={operator} onChange={e => setOperator(e.target.value as Operator)}>{operators.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
        <div><label className="label">Nombre de SIM reçues</label><input className="input tabular-nums" type="number" min="1" step="1" value={batchQty} onChange={e => setBatchQty(e.target.value)} required /><p className="mt-1 text-[11px] text-slate-400">1 carton = 250 SIM</p></div>
        <div><label className="label">Coût d’achat par SIM</label><input className="input tabular-nums" type="number" min="0" step="0.01" value={batchCost} onChange={e => setBatchCost(e.target.value)} required /></div>
        <div><label className="label">Prix de vente par SIM</label><input className="input tabular-nums" type="number" min="0.01" step="0.01" value={batchPrice} onChange={e => setBatchPrice(e.target.value)} required /></div>
        <div><label className="label">Devise</label><select className="input" value={currency} onChange={e => setCurrency(e.target.value as Currency)}><option>USD</option><option>CDF</option></select></div>
        <div className="sm:col-span-2 lg:col-span-5"><button type="submit" className="btn-primary" disabled={busy}><Plus className="h-4 w-4" /> Ajouter le stock SIM</button></div>
      </form>

      <div className="card p-4 sm:p-5">
        <h2 className="font-display text-sm font-bold text-slate-900">Stock SIM en vrac — vente à l’unité ou par carton</h2>
        <p className="mb-3 mt-0.5 text-xs text-slate-500">Un carton contient exactement 250 cartes. Le coût et le prix sont définis par carte SIM.</p>
        <div className="space-y-2">
          {batchRows.map(b => (
            <div key={b.id} className="flex flex-col gap-3 rounded-xl border border-slate-200 p-3.5 sm:flex-row sm:items-center">
              <div className="flex-1">
                <p className="font-display text-sm font-bold text-slate-900 tabular-nums">{b.operator.toUpperCase()} · {Number(b.quantity_cards).toLocaleString('fr-FR')} SIM en stock</p>
                <p className="mt-0.5 text-xs text-slate-500 tabular-nums">Coût/SIM {formatCurrency(Number(b.purchase_cost_per_card), b.currency_code)} · Prix/SIM {formatCurrency(Number(b.sale_price_per_card), b.currency_code)} · Cartons complets : {Math.floor(Number(b.quantity_cards) / 250)}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-secondary btn-sm" disabled={busy || b.quantity_cards < 1} onClick={() => void sellBatch(b, 1)}>Vendre 1 SIM</button>
                <button type="button" className="btn-primary btn-sm" disabled={busy || b.quantity_cards < 250} onClick={() => void sellBatch(b, 250)}>Vendre 1 carton (250)</button>
              </div>
            </div>
          ))}
          {!batchRows.length && <p className="text-sm text-slate-400">Aucun stock SIM en vrac. Ajoute le stock ci-dessus pour vendre par SIM ou carton.</p>}
        </div>
      </div>

      <form onSubmit={add} className="card grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-4">
        <h2 className="font-display text-sm font-bold text-slate-900 sm:col-span-2 lg:col-span-4">Ajouter une SIM au stock</h2>
        <div><label className="label">Opérateur</label><select className="input" value={operator} onChange={e => setOperator(e.target.value as Operator)}>{operators.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
        <div><label className="label">Numéro SIM</label><input className="input font-mono" value={phone} onChange={e => setPhone(e.target.value)} required /></div>
        <div><label className="label">Numéro de série (ICCID)</label><input className="input font-mono" value={serial} onChange={e => setSerial(e.target.value)} /></div>
        <div><label className="label">Fournisseur</label><input className="input" value={supplier} onChange={e => setSupplier(e.target.value)} /></div>
        <div><label className="label">Coût d’achat</label><input className="input tabular-nums" type="number" min="0" step="0.01" value={cost} onChange={e => setCost(e.target.value)} required /></div>
        <div><label className="label">Prix de vente</label><input className="input tabular-nums" type="number" min="0" step="0.01" value={price} onChange={e => setPrice(e.target.value)} required /></div>
        <div><label className="label">Devise</label><select className="input" value={currency} onChange={e => setCurrency(e.target.value as Currency)}><option>USD</option><option>CDF</option></select></div>
        <div className="flex items-end"><button type="submit" className="btn-primary w-full" disabled={busy}><Plus className="h-4 w-4" /> Ajouter au stock</button></div>
      </form>

      {batchSales.length > 0 && (
        <div className="card p-4 sm:p-5">
          <h2 className="mb-3 font-display text-sm font-bold text-slate-900">Ventes de SIM en vrac / cartons (tous vendeurs)</h2>
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
            {batchSales.map(b => (
              <div key={b.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0 text-sm">
                  <p className="font-semibold text-slate-900 tabular-nums">{b.operator.toUpperCase()} · {Number(b.quantity_cards).toLocaleString('fr-FR')} SIM · {formatCurrency(Number(b.sale_amount), b.currency_code)}</p>
                  <p className="font-mono text-xs text-slate-400 tabular-nums">{formatDateTime(b.created_at)} · Réf. {b.reference}</p>
                </div>
                <button type="button" className="btn-secondary btn-sm shrink-0" onClick={() => void buildBatchReceipt(b).then(setReceipt)}><Printer className="h-3.5 w-3.5" /> Reçu</button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="card overflow-hidden">
        <div className="px-4 pt-4 pb-0">
          <h2 className="font-display text-base font-bold text-slate-900">Inventaire et ventes des SIM ({visible.length})</h2>
          <p className="mt-0.5 text-xs text-slate-500">Toutes les SIM du magasin et les ventes de tous les vendeurs.</p>
        </div>
        <ServiceHistoryBar search={search} onSearch={setSearch} placeholder="Numéro, opérateur, client, référence…" filter={statusFilter} onFilter={v => setStatusFilter(v as 'all' | 'in_stock' | 'sold')} filters={[{ value: 'all', label: 'Toutes' }, { value: 'in_stock', label: 'En stock' }, { value: 'sold', label: 'Vendues' }]} />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="px-4 py-2.5 text-left">Opérateur</th>
                <th className="px-4 py-2.5 text-left">Numéro</th>
                <th className="px-4 py-2.5 text-left">Série</th>
                <th className="px-4 py-2.5 text-right">Coût</th>
                <th className="px-4 py-2.5 text-right">Prix</th>
                <th className="px-4 py-2.5 text-center">Statut</th>
                <th className="px-4 py-2.5 text-left">Date</th>
                <th className="px-4 py-2.5 text-center">Action</th>
              </tr>
            </thead>
            <tbody>
              {visible.map(r => (
                <tr key={r.id}>
                  <td className="px-4 py-2.5 font-medium capitalize text-slate-800">{r.operator}</td>
                  <td className="px-4 py-2.5 font-mono text-xs font-semibold text-slate-900">{r.phone_number}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-500">{r.serial_number || '—'}</td>
                  <td className="px-4 py-2.5 text-right text-slate-600 tabular-nums">{formatCurrency(Number(r.purchase_cost), r.currency_code)}</td>
                  <td className="px-4 py-2.5 text-right font-semibold text-slate-900 tabular-nums">{formatCurrency(Number(r.sale_price), r.currency_code)}</td>
                  <td className="px-4 py-2.5 text-center"><span className={r.status === 'in_stock' ? 'badge-success' : r.status === 'sold' ? 'badge-slate' : 'badge-warning'}>{r.status === 'in_stock' ? 'En stock' : r.status === 'sold' ? 'Vendue' : r.status}</span></td>
                  <td className="px-4 py-2.5 text-xs text-slate-500 tabular-nums">{formatDateTime(r.created_at)}</td>
                  <td className="px-4 py-2.5 text-center">
                    {r.status === 'in_stock' ? <button type="button" className="btn-primary btn-sm" disabled={busy} onClick={() => void sell(r)}>Vendre</button> : r.status === 'sold' ? <button type="button" className="btn-secondary btn-sm" onClick={() => void buildSimReceipt(r).then(setReceipt)}><Printer className="h-3.5 w-3.5" /> Reçu</button> : '—'}
                  </td>
                </tr>
              ))}
              {!visible.length && <tr><td colSpan={8} className="p-10 text-center text-sm text-slate-400">Aucune SIM trouvée.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      {receipt && <ServiceReceiptModal input={receipt} onClose={() => setReceipt(null)} />}
    </div>
  );
}
