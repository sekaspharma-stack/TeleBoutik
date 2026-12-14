import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Store, Plus, Users, Power, AlertTriangle } from 'lucide-react';
import { execute, query, generateId, now } from '../db/localDb';
import { addAuditLog } from '../db/audit';
import { scheduleLocalTableSync } from '../db/syncEngine';
import { useAuth } from '../context/AuthContext';
import type { Cabin, User } from '../types';
export default function CabinsPage(){const {user,store}=useAuth();const [rows,setRows]=useState<Cabin[]>([]);const [users,setUsers]=useState<User[]>([]);const [name,setName]=useState('');const [register,setRegister]=useState('');const [assigned,setAssigned]=useState('');const [error,setError]=useState('');const [busy,setBusy]=useState(false);
 const load=useCallback(async()=>{if(!store)return;setRows(await query<Cabin>('SELECT * FROM cabins WHERE store_id=$1 ORDER BY register_number',[store.id]));setUsers(await query<User>('SELECT * FROM users WHERE active=true ORDER BY name'))},[store]);useEffect(()=>{void load()},[load]);if(!user||!store)return null;if(!['owner','manager'].includes(user.role))return <div className="card p-6">Accès réservé au propriétaire et au gérant.</div>;
 const save=async(e:FormEvent)=>{e.preventDefault();setError('');const n=Number(register);if(!name.trim()||!Number.isInteger(n)||n<1){setError('Saisis un nom et un numéro de cabine valide.');return}setBusy(true);const id=generateId();try{await execute('INSERT INTO cabins (id,store_id,name,register_number,assigned_user_id,status,created_at) VALUES ($1,$2,$3,$4,$5,\'active\',$6)',[id,store.id,name.trim(),n,assigned||null,now()]);await addAuditLog(user,'cabin','create',null,{id,name:name.trim(),register_number:n,assigned_user_id:assigned||null});scheduleLocalTableSync('cabins',id);setName('');setRegister('');setAssigned('');await load()}catch(err){setError(`Cabine non enregistrée : ${err instanceof Error?err.message:String(err)}`)}finally{setBusy(false)}};
 const toggle=async(c:Cabin)=>{const status=c.status==='active'?'inactive':'active';try{await execute('UPDATE cabins SET status=$1 WHERE id=$2',[status,c.id]);await addAuditLog(user,'cabin','status',c,{status});scheduleLocalTableSync('cabins',c.id);await load()}catch(err){setError(err instanceof Error?err.message:String(err))}};
 const assign=async(c:Cabin,uid:string)=>{try{await execute('UPDATE cabins SET assigned_user_id=$1 WHERE id=$2',[uid||null,c.id]);await addAuditLog(user,'cabin','assign',c,{assigned_user_id:uid||null});scheduleLocalTableSync('cabins',c.id);await load()}catch(err){setError(err instanceof Error?err.message:String(err))}};
  return (
    <div className="space-y-5">
      <div className="page-header">
        <div>
          <h1 className="page-title flex items-center gap-2.5">
            <Store className="h-6 w-6 text-primary-600" />
            Cabines &amp; agents
          </h1>
          <p className="page-subtitle">Registres de caisse et attribution des agents dans ce point de vente</p>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={save} className="card grid grid-cols-1 gap-3 p-4 sm:grid-cols-4">
        <div>
          <label className="label">Nom de la cabine</label>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Cabine principale" required />
        </div>
        <div>
          <label className="label">N° registre de caisse</label>
          <input className="input font-mono tabular-nums" type="number" min="1" value={register} onChange={(e) => setRegister(e.target.value)} required />
        </div>
        <div>
          <label className="label">Agent attribué</label>
          <select className="input" value={assigned} onChange={(e) => setAssigned(e.target.value)}>
            <option value="">Non attribué</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} — {u.role}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-end">
          <button className="btn-primary w-full" disabled={busy}>
            <Plus className="h-4 w-4" />
            Créer la cabine
          </button>
        </div>
      </form>

      <div className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <h2 className="font-display text-base font-bold text-slate-900">Cabines enregistrées ({rows.length})</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className="px-4 py-2.5">Cabine</th>
                <th className="px-4 py-2.5">Registre</th>
                <th className="px-4 py-2.5">Agent attribué</th>
                <th className="px-4 py-2.5">Statut</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-2.5 font-semibold text-slate-900">{c.name}</td>
                  <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600">#{c.register_number}</td>
                  <td className="px-4 py-2.5">
                    <select className="input min-w-44" value={c.assigned_user_id || ''} onChange={(e) => void assign(c, e.target.value)}>
                      <option value="">Non attribué</option>
                      {users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-4 py-2.5">
                    <span className={c.status === 'active' ? 'badge-success' : 'badge-slate'}>
                      {c.status === 'active' ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <button type="button" className="btn-secondary btn-sm" onClick={() => void toggle(c)}>
                      <Power className="h-3.5 w-3.5" />
                      {c.status === 'active' ? 'Désactiver' : 'Activer'}
                    </button>
                  </td>
                </tr>
              ))}
              {!rows.length && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-400">
                    Aucune cabine configurée.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t border-slate-100 px-4 py-3 text-xs text-slate-500 flex items-start gap-2">
          <Users className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
          <span>
            Cette première version gère les registres de caisse au sein d’un magasin. La séparation de plusieurs établissements Firebase doit être validée avant usage multi-sites.
          </span>
        </div>
      </div>
    </div>
  );
}
