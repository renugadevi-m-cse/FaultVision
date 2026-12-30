import { useEffect, useState } from 'react';
import { Layout } from './components/Layout.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { DatasetPage } from './pages/DatasetPage.tsx';
import { AnalyticsPage } from './pages/AnalyticsPage.tsx';
import { MlPredictionPage } from './pages/MlPredictionPage.tsx';
import { MachineHealthPage } from './pages/MachineHealthPage.tsx';
import { AlertsPage } from './pages/AlertsPage.tsx';
import { MaintenancePage } from './pages/MaintenancePage.tsx';
import { SchedulingPage } from './pages/SchedulingPage.tsx';
import { ReportsPage } from './pages/ReportsPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { api } from './services/api.ts';
import type { PageId } from '../types/index.ts';

export default function App() {
  const [activePage, setActivePage] = useState<PageId>('dashboard');
  const [datasetName, setDatasetName] = useState<string | null>(null);
  const [openAlerts, setOpenAlerts] = useState(0);

  async function refreshShell() {
    try {
      const [dsRes, alertRes] = await Promise.all([api.getActiveDataset(), api.getAlerts()]);
      setDatasetName(dsRes.dataset?.fileName ?? null);
      setOpenAlerts(alertRes.counts.open + alertRes.counts.acknowledged);
    } catch {
      // Keep shell rendered cleanly on initial transient load errors
    }
  }

  useEffect(() => {
    refreshShell();
  }, []);

  const headerAction =
    activePage !== 'dataset' ? (
      <button
        type="button"
        onClick={() => setActivePage('dataset')}
        className="px-3.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap shrink-0"
      >
        {datasetName ? 'Manage Dataset' : 'Upload CSV'}
      </button>
    ) : undefined;

  return (
    <Layout
      activePage={activePage}
      onNavigate={setActivePage}
      datasetName={datasetName}
      openAlerts={openAlerts}
      headerAction={headerAction}
    >
      {activePage === 'dashboard' && (
        <DashboardPage onNavigate={setActivePage} onDatasetChanged={refreshShell} />
      )}
      {activePage === 'dataset' && <DatasetPage onDatasetChanged={refreshShell} />}
      {activePage === 'analytics' && <AnalyticsPage onDatasetChanged={refreshShell} />}
      {activePage === 'ml' && <MlPredictionPage onDatasetChanged={refreshShell} />}
      {activePage === 'health' && <MachineHealthPage onDatasetChanged={refreshShell} />}
      {activePage === 'alerts' && <AlertsPage onAlertsChanged={refreshShell} />}
      {activePage === 'maintenance' && <MaintenancePage />}
      {activePage === 'scheduling' && <SchedulingPage />}
      {activePage === 'reports' && <ReportsPage />}
      {activePage === 'settings' && <SettingsPage />}
    </Layout>
  );
}
