import { useState, useEffect, useCallback } from 'react';
import { Delete, ChevronLeft, UserRound, ShieldCheck, ArrowRight } from 'lucide-react';
import { useAuth, listLoginUsers, type LoginUser } from '../context/AuthContext';
import { queryOne } from '../db/localDb';
import { getLockStatus, formatLockDelay, userLockKey } from '../db/pinGuard';
import { roleLabel } from '../lib/utils';

const PIN_LENGTH = 4;
const STORE_LOGO_KEY = 'teleboutik:store-logo';

function readCachedLogo(): string | null {
  try {
    return localStorage.getItem(STORE_LOGO_KEY) || null;
  } catch {
    return null;
  }
}

export default function LoginPage({ booting = false }: { booting?: boolean }) {
  const { login, store } = useAuth();
  const [users, setUsers] = useState<LoginUser[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [selected, setSelected] = useState<LoginUser | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [storeLogo, setStoreLogo] = useState<string | null>(() => readCachedLogo());
  let cachedStoreName = '';
  try { cachedStoreName = localStorage.getItem('teleboutik:store-name') ?? ''; } catch { /* ignore */ }

  useEffect(() => {
    let cancelled = false;
    setLoadingUsers(true);
    listLoginUsers()
      .then((list) => { if (!cancelled) setUsers(list); })
      .catch(() => { if (!cancelled) setError('Base locale indisponible, réessayez dans un instant'); })
      .finally(() => { if (!cancelled) setLoadingUsers(false); });

    if (!booting) {
      queryOne<{ value: string }>("SELECT value FROM settings WHERE key = 'store_logo_data_url' LIMIT 1")
        .then((row) => {
          if (cancelled) return;
          const logo = row?.value || null;
          setStoreLogo(logo);
          try {
            if (logo) localStorage.setItem(STORE_LOGO_KEY, logo);
            else localStorage.removeItem(STORE_LOGO_KEY);
          } catch { /* stockage indisponible */ }
        })
        .catch(() => { /* logo boutique optionnel */ });
    }

    return () => { cancelled = true; };
  }, [booting]);

  const chooseUser = async (user: LoginUser) => {
    setSelected(user);
    setPin('');
    setError('');
    try {
      const lock = await getLockStatus(userLockKey(user.id));
      if (lock.locked) setError(`Compte bloqué après trop d'essais. Réessayez dans ${formatLockDelay(lock.retryAfterMs)}.`);
    } catch { /* l'état sera revérifié à la connexion */ }
  };

  useEffect(() => {
    if (!selected && users.length === 1) void chooseUser(users[0]);
  }, [users]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSubmit = useCallback(async () => {
    if (!selected || pin.length !== PIN_LENGTH) return;
    setChecking(true);
    try {
      const result = await login(selected.id, pin);
      if (!result.ok) {
        if (result.reason === 'locked') setError(`Compte bloqué après 5 essais incorrects. Réessayez dans ${formatLockDelay(result.retryAfterMs)}.`);
        else if (result.reason === 'invalid') setError(`Code PIN incorrect. ${result.attemptsLeft} essai${result.attemptsLeft > 1 ? 's' : ''} restant${result.attemptsLeft > 1 ? 's' : ''} avant blocage.`);
        else { setError('Ce compte n’est plus disponible.'); setSelected(null); }
        setPin('');
      }
    } catch {
      setError('Base locale indisponible, réessayez dans un instant');
      setPin('');
    } finally {
      setChecking(false);
    }
  }, [selected, pin, login]);

  useEffect(() => {
    if (selected && pin.length === PIN_LENGTH) {
      void handleSubmit();
    }
  }, [pin, selected, handleSubmit]);

  const handleKey = useCallback((key: string) => {
    if (checking || pin.length >= PIN_LENGTH) return;
    setError('');
    setPin((prev) => (prev.length < PIN_LENGTH ? prev + key : prev));
  }, [checking, pin.length]);

  const handleDelete = useCallback(() => {
    setError('');
    setPin((prev) => prev.slice(0, -1));
  }, []);

  const backToUsers = useCallback(() => {
    setSelected(null);
    setPin('');
    setError('');
  }, []);

  // Support clavier physique (0-9, Retour arrière, Échap) sur ordinateur
  useEffect(() => {
    if (!selected) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        handleKey(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleDelete();
      } else if (e.key === 'Escape' && users.length > 1) {
        e.preventDefault();
        backToUsers();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selected, handleKey, handleDelete, backToUsers, users.length]);

  return (
    <div className="min-h-screen flex items-center justify-center p-4 sm:p-6 bg-ink-950" style={{ backgroundImage: 'radial-gradient(1000px 540px at 20% 0%, rgb(15 125 130 / 0.22) 0%, transparent 60%), radial-gradient(800px 500px at 90% 100%, rgb(15 125 130 / 0.12) 0%, transparent 60%)' }}>
      <div className="w-full max-w-4xl overflow-hidden rounded-2xl border border-white/10 bg-white shadow-2xl lg:grid lg:grid-cols-12 dark:bg-[#121a20] dark:border-[#212e37]">
        {/* Panneau gauche : identité de la boutique */}
        <div className="flex flex-col justify-between bg-ink-900 p-6 sm:p-8 text-white lg:col-span-5 lg:border-r lg:border-white/10">
          <div>
            <div className="flex items-center gap-3">
              {storeLogo ? (
                <img
                  src={storeLogo}
                  alt="Logo de la boutique"
                  className="h-11 w-11 shrink-0 rounded-xl bg-white object-contain p-0.5 shadow-sm ring-1 ring-white/15"
                />
              ) : (
                <img
                  src="/favicon.svg"
                  alt="Logo TeleBoutik"
                  className="h-11 w-11 shrink-0 rounded-xl object-contain shadow-sm ring-1 ring-white/15"
                />
              )}
              <div>
                <h1 className="font-display text-xl font-bold tracking-tight text-white">TeleBoutik POS</h1>
                <p className="text-xs font-medium text-primary-300">{store?.name ?? (cachedStoreName || 'Point de vente')}</p>
              </div>
            </div>

            <div className="mt-8 hidden lg:block space-y-3">
              <p className="font-display text-2xl font-bold leading-snug text-white">
                Gestion unifiée de votre comptoir et de vos services.
              </p>
              <p className="text-sm leading-relaxed text-slate-400">
                Ventes boutique, traçabilité IMEI, Airtel Money, unités, cartes SIM et clôture de caisse en mode local ou synchronisé.
              </p>
            </div>
          </div>

          <div className="mt-6 hidden lg:flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 text-xs text-slate-300">
            <ShieldCheck className="h-4 w-4 shrink-0 text-primary-300" />
            <span>Accès sécurisé par code PIN personnel et piste d’audit locale.</span>
          </div>
        </div>

        {/* Panneau droit : sélection compte & pavé PIN */}
        <div className="p-6 sm:p-8 lg:col-span-7 flex flex-col justify-center">
          {!selected ? (
            <div>
              <div className="mb-5">
                <h2 className="font-display text-lg font-bold text-slate-900">Connexion à la session</h2>
                <p className="text-sm text-slate-500">Sélectionnez votre profil pour saisir votre code PIN.</p>
              </div>
              {error && <p className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 animate-fade-in" role="alert">{error}</p>}
              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {users.map((u) => (
                  <button
                    key={u.id}
                    onClick={() => void chooseUser(u)}
                    className="group flex w-full items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-left hover:border-primary-400 hover:bg-primary-50/50 active:bg-primary-100"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-primary-100 text-primary-700 font-bold">
                        <UserRound className="h-5 w-5" />
                      </span>
                      <div className="min-w-0">
                        <span className="block truncate text-sm font-bold text-slate-900">{u.name}</span>
                        <span className="block text-xs text-slate-500">{roleLabel(u.role)}</span>
                      </div>
                    </div>
                    <ArrowRight className="h-4 w-4 text-slate-400 group-hover:text-primary-600 transition-colors shrink-0" />
                  </button>
                ))}
                {!loadingUsers && users.length === 0 && !error && (
                  <p className="py-6 text-center text-sm text-slate-500">Aucun compte actif trouvé.</p>
                )}
              </div>
            </div>
          ) : (
            <div className="mx-auto w-full max-w-xs">
              {users.length > 1 && (
                <button
                  onClick={backToUsers}
                  disabled={checking}
                  className="mb-4 inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-800 disabled:opacity-50"
                >
                  <ChevronLeft className="h-4 w-4" /> Changer de compte
                </button>
              )}

              <div className="mb-5 text-center">
                <div className="mx-auto mb-2 grid h-11 w-11 place-items-center rounded-xl bg-primary-100 text-sm font-bold text-primary-700">
                  {selected.name.charAt(0).toUpperCase()}
                </div>
                <p className="font-display text-base font-bold text-slate-900">{selected.name}</p>
                <p className="text-xs text-slate-500">{roleLabel(selected.role)} · Saisissez votre PIN (4 chiffres)</p>
              </div>

              <div className="mb-5 flex justify-center gap-3" aria-label={`PIN saisi : ${pin.length} sur ${PIN_LENGTH}`}>
                {Array.from({ length: PIN_LENGTH }).map((_, i) => (
                  <div
                    key={i}
                    className={`h-3.5 w-3.5 rounded-full border transition-all ${
                      i < pin.length
                        ? 'border-primary-600 bg-primary-600 scale-110'
                        : 'border-slate-300 bg-slate-100'
                    }`}
                  />
                ))}
              </div>

              {error && (
                <p className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-center text-xs font-medium text-red-700 animate-fade-in" role="alert">
                  {error}
                </p>
              )}

              <div className="grid grid-cols-3 gap-2">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleKey(key)}
                    className="h-14 rounded-xl border border-slate-200 bg-slate-50 font-display text-lg font-bold text-slate-800 hover:border-primary-300 hover:bg-primary-50/70 hover:text-primary-800 active:bg-primary-100"
                  >
                    {key}
                  </button>
                ))}
                <div />
                <button
                  type="button"
                  onClick={() => handleKey('0')}
                  className="h-14 rounded-xl border border-slate-200 bg-slate-50 font-display text-lg font-bold text-slate-800 hover:border-primary-300 hover:bg-primary-50/70 hover:text-primary-800 active:bg-primary-100"
                >
                  0
                </button>
                <button
                  type="button"
                  onClick={handleDelete}
                  aria-label="Effacer un chiffre"
                  className="flex h-14 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600 active:bg-red-100"
                >
                  <Delete className="w-5 h-5" />
                </button>
              </div>
            </div>
          )}

          <div className="mt-6 border-t border-slate-100 pt-4 text-center">
            <p className="text-xs text-slate-400" role="status">
              {checking
                ? 'Vérification du code PIN…'
                : booting
                  ? 'Initialisation de la base locale…'
                  : selected
                    ? 'Clavier numérique ou pavé tactile pris en charge.'
                    : loadingUsers
                      ? 'Chargement des comptes…'
                      : 'Choisissez un profil utilisateur.'}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
