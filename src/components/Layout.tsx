import { useState, type ReactNode } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CalendarClock,
  Database,
  FileText,
  Gauge,
  LayoutDashboard,
  Menu,
  Settings,
  Wrench,
  X,
} from 'lucide-react';
import type { PageId } from '../../types/index.ts';

interface LayoutProps {
  activePage: PageId;
  onNavigate: (page: PageId) => void;
  datasetName: string | null;
  openAlerts: number;
  headerAction?: ReactNode;
  children: ReactNode;
}

const NAV_ITEMS: Array<{ id: PageId; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'dataset', label: 'Dataset Management', icon: Database },
  { id: 'analytics', label: 'Sensor Analytics', icon: BarChart3 },
  { id: 'ml', label: 'ML Prediction', icon: Activity },
  { id: 'health', label: 'Machine Health', icon: Gauge },
  { id: 'alerts', label: 'Alert Management', icon: AlertTriangle },
  { id: 'maintenance', label: 'Maintenance Management', icon: Wrench },
  { id: 'scheduling', label: 'Inspection Scheduling', icon: CalendarClock },
  { id: 'reports', label: 'Reports & Analytics', icon: FileText },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function Layout({ activePage, onNavigate, datasetName, openAlerts, headerAction, children }: LayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const currentTitle = NAV_ITEMS.find((n) => n.id === activePage)?.label ?? 'Dashboard';

  const handleSelect = (id: PageId) => {
    onNavigate(id);
    setMobileOpen(false);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0B192C] text-slate-200 select-none">
      <div className="px-5 py-5 border-b border-white/10">
        <div className="flex items-start gap-3">
          <img
            src="/favicon.svg"
            alt="FaultVision logo"
            className="h-9 w-9 shrink-0 rounded-lg border border-white/10"
          />
          <div className="min-w-0">
            <div className="text-[17px] font-bold text-white leading-tight tracking-tight">
              FaultVision
            </div>
            <div className="mt-1 text-[11px] text-slate-400 leading-snug">
              Industrial Machine Health &amp; Predictive Maintenance
            </div>
          </div>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-0.5" aria-label="Sidebar navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activePage === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-md text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                isActive
                  ? 'bg-teal-600/20 text-white border border-teal-500/30'
                  : 'text-slate-300 hover:bg-white/5 hover:text-white border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-teal-400' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
              </span>
              {item.id === 'alerts' && openAlerts > 0 && (
                <span className="font-mono text-[11px] tabular-nums text-amber-300 shrink-0">{openAlerts}</span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="px-5 py-4 border-t border-white/10 text-[11px] text-slate-400 space-y-1">
        <div className="text-slate-300 font-medium truncate">
          {datasetName ?? 'No CSV uploaded'}
        </div>
        <div>Historical replay · Single compressor</div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F4F6F9]">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 fixed inset-y-0 left-0 z-30">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div className="fixed inset-0 bg-slate-900/50" onClick={() => setMobileOpen(false)} />
          <div className="relative w-64 max-w-[85vw] h-full z-10">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation menu"
              className="absolute top-3 right-3 p-1.5 text-slate-300 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main content */}
      <div className="flex-1 lg:ml-64 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-4 md:px-7 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 min-w-0">
              <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[#0B192C] tracking-tight whitespace-nowrap lg:hidden">
                <img src="/favicon.svg" alt="FaultVision" className="h-5 w-5 rounded" />
                FaultVision
              </span>
              <span className="lg:hidden text-slate-300" aria-hidden="true">/</span>
              <span className="hidden lg:inline text-sm font-bold text-[#0B192C] tracking-tight whitespace-nowrap">
                FaultVision
              </span>
              <span className="hidden lg:inline text-slate-300" aria-hidden="true">·</span>
              <h1 className="text-base sm:text-lg font-semibold text-slate-900 tracking-tight whitespace-nowrap truncate">
                {currentTitle}
              </h1>
              <span className="hidden md:inline text-slate-300" aria-hidden="true">/</span>
              <span className="hidden md:inline text-xs font-medium text-slate-500 whitespace-nowrap">
                Historical operational dataset – MetroPT-3
              </span>
            </div>
          </div>
          {headerAction && <div className="flex items-center gap-2 shrink-0">{headerAction}</div>}
        </header>

        <main className="flex-1 px-4 md:px-7 py-6 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
