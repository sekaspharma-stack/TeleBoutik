import { useState, useEffect, useCallback, Fragment } from 'react';
import { ScrollText, Search, ChevronRight, ChevronDown, Download, ShieldCheck } from 'lucide-react';
import { exportAuditCsv } from '../lib/secureBackup';
import { verifyAuditChain, type AuditChainReport } from '../db/audit';
import { query } from '../db/localDb';
import { useAuth } from '../context/AuthContext';
import { formatDateTime } from '../lib/utils';
import type { AuditLog } from '../types';

export default function AuditPage() {
  const { user } = useAuth();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [search, setSearch] = useState('');
  const [entityFilter, setEntityFilter] = useState('all');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [chain, setChain] = useState<AuditChainReport | null>(null);
  const [verifying, setVerifying] = useState(false);

  const loadLogs = useCallback(async () => {
    let sql = `SELECT * FROM audit_log`;
    const params: unknown[] = [];
    const conditions: string[] = [];
    if (entityFilter !== 'all') {
      conditions.push(`entity = $${params.length + 1}`);
      params.push(entityFilter);
    }
    if (search) {
      conditions.push(`(LOWER(action) LIKE $${params.length + 1} OR LOWER(entity) LIKE $${params.length + 2})`);
      params.push(`%${search.toLowerCase()}%`, `%${search.toLowerCase()}%`);
    }
    if (conditions.length > 0) {
      sql += ' WHERE ' + conditions.join(' AND ');
    }
    sql += ' ORDER BY created_at DESC LIMIT 500';
    setLogs(await query<AuditLog>(sql, params));
  }, [entityFilter, search]);

  useEffect(() => { loadLogs(); }, [loadLogs]);

  if (!user) return null;

  const entityOptions = [
    { value: 'all', label: 'Toutes' },
    { value: 'sale', label: 'Ventes' },
    { value: 'cash_session', label: 'Caisse' },
    { value: 'cash_movement', label: 'Mouvements caisse' },
    { value: 'product', label: 'Produits' },
    { value: 'stock_movement', label: 'Stock' },
    { value: 'auth', label: 'Connexions' },
  ];

  const hasChainIssue = chain && (chain.altered.length > 0 || chain.brokenLinks.length > 0);

  return (
    <div className="space-y-4">
      <div className="page-header">
        <div>
          <h1 className="page-title flex items-center gap-2.5">
            <ScrollText className="h-6 w-6 text-primary-600" />
            Piste d’Audit
          </h1>
          <p className="page-subtitle">Journal d’audit avec chaînage des empreintes ({logs.length} entrées chargées)</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary btn-sm" onClick={() => void exportAuditCsv()}>
            <Download className="h-4 w-4" /> Exporter CSV
          </button>
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={verifying}
            onClick={async () => {
              setVerifying(true);
              try {
                setChain(await verifyAuditChain());
              } finally {
                setVerifying(false);
              }
            }}
          >
            <ShieldCheck className="h-4 w-4" /> {verifying ? 'Vérification…' : 'Vérifier l’intégrité'}
          </button>
        </div>
      </div>

      {chain && (
        <div
          role="status"
          className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm ${
            hasChainIssue ? 'border-red-200 bg-red-50 text-red-700' : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            {hasChainIssue
              ? `Anomalie : ${chain.altered.length} entrée(s) modifiée(s) et ${chain.brokenLinks.length} lien(s) rompu(s) sur ${chain.total} entrées.`
              : `Chaîne intacte : ${chain.verified} entrée(s) vérifiée(s) sur ${chain.total}.`}
            {chain.legacy > 0 && ` ${chain.legacy} ancienne(s) entrée(s) (avant la correction) ne peuvent pas être vérifiées.`}
          </p>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher par action ou entité..."
            className="input pl-9"
          />
        </div>
        <select value={entityFilter} onChange={(e) => setEntityFilter(e.target.value)} className="input max-w-[200px]">
          {entityOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-sm">
            <thead>
              <tr>
                <th className="px-4 py-2.5 text-left">Date/Heure</th>
                <th className="px-4 py-2.5 text-left">Utilisateur</th>
                <th className="px-4 py-2.5 text-left">Entité</th>
                <th className="px-4 py-2.5 text-left">Action</th>
                <th className="px-4 py-2.5 text-left">Hash</th>
                <th className="w-10 px-4 py-2.5 text-center" />
              </tr>
            </thead>
            <tbody>
              {logs.map((log) => (
                <Fragment key={log.id}>
                  <tr
                    className="cursor-pointer"
                    onClick={() => setExpanded(expanded === log.id ? null : log.id)}
                  >
                    <td className="px-4 py-2.5 text-xs tabular-nums text-slate-500">{formatDateTime(log.created_at)}</td>
                    <td className="px-4 py-2.5">
                      <span className="badge-slate">{log.user_role}</span>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="badge-primary">{log.entity}</span>
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-800">{log.action}</td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-400">{log.hash?.substring(0, 16)}…</td>
                    <td className="px-4 py-2.5 text-center">
                      {expanded === log.id ? <ChevronDown className="h-4 w-4 text-slate-400" /> : <ChevronRight className="h-4 w-4 text-slate-400" />}
                    </td>
                  </tr>
                  {expanded === log.id && (
                    <tr className="bg-slate-50/70">
                      <td colSpan={6} className="px-4 py-3.5">
                        <div className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-2">
                          {log.before_data && (
                            <div>
                              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Avant</p>
                              <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-white p-2.5 font-mono text-[11px] text-slate-700">{log.before_data}</pre>
                            </div>
                          )}
                          {log.after_data && (
                            <div>
                              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Après</p>
                              <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-white p-2.5 font-mono text-[11px] text-slate-700">{log.after_data}</pre>
                            </div>
                          )}
                          <div className="sm:col-span-2 space-y-0.5 rounded-lg border border-slate-200 bg-white p-2.5">
                            <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Intégrité chaîne</p>
                            <p className="text-slate-500">
                              Hash précédent : <span className="font-mono text-slate-700 break-all">{log.prev_hash || '(origine)'}</span>
                            </p>
                            <p className="text-slate-500">
                              Hash actuel : <span className="font-mono text-slate-700 break-all">{log.hash}</span>
                            </p>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        {logs.length === 0 && (
          <div className="p-8 text-center text-sm text-slate-400">Aucune entrée d’audit</div>
        )}
      </div>
    </div>
  );
}
