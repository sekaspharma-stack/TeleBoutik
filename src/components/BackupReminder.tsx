import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DatabaseBackup, X } from 'lucide-react';
import { describeBackupAge, getLastBackupAt, isBackupOverdue, isBackupReminderSnoozed, snoozeBackupReminder } from '../lib/secureBackup';

/** Bandeau de rappel : visible uniquement pour le propriétaire / gérant quand la dernière sauvegarde dépasse 24 h. */
export default function BackupReminder({ role }: { role: string }) {
  const navigate = useNavigate();
  const [visible, setVisible] = useState(false);
  const [label, setLabel] = useState('');

  useEffect(() => {
    if (role !== 'owner' && role !== 'manager') return;
    const check = () => {
      const show = isBackupOverdue() && !isBackupReminderSnoozed();
      setVisible(show);
      if (show) setLabel(describeBackupAge(getLastBackupAt()));
    };
    check();
    const timer = window.setInterval(check, 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [role]);

  if (!visible) return null;
  return (
    <div role="alert" className="mb-4 flex items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
      <DatabaseBackup className="h-4 w-4 shrink-0 text-amber-700" />
      <div className="min-w-0 flex-1">
        <span className="font-bold">Sauvegarde recommandée · </span>
        <span>{label}. Protège les données en exportant une copie chiffrée.</span>
      </div>
      <button type="button" className="btn-primary btn-sm shrink-0" onClick={() => navigate('/settings?tab=backup')}>Sauvegarder</button>
      <button type="button" aria-label="Me le rappeler dans 4 heures" title="Me le rappeler dans 4 h" className="rounded-lg p-1 hover:bg-amber-100" onClick={() => { snoozeBackupReminder(4); setVisible(false); }}><X className="h-4 w-4" /></button>
    </div>
  );
}
