import { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, Wrench, CreditCard, PackageSearch, BarChart3, Building2, Barcode, Camera, RefreshCw } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { query } from '../db/localDb';
import { todayStr } from '../lib/utils';
import { getMarginByProduct, getConsolidatedSales } from '../db/operations';
import WarrantyTab from '../components/ops/WarrantyTab';
import RepairsTab from '../components/ops/RepairsTab';
import DebtsTab from '../components/ops/DebtsTab';
import RestockSection from '../components/ops/RestockSection';
import CameraScanner from '../components/CameraScanner';
import { printBarcodeLabel } from '../lib/labels';

type Tab = 'warranty'|'repairs'|'debts'|'stock'|'labels'|'stores';
type Customer = {id:string;name:string;phone:string};
type ProductRow = {variant_id:string;product_name?:string;currency_code?:string;brand?:string;model?:string;sku?:string;barcode?:string;quantity?:number;min_stock?:number;suggested_quantity?:number;revenue?:number;cost?:number;margin?:number};
type StoreSales = {store_id:string;store_name:string;currency_code?:string;sale_count:number;revenue:number;cost:number;margin:number};
const tabs: {id:Tab;label:string;icon:typeof ShieldCheck}[] = [
 {id:'warranty',label:'Garantie IMEI',icon:ShieldCheck},{id:'repairs',label:'SAV / réparations',icon:Wrench},{id:'debts',label:'Dettes clients',icon:CreditCard},{id:'stock',label:'Stock & marges',icon:PackageSearch},{id:'labels',label:'Étiquettes / scan',icon:Barcode},{id:'stores',label:'Multi-boutiques',icon:Building2}
];
const today = () => todayStr();
const money = (v:number, c='CDF') => new Intl.NumberFormat('fr-CD',{style:'currency',currency:c,maximumFractionDigits:c==='CDF'?0:2}).format(Number(v||0));

export default function OperationsPage(){
 const {user,store}=useAuth();
 const [tab,setTab]=useState<Tab>('warranty');
 const [busy,setBusy]=useState(false); const [error,setError]=useState(''); const [notice,setNotice]=useState('');
 const [customers,setCustomers]=useState<Customer[]>([]); const [margins,setMargins]=useState<ProductRow[]>([]); const [storeSales,setStoreSales]=useState<StoreSales[]>([]); const [products,setProducts]=useState<ProductRow[]>([]);
 const [fromDate,setFromDate]=useState(today()); const [toDate,setToDate]=useState(today());
 const [labelForm,setLabelForm]=useState({variant_id:'',name:'',sku:'',barcode:'',imei:'',price:''}); const [scanOpen,setScanOpen]=useState(false);
 const canManage = user?.role==='owner'||user?.role==='manager';
 const load = useCallback(async()=>{
  if(!store) return; setBusy(true); setError('');
  try {
   const [cs,ms,ss,pr] = await Promise.all([
    query<Customer>('SELECT id,name,phone FROM customers ORDER BY name'),
    getMarginByProduct(store.id,fromDate,toDate) as Promise<ProductRow[]>,
    canManage ? getConsolidatedSales(fromDate,toDate) as Promise<StoreSales[]> : Promise.resolve([]),
    query<ProductRow>(`SELECT pv.id AS variant_id,p.brand || ' ' || p.model AS product_name,pv.sku,pv.barcode,pv.sale_price AS revenue FROM product_variants pv JOIN products p ON p.id=pv.product_id ORDER BY p.brand,p.model`)
   ]);
   setCustomers(cs);setMargins(ms);setStoreSales(ss);setProducts(pr);
  } catch(e){setError(e instanceof Error?e.message:'Impossible de charger les modules.');} finally {setBusy(false);}
 },[store,fromDate,toDate,canManage]);
 useEffect(()=>{void load();},[load]);
 const notify=(s:string)=>{setNotice(s);window.setTimeout(()=>setNotice(''),4000)};
 const onScan=useCallback((value:string)=>{setScanOpen(false);setLabelForm(f=>({...f,imei:value,barcode:value,sku:f.sku||value}));notify(`Code détecté : ${value}`);},[]);
 if(!user||!store)return null;
  return (
    <div className="space-y-5">
      <div className="page-header">
        <div>
          <h1 className="page-title">Gestion avancée</h1>
          <p className="page-subtitle">Garantie, SAV, dettes, stock, étiquettes et consolidation des boutiques.</p>
        </div>
        <button type="button" onClick={() => void load()} className="btn-secondary btn-sm self-start sm:self-auto" aria-label="Actualiser">
          <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />
          Actualiser
        </button>
      </div>

      {error && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
          <span>{error}</span>
          <button type="button" className="text-xs font-semibold underline" onClick={() => setError('')}>
            Fermer
          </button>
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800">
          {notice}
        </div>
      )}

      <div className="segmented" role="tablist" aria-label="Modules avancés">
        {tabs.map((t) => (
          <button
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`segmented-btn ${tab === t.id ? 'segmented-btn-active' : ''}`}
          >
            <t.icon className="h-3.5 w-3.5" />
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'warranty' && <WarrantyTab store={store} user={user} customers={customers} notify={notify} fail={setError} />}
      {tab === 'repairs' && <RepairsTab store={store} user={user} customers={customers} notify={notify} fail={setError} />}
      {tab === 'debts' && <DebtsTab store={store} user={user} customers={customers} notify={notify} fail={setError} />}

      {tab === 'stock' && (
        <section className="space-y-4">
          <RestockSection store={store} notify={notify} fail={setError} />
          <div className="card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
              <h2 className="flex items-center gap-2 font-display text-base font-bold text-slate-900">
                <BarChart3 className="h-4 w-4 text-primary-600" />
                Marge par produit
              </h2>
              <div className="flex flex-wrap gap-2">
                <input type="date" className="input w-auto" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
                <input type="date" className="input w-auto" value={toDate} onChange={(e) => setToDate(e.target.value)} />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="text-left">
                    <th className="px-4 py-2.5">Produit</th>
                    <th className="px-4 py-2.5">Devise</th>
                    <th className="px-4 py-2.5 text-right">Qté</th>
                    <th className="px-4 py-2.5 text-right">Ventes</th>
                    <th className="px-4 py-2.5 text-right">Coût</th>
                    <th className="px-4 py-2.5 text-right">Marge</th>
                  </tr>
                </thead>
                <tbody>
                  {margins.map((r, i) => {
                    const cur = r.currency_code || store.currency;
                    return (
                      <tr key={`${r.variant_id}-${cur}-${i}`}>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{r.product_name || r.variant_id}</td>
                        <td className="px-4 py-2.5"><span className="badge-slate">{cur}</span></td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-slate-600">{r.quantity}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{money(Number(r.revenue), cur)}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-slate-500">{money(Number(r.cost), cur)}</td>
                        <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-emerald-700">{money(Number(r.margin), cur)}</td>
                      </tr>
                    );
                  })}
                  {margins.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-6 text-center text-sm text-slate-400">
                        Aucune vente pour cette période.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {tab === 'labels' && (
        <section className="grid gap-4 xl:grid-cols-2">
          <div className="card space-y-3 p-4 sm:p-5">
            <h2 className="font-display text-base font-bold text-slate-900">Étiquette imprimable</h2>
            <div>
              <label className="label">Produit</label>
              <select
                className="input"
                value={labelForm.variant_id}
                onChange={(e) => {
                  const p = products.find((x) => x.variant_id === e.target.value);
                  setLabelForm((f) => ({ ...f, variant_id: e.target.value, name: p?.product_name || '', sku: p?.sku || '', barcode: p?.barcode || '' }));
                }}
              >
                <option value="">Saisie manuelle / IMEI seul</option>
                {products.map((p) => (
                  <option key={p.variant_id} value={p.variant_id}>
                    {p.product_name} — {p.sku}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Nom produit</label>
              <input className="input" value={labelForm.name} onChange={(e) => setLabelForm((f) => ({ ...f, name: e.target.value }))} />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="label">SKU</label>
                <input className="input font-mono" value={labelForm.sku} onChange={(e) => setLabelForm((f) => ({ ...f, sku: e.target.value }))} />
              </div>
              <div>
                <label className="label">Code-barres</label>
                <input className="input font-mono" value={labelForm.barcode} onChange={(e) => setLabelForm((f) => ({ ...f, barcode: e.target.value }))} />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="label">IMEI (facultatif)</label>
                <input className="input font-mono" value={labelForm.imei} onChange={(e) => setLabelForm((f) => ({ ...f, imei: e.target.value }))} />
              </div>
              <div>
                <label className="label">Prix affiché</label>
                <input className="input tabular-nums" value={labelForm.price} onChange={(e) => setLabelForm((f) => ({ ...f, price: e.target.value }))} />
              </div>
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <button type="button" className="btn-secondary" onClick={() => setScanOpen(true)}>
                <Camera className="h-4 w-4" />
                Scanner caméra
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  try {
                    printBarcodeLabel({
                      name: labelForm.name || 'TeleBoutik',
                      sku: labelForm.sku || labelForm.barcode || labelForm.imei,
                      barcode: labelForm.barcode,
                      imei: labelForm.imei,
                      price: labelForm.price,
                    });
                  } catch (e) {
                    setError(e instanceof Error ? e.message : 'Impression impossible.');
                  }
                }}
              >
                <Barcode className="h-4 w-4" />
                Imprimer étiquette
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Le scan caméra requiert HTTPS, l’autorisation de caméra et la prise en charge BarcodeDetector. Un lecteur Bluetooth/USB reste compatible.
            </p>
          </div>

          <div className="card p-4 sm:p-5 space-y-2.5 self-start">
            <h2 className="font-display text-base font-bold text-slate-900">Conseils d’impression</h2>
            <p className="text-sm text-slate-600">
              Format thermique prévu : <span className="font-mono font-semibold">50 × 30 mm</span>. Dans la boîte d’impression, sélectionne l’imprimante d’étiquettes et vérifie l’échelle à 100 %.
            </p>
            <p className="text-sm text-slate-600">
              Le code est imprimé en caractères lisibles. Pour un véritable code-barres graphique scannable, une bibliothèque de génération de code-barres devra être ajoutée et validée sur le modèle d’imprimante utilisé.
            </p>
          </div>
        </section>
      )}

      {tab === 'stores' && (
        <section className="card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">Tableau consolidé des boutiques</h2>
              <p className="text-xs text-slate-500">Visible aux gérants/propriétaires. Les données sont consolidées depuis la base locale synchronisée.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <input type="date" className="input w-auto" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
              <input type="date" className="input w-auto" value={toDate} onChange={(e) => setToDate(e.target.value)} />
            </div>
          </div>
          {!canManage ? (
            <p className="p-4 text-sm text-red-700">Accès réservé au gérant ou propriétaire.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="text-left">
                    <th className="px-4 py-2.5">Boutique</th>
                    <th className="px-4 py-2.5">Devise</th>
                    <th className="px-4 py-2.5 text-right">Nombre de ventes</th>
                    <th className="px-4 py-2.5 text-right">Chiffre d’affaires</th>
                    <th className="px-4 py-2.5 text-right">Coût</th>
                    <th className="px-4 py-2.5 text-right">Marge</th>
                  </tr>
                </thead>
                <tbody>
                  {storeSales.map((s) => {
                    const cur = s.currency_code || store.currency;
                    return (
                      <tr key={`${s.store_id}-${cur}`}>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{s.store_name || s.store_id}</td>
                        <td className="px-4 py-2.5"><span className="badge-slate">{cur}</span></td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-slate-600">{s.sale_count}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{money(Number(s.revenue), cur)}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-slate-500">{money(Number(s.cost), cur)}</td>
                        <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-emerald-700">{money(Number(s.margin), cur)}</td>
                      </tr>
                    );
                  })}
                  {storeSales.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-6 text-center text-sm text-slate-400">
                        Aucune vente consolidée sur cette période.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {scanOpen && <CameraScanner onDetected={onScan} onClose={() => setScanOpen(false)} />}
    </div>
  );
}
