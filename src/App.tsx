import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { CdcProvider } from './context/CdcContext';
import { DashboardLayout } from './layouts/DashboardLayout';
import { OverviewPage } from './pages/OverviewPage';
import { ReplicationPage } from './pages/ReplicationPage';
import { ChangeEventsPage } from './pages/ChangeEventsPage';
import { CheckpointsPage } from './pages/CheckpointsPage';
import { ReconciliationPage } from './pages/ReconciliationPage';
import { RecoveryPage } from './pages/RecoveryPage';
import { SchemaRegistryPage } from './pages/SchemaRegistryPage';
import { PerformancePage } from './pages/PerformancePage';
import { SettingsPage } from './pages/SettingsPage';

export default function App() {
  return (
    <CdcProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<DashboardLayout />}>
            <Route path="/" element={<OverviewPage />} />
            <Route path="/replication" element={<ReplicationPage />} />
            <Route path="/events" element={<ChangeEventsPage />} />
            <Route path="/checkpoints" element={<CheckpointsPage />} />
            <Route path="/reconciliation" element={<ReconciliationPage />} />
            <Route path="/recovery" element={<RecoveryPage />} />
            <Route path="/schema" element={<SchemaRegistryPage />} />
            <Route path="/performance" element={<PerformancePage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </CdcProvider>
  );
}
