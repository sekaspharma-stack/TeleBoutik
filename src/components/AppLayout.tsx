import { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  ShoppingCart,
  LayoutDashboard,
  Package,
  Receipt,
  Wallet,
  Smartphone,
  RadioTower,
  CreditCard,
  BarChart3,
  Building2,
  Users,
  ScrollText,
  Settings,
  ShieldCheck,
  LogOut,
  Store,
  RefreshCw,
  Menu,
  X,
  Cloud,
  WifiOff,
  CloudUpload,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { queryOne } from '../db/localDb';
import { useSync } from '../context/SyncContext';
import { roleLabel } from '../lib/utils';
import HelpInfo from './HelpInfo';
import BackupReminder from './BackupReminder';
import ThemeToggle from './ThemeToggle';

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  roles: string[];
  section: 'main' | 'telecom' | 'finance' | 'system';
}

const ALL_NAV_ITEMS: NavItem[] = [
  { to: '/dashboard', label: 'Tableau de Bord', icon: LayoutDashboard, roles: ['owner', 'manager', 'seller', 'accountant'], section: 'main' },
  { to: '/pos', label: 'Point de Vente', icon: ShoppingCart, roles: ['owner', 'manager', 'seller'], section: 'main' },
  { to: '/stock', label: 'Stock & IMEI', icon: Package, roles: ['owner', 'manager', 'seller'], section: 'main' },
  { to: '/sales', label: 'Ventes & Reçus', icon: Receipt, roles: ['owner', 'manager', 'seller', 'accountant'], section: 'main' },
  { to: '/customers', label: 'Clients', icon: Users, roles: ['owner', 'manager', 'seller'], section: 'main' },
  { to: '/airtel-money', label: 'Shop Airtel Money', icon: Smartphone, roles: ['owner', 'manager', 'seller'], section: 'telecom' },
  { to: '/telecom-sales', label: 'Unités & Megas', icon: RadioTower, roles: ['owner', 'manager', 'seller'], section: 'telecom' },
  { to: '/sim-cards', label: 'Cartes SIM', icon: CreditCard, roles: ['owner', 'manager', 'seller'], section: 'telecom' },
  { to: '/cash', label: 'Caisse', icon: Wallet, roles: ['owner', 'manager', 'seller'], section: 'finance' },
  { to: '/reports-commissions', label: 'Rapports & Com.', icon: BarChart3, roles: ['owner', 'manager', 'accountant'], section: 'finance' },
  { to: '/operations', label: 'Gestion avancée', icon: ShieldCheck, roles: ['owner', 'manager', 'seller', 'accountant'], section: 'finance' },
  { to: '/cabins', label: 'Cabines & Agents', icon: Building2, roles: ['owner', 'manager'], section: 'system' },
  { to: '/audit', label: 'Piste d’Audit', icon: ScrollText, roles: ['owner'], section: 'system' },
  { to: '/settings', label: 'Paramètres', icon: Settings, roles: ['owner', 'manager'], section: 'system' },
];

const SECTIONS: { key: NavItem['section']; label: string }[] = [
  { key: 'main', label: 'Commerce & Ventes' },
  { key: 'telecom', label: 'Mobile Money & Télécom' },
  { key: 'finance', label: 'Trésorerie & Suivi' },
  { key: 'system', label: 'Administration' },
];

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, store, logout } = useAuth();
  const { isOnline, pendingCount, isSyncing, refreshData, isRefreshing, refreshMessage } = useSync();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [storeLogo, setStoreLogo] = useState<string | null>(null);
  const { pathname } = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    const syncCache = (logo: string | null) => {
      try {
        if (logo) localStorage.setItem('teleboutik:store-logo', logo);
        else localStorage.removeItem('teleboutik:store-logo');
      } catch { /* stockage indisponible */ }
    };
    const onLogoUpdated = (event: Event) => {
      const logo = (event as CustomEvent<string>).detail || null;
      setStoreLogo(logo);
      syncCache(logo);
    };
    window.addEventListener('teleboutik:store-logo-updated', onLogoUpdated);
    queryOne<{ value: string }>("SELECT value FROM settings WHERE key = 'store_logo_data_url' LIMIT 1")
      .then((row) => {
        if (!active) return;
        const logo = row?.value || null;
        setStoreLogo(logo);
        syncCache(logo);
      })
      .catch((error) => console.warn('Logo boutique indisponible :', error));
    return () => { active = false; window.removeEventListener('teleboutik:store-logo-updated', onLogoUpdated); };
  }, [store?.id]);

  const refreshApplication = () => { void refreshData(); };

  if (!user) return null;

  const syncBarVisible = !isOnline || pendingCount > 0 || isSyncing;
  const navItems = ALL_NAV_ITEMS.filter((item) => item.roles.includes(user.role));
  const activeRoute = ALL_NAV_ITEMS.find((item) => item.to === pathname);
  const closeSidebar = () => setSidebarOpen(false);
  const canOpenPos = ['owner', 'manager', 'seller'].includes(user.role) && pathname !== '/pos';

  return (
    <div className="min-h-screen">
      {refreshMessage && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-4 left-4 right-4 z-[80] mx-auto max-w-lg rounded-xl border px-4 py-3 text-sm shadow-lg ${
            refreshMessage.startsWith('Données actualisées')
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-amber-200 bg-amber-50 text-amber-950'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <span>{refreshMessage}</span>
            <button type="button" onClick={() => useSync.setState({ refreshMessage: null })} aria-label="Fermer le message" className="font-bold">×</button>
          </div>
        </div>
      )}

      {/* Barre supérieure mobile / tablette */}
      <header className={`lg:hidden fixed ${syncBarVisible ? 'top-7' : 'top-0'} inset-x-0 z-40 flex h-14 items-center justify-between border-b border-slate-200 bg-white/90 px-3 backdrop-blur-md no-select transition-all`}>
        <button
          onClick={() => setSidebarOpen(true)}
          className="grid h-10 w-10 place-items-center rounded-lg text-slate-600 hover:bg-slate-100 active:bg-slate-200/70"
          aria-label="Ouvrir le menu"
        >
          <Menu className="h-5 w-5" />
        </button>
        <button
          type="button"
          onClick={refreshApplication}
          disabled={isRefreshing}
          title={refreshMessage || 'Actualiser les données'}
          aria-label="Actualiser les données TeleBoutik"
          className="flex items-center gap-2 rounded-lg px-2 py-1 hover:bg-slate-100 disabled:opacity-60"
        >
          {isRefreshing
            ? <RefreshCw className="h-4 w-4 animate-spin text-primary-600" />
            : storeLogo
              ? <img src={storeLogo} alt="Logo de la boutique" className="h-7 w-7 rounded-md object-contain" />
              : <div className="grid h-7 w-7 place-items-center rounded-md bg-ink-900"><Store className="h-3.5 w-3.5 text-primary-300" /></div>}
          <span className="font-display text-sm font-bold tracking-tight text-slate-900">
            {activeRoute?.label ?? 'TeleBoutik'}
          </span>
        </button>
        <ThemeToggle />
      </header>

      {/* Fond sombre derrière le menu (mobile) */}
      <div
        className={`lg:hidden fixed inset-0 z-40 bg-ink-950/60 backdrop-blur-[2px] transition-opacity duration-200 ${sidebarOpen ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        onClick={closeSidebar}
        aria-hidden="true"
      />

      {/* Menu latéral architectural */}
      <aside
        className={`
          fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-white/[0.06] bg-ink-950 text-slate-200 no-select
          shadow-2xl lg:shadow-none transition-transform duration-300 ease-smooth
          ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}
          lg:translate-x-0
        `}
      >
        <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3.5">
          <button
            type="button"
            onClick={refreshApplication}
            disabled={isRefreshing}
            title={refreshMessage || 'Actualiser les données'}
            aria-label="Actualiser les données TeleBoutik"
            className="flex min-w-0 items-center gap-2.5 rounded-lg text-left hover:opacity-90 disabled:opacity-60"
          >
            {isRefreshing ? (
              <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white/5 border border-white/10">
                <RefreshCw className="h-4 w-4 animate-spin text-primary-300" />
              </div>
            ) : storeLogo ? (
              <img src={storeLogo} alt="Logo de la boutique" className="h-9 w-9 shrink-0 rounded-lg bg-white object-contain p-0.5" />
            ) : (
              <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary-600/20 border border-primary-500/30">
                <Store className="h-4 w-4 text-primary-300" />
              </div>
            )}
            <div className="min-w-0">
              <p className="font-display text-[15px] font-bold leading-tight tracking-tight text-white">TeleBoutik</p>
              <p className="max-w-[9.5rem] truncate text-[11px] font-medium text-slate-400">
                {isRefreshing ? 'Actualisation…' : (store?.name ?? 'Point de vente')}
              </p>
            </div>
          </button>
          <button
            onClick={closeSidebar}
            className="lg:hidden grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
            aria-label="Fermer le menu"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-4 overflow-y-auto px-3 py-3.5" aria-label="Navigation principale">
          {SECTIONS.map((sec) => {
            const items = navItems.filter((item) => item.section === sec.key);
            if (items.length === 0) return null;
            return (
              <div key={sec.key}>
                <p className="mb-1 px-2.5 text-[10px] font-bold uppercase tracking-[0.09em] text-slate-500">
                  {sec.label}
                </p>
                <div className="space-y-0.5">
                  {items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <NavLink key={item.to} to={item.to} onClick={closeSidebar} className="nav-link">
                        <Icon />
                        <span className="truncate">{item.label}</span>
                      </NavLink>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="border-t border-white/[0.06] p-3 space-y-1.5">
          <div className="lg:hidden flex items-center justify-between rounded-lg px-2 py-1 text-slate-300">
            <ThemeToggle showLabel className="w-full justify-between" />
          </div>
          <div className="flex items-center gap-2.5 rounded-lg bg-white/[0.04] px-2.5 py-2 border border-white/[0.05]">
            <div className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-primary-500/20 text-xs font-bold text-primary-200 border border-primary-400/25">
              {user.name.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-semibold text-white leading-tight">{user.name}</p>
              <p className="text-[11px] text-slate-400">{roleLabel(user.role)}</p>
            </div>
            <button
              onClick={logout}
              title="Déconnexion"
              aria-label="Déconnexion"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Contenu principal */}
      <div className={`lg:pl-64 min-h-screen flex flex-col ${syncBarVisible ? 'pt-[84px] lg:pt-7' : 'pt-14 lg:pt-0'}`}>
        {/* Barre d'espace de travail desktop (uniquement sur grand écran) */}
        <header className="hidden lg:flex sticky top-0 z-30 h-14 items-center justify-between border-b border-slate-200 bg-white/85 px-8 backdrop-blur-md no-select dark:border-[var(--line)] dark:bg-[var(--surface)]/90">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-xs font-medium text-slate-400 truncate">{store?.name ?? 'Boutique'}</span>
            <span className="text-slate-300">/</span>
            <span className="font-display text-sm font-bold text-slate-800 truncate">{activeRoute?.label ?? 'Espace de travail'}</span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
              {!isOnline ? (
                <><WifiOff className="h-3.5 w-3.5 text-amber-500" /><span>Hors ligne</span></>
              ) : isSyncing ? (
                <><RefreshCw className="h-3.5 w-3.5 animate-spin text-primary-600" /><span>Sync…</span></>
              ) : pendingCount > 0 ? (
                <><CloudUpload className="h-3.5 w-3.5 text-amber-500" /><span>{pendingCount} en attente</span></>
              ) : (
                <><Cloud className="h-3.5 w-3.5 text-emerald-500" /><span>Synchronisé</span></>
              )}
            </div>
            <button
              type="button"
              onClick={refreshApplication}
              disabled={isRefreshing}
              title="Actualiser les données depuis le cloud"
              className="btn-secondary btn-sm"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>Actualiser</span>
            </button>
            {canOpenPos && (
              <button
                type="button"
                onClick={() => navigate('/pos')}
                className="btn-primary btn-sm"
              >
                <ShoppingCart className="h-3.5 w-3.5" />
                <span>Ouvrir la caisse POS</span>
              </button>
            )}
            <div className="h-5 w-px bg-slate-200" />
            <ThemeToggle />
          </div>
        </header>

        <main className="flex-1">
          <div className="mx-auto max-w-7xl p-4 sm:p-6 lg:px-8 lg:py-6">
            <HelpInfo />
            <BackupReminder role={user.role} />
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
