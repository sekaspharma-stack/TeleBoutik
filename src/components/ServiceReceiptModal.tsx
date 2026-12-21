import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { X, Printer, Receipt as ReceiptIcon, FileText, Download, MessageCircle, Image as ImageIcon } from 'lucide-react';
import { queryOne } from '../db/localDb';
import { useAuth } from '../context/AuthContext';
import { toReceiptData, type ServiceReceiptInput } from '../lib/serviceReceipt';
import { buildFullA4PdfBlob, buildReceiptImageBlob, downloadBlob, shareReceiptFile } from '../lib/receiptExport';
import { isAndroidBrowser, printReceiptA4, printReceiptHtml, printThermalReceipt, printViaRawBt } from '../lib/receiptPrinter';

/**
 * Reçu d'un service (Unités & Megas, Airtel Money, cartes SIM).
 * Mêmes modes d'impression que le ticket de caisse : thermique Bluetooth, impression A4 plein format,
 * PDF A4 non modifiable et partage WhatsApp en fichier (PDF ou Photo). Aucune écriture en base.
 */
export default function ServiceReceiptModal({ input, onClose }: { input: ServiceReceiptInput; onClose: () => void }) {
  const { store } = useAuth();
  const [logo, setLogo] = useState('');
  const [rccm, setRccm] = useState('');
  const [ready, setReady] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [compatMode, setCompatMode] = useState(false);
  const [message, setMessage] = useState('');
  const lock = useRef(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [logoRow, rccmRow] = await Promise.all([
        queryOne<{ value: string }>("SELECT value FROM settings WHERE key = 'store_logo_data_url' LIMIT 1").catch(() => null),
        queryOne<{ value: string }>("SELECT value FROM settings WHERE key = 'store_rccm' LIMIT 1").catch(() => null),
      ]);
      if (!alive) return;
      setLogo(logoRow?.value || '');
      setRccm((rccmRow?.value || '').trim());
      setReady(true);
    })();
    return () => { alive = false; };
  }, []);

  const data = useMemo(() => (store ? toReceiptData(input, store, rccm) : null), [input, store, rccm]);
  if (!store || !data || !ready) return null;
  const widthMm = Number(store.ticket_width) || 58;

  const run = async (method: 'thermal' | 'rawbt' | 'a4' | 'pdf_download' | 'system' | 'wa_pdf' | 'wa_photo') => {
    if (lock.current) return; // verrou synchrone contre le double-clic
    lock.current = true; setPrinting(true); setMessage('');
    try {
      const el = document.getElementById('service-ticket-print');
      if (!el) throw new Error('Le contenu du reçu est introuvable.');
      const exportOptions = { cancelled: Boolean(input.cancelled) };
      if (method === 'thermal') {
        const r = await printThermalReceipt(el, widthMm, data, { compatMode });
        setMessage(`Commande envoyée${r.deviceName ? ` à « ${r.deviceName} »` : ' à l’imprimante'}. Vérifie la sortie papier.`);
      } else if (method === 'rawbt') {
        await printViaRawBt(el, widthMm, data, { compatMode });
        setMessage('Reçu transmis à l’application RawBT. Vérifie que RawBT est installé et connecté à ton imprimante Bluetooth.');
      } else if (method === 'a4') {
        await printReceiptA4(data, logo);
        setMessage('Aperçu A4 pleine page ouvert : choisis le format A4 (Enregistrer en PDF ou Imprimer). L’opération reste enregistrée.');
      } else if (method === 'pdf_download') {
        const { blob, filename } = await buildFullA4PdfBlob(data, logo, exportOptions);
        downloadBlob(blob, filename);
        setMessage('PDF A4 non modifiable téléchargé (pleine page).');
      } else if (method === 'wa_pdf') {
        const { blob, filename } = await buildFullA4PdfBlob(data, logo, exportOptions);
        const r = await shareReceiptFile(blob, filename, `Reçu ${input.ticket}`);
        setMessage(
          r === 'shared'
            ? 'Feuille de partage ouverte : choisis WhatsApp pour envoyer le PDF non modifiable.'
            : r === 'cancelled'
              ? 'Partage annulé.'
              : 'PDF A4 non modifiable téléchargé : ouvre WhatsApp et joins ce fichier.'
        );
      } else if (method === 'wa_photo') {
        const { blob, filename } = await buildReceiptImageBlob(data, logo, exportOptions);
        const r = await shareReceiptFile(blob, filename, `Reçu ${input.ticket}`);
        setMessage(
          r === 'shared'
            ? 'Feuille de partage ouverte : choisis WhatsApp pour envoyer la photo du reçu.'
            : r === 'cancelled'
              ? 'Partage annulé.'
              : 'Image PNG non modifiable téléchargée : ouvre WhatsApp et joins cette photo.'
        );
      } else {
        await printReceiptHtml(el, input.ticket, widthMm);
        setMessage('Boîte d’impression ouverte. L’opération reste enregistrée.');
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Échec de l’impression. L’opération reste enregistrée.');
    } finally { lock.current = false; setPrinting(false); }
  };

  const row = (label: string, value: string, bold = false): JSX.Element => (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><span style={{ color: '#444' }}>{label}</span>{bold ? <b>{value}</b> : <span style={{ color: '#444' }}>{value}</span>}</div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px] animate-fade-in" onClick={onClose}>
      <div className="w-full max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl animate-scale-in" onClick={(e) => e.stopPropagation()} style={{ maxWidth: store.ticket_width === '58' ? '340px' : '420px' }}>
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="grid h-8 w-8 place-items-center rounded-lg bg-emerald-50 text-emerald-700">
              <ReceiptIcon className="h-4 w-4" />
            </div>
            <h2 className="font-display text-base font-bold text-slate-900">Reçu</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            aria-label="Fermer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-4 space-y-3">
          {input.cancelled && <div className="rounded-xl border border-red-200 bg-error-50 p-2.5 text-xs font-bold text-error-700">OPÉRATION ANNULÉE — ce reçu n’a plus de valeur comptable.</div>}
          <div id="service-ticket-print" style={{ background: '#fff', color: '#000', fontFamily: "'Courier New', Courier, monospace", fontSize: 12, lineHeight: 1.35, padding: '12px 10px', border: '1px solid #e2e8f0', borderRadius: 8 }}>
            <div style={{ textAlign: 'center' }}>
              {logo
                ? <img src={logo} alt={`Logo ${store.name}`} style={{ display: 'block', margin: '0 auto 6px', maxHeight: 64, maxWidth: '80%', objectFit: 'contain' }} />
                : <div style={{ fontWeight: 700, fontSize: 18, marginBottom: 4 }}>{store.name}</div>}
              {rccm && <div style={{ fontWeight: 700, fontSize: 13, letterSpacing: 0.5 }}>RCCM : {rccm}</div>}
              {store.phone && <div style={{ color: '#444' }}>Tél: {store.phone}</div>}
              <div style={{ fontWeight: 700, fontSize: 13, marginTop: 4 }}>{data.title}</div>
            </div>
            <div style={{ borderTop: '2px solid #000', margin: '8px 0' }} />
            {row('Ticket :', data.ticket, true)}
            {row('Date :', data.date)}
            {row('Vendeur :', data.seller || '—')}
            {row('Client :', data.customer, true)}
            {(data.details ?? []).map((d) => <div key={d.label}>{row(`${d.label} :`, d.value)}</div>)}
            <div style={{ borderTop: '1px dashed #000', margin: '8px 0' }} />
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr style={{ borderBottom: '1px solid #000' }}>
                <th style={{ textAlign: 'left', padding: '2px 0', fontWeight: 400 }}>LIBELLÉ</th>
                <th style={{ textAlign: 'center', padding: '2px 0', fontWeight: 400 }}>QTÉ</th>
                <th style={{ textAlign: 'right', padding: '2px 0', fontWeight: 400 }}>P.U.</th>
                <th style={{ textAlign: 'right', padding: '2px 0', fontWeight: 400 }}>TOTAL</th>
              </tr></thead>
              <tbody>{data.lines.map((l, i) => (
                <tr key={i} style={{ verticalAlign: 'top' }}>
                  <td style={{ padding: '6px 4px 6px 0' }}><b>{l.name}</b></td>
                  <td style={{ textAlign: 'center', padding: '6px 0' }}>{l.qty}</td>
                  <td style={{ textAlign: 'right', padding: '6px 0 6px 4px', color: '#444', whiteSpace: 'nowrap' }}>{l.unit}</td>
                  <td style={{ textAlign: 'right', padding: '6px 0 6px 4px', fontWeight: 700, whiteSpace: 'nowrap' }}>{l.total}</td>
                </tr>))}</tbody>
            </table>
            <div style={{ borderTop: '1px dashed #000', margin: '6px 0' }} />
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '2px 0' }}><span>Sous-total :</span><b>{data.subtotal}</b></div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, background: '#000', color: '#fff', fontWeight: 700, fontSize: 15, padding: '5px 8px', margin: '6px 0', WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' } as CSSProperties}><span>TOTAL :</span><span>{data.total}</span></div>
            <div style={{ borderTop: '1px dashed #000', margin: '6px 0' }} />
            {data.payments.map((p, i) => <div key={i}>{row(`${p.label} :`, p.amount)}</div>)}
            {data.change && <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontWeight: 700 }}><span>Rendu :</span><span>= {data.change}</span></div>}
            <div style={{ border: '2px solid #000', textAlign: 'center', fontSize: 11, padding: '6px 8px', margin: '10px 0', textTransform: 'uppercase' }}>{data.warning}</div>
            <div style={{ textAlign: 'center', fontWeight: 700, fontSize: 13, padding: '4px 0' }}>{data.footer}</div>
          </div>
        </div>
        <label className="mx-4 mb-2.5 flex cursor-pointer select-none items-center gap-2 text-xs text-slate-600">
          <input type="checkbox" checked={compatMode} onChange={(e) => setCompatMode(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-primary-600" />
          Mode compatible thermique (sans logo, paquets 20 octets)
        </label>
        {message && <div className="mx-4 mb-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700" role="status">{message}</div>}
        <div className="sticky bottom-0 flex flex-wrap gap-2 border-t border-slate-200 bg-white px-4 py-3">
          <button type="button" onClick={() => void run('thermal')} disabled={printing} className="btn-primary btn-sm flex-1 disabled:opacity-60"><Printer className="h-3.5 w-3.5" />{printing ? 'Envoi…' : 'Thermique Bluetooth'}</button>
          {isAndroidBrowser() && <button type="button" onClick={() => void run('rawbt')} disabled={printing} className="btn-secondary btn-sm flex-1 disabled:opacity-60" title="Envoyer le ticket ESC/POS via l’application Android RawBT (imprimantes Bluetooth classiques SPP)"><Printer className="h-3.5 w-3.5" />Via RawBT</button>}
          <button type="button" onClick={() => void run('a4')} disabled={printing} className="btn-primary btn-sm flex-1 disabled:opacity-60" title="Imprimer la facture en plein format A4"><FileText className="h-3.5 w-3.5" />Facture A4</button>
          <button type="button" onClick={() => void run('pdf_download')} disabled={printing} className="btn-secondary btn-sm flex-1 disabled:opacity-60" title="Télécharger la facture PDF A4 non modifiable"><Download className="h-3.5 w-3.5" />PDF A4</button>
          <button type="button" onClick={() => void run('system')} disabled={printing} className="btn-secondary btn-sm flex-1 disabled:opacity-60"><Printer className="h-3.5 w-3.5" />Imprimer ticket</button>
          <button type="button" onClick={() => void run('wa_pdf')} disabled={printing} className="btn-secondary btn-sm flex-1 disabled:opacity-60" title="Partager le reçu en PDF A4 non modifiable via WhatsApp"><MessageCircle className="h-3.5 w-3.5" />WhatsApp PDF</button>
          <button type="button" onClick={() => void run('wa_photo')} disabled={printing} className="btn-secondary btn-sm flex-1 disabled:opacity-60" title="Partager le reçu en image PNG non modifiable via WhatsApp"><ImageIcon className="h-3.5 w-3.5" />WhatsApp Photo</button>
          <button type="button" onClick={onClose} className="btn-secondary btn-sm">Fermer</button>
        </div>
      </div>
    </div>
  );
}
