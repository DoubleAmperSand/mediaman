import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import Sidebar from './components/Sidebar.jsx';
import ScanProgress from './components/ScanProgress.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Library from './pages/Library.jsx';
import Analyze from './pages/Analyze.jsx';
import AudioSubs from './pages/AudioSubs.jsx';
import Jobs from './pages/Jobs.jsx';
import Workers from './pages/Workers.jsx';
import Settings from './pages/Settings.jsx';
import Verify from './pages/Verify.jsx';
import Naming from './pages/Naming.jsx';
import Foreign from './pages/Foreign.jsx';
import Notifications from './pages/Notifications.jsx';
import Libraries from './pages/settings/Libraries.jsx';
import Encoding from './pages/settings/Encoding.jsx';
import Performance from './pages/settings/Performance.jsx';
import Schedule from './pages/settings/Schedule.jsx';
import AutomationPage from './pages/Automation.jsx';
import Services from './pages/settings/Services.jsx';

export default function App() {
  return (
    <BrowserRouter>
      <div className="flex h-screen bg-surface-900 overflow-hidden">
        <Sidebar />
        <main className="flex-1 ml-56 overflow-y-auto flex flex-col">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/library" element={<Library />} />
            <Route path="/analyze" element={<Analyze />} />
            <Route path="/audio" element={<AudioSubs />} />
            <Route path="/jobs" element={<Jobs />} />
            <Route path="/workers" element={<Workers />} />
            <Route path="/automation" element={<AutomationPage />} />
            <Route path="/verify" element={<Verify />} />
            <Route path="/naming" element={<Naming />} />
            <Route path="/foreign" element={<Foreign />} />
            <Route path="/settings" element={<Settings />}>
              <Route index element={<Navigate to="/settings/libraries" replace />} />
              <Route path="libraries"   element={<Libraries />} />
              <Route path="encoding"    element={<Encoding />} />
              <Route path="performance" element={<Performance />} />
              <Route path="schedule"    element={<Schedule />} />
              <Route path="automation"  element={<Navigate to="/settings/schedule" replace />} />
              <Route path="services"    element={<Services />} />
              <Route path="alerts"      element={<Notifications />} />
              <Route path="notifications" element={<Navigate to="/settings/alerts" replace />} />
            </Route>
          </Routes>
        </main>
        <ScanProgress />
      </div>
    </BrowserRouter>
  );
}
