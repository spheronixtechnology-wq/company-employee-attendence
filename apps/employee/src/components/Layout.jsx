import { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useSocket } from '../contexts/SocketContext';
import { Home, Megaphone, LayoutDashboard, FileText, Calendar, Smartphone, ClipboardList, User, LogOut, Loader2, ShieldAlert, Clock, ClipboardCheck, FlaskConical, ShieldCheck } from 'lucide-react';
import api from '../lib/api';
import PortalHeader from '../shared/PortalHeader';
import { AnnouncementBar } from '../shared/AnnouncementsPage';
import companyLogo from '../images/company logo.png';

const isMobileDevice = () => {
  if (typeof window === 'undefined') return false;
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
};

const MENU = [
  { path: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, id: 'nav-dashboard' },
  { path: '/leave', label: 'Leave', icon: Calendar, id: 'nav-leave' },
  { path: '/daily-log', label: 'Daily Log', icon: FileText, id: 'nav-daily-log' },
  {
    label: 'Attendance',
    items: [
      { path: '/attendance', label: 'My Attendance', icon: ClipboardList, id: 'nav-attendance' },
      { path: '/overtime', label: 'Overtime', icon: Clock, id: 'nav-overtime' },
      { path: '/remote-work', label: 'Work from Home', icon: Home, id: 'nav-remote' },
      { path: '/manual-attendance', label: 'Manual Request', icon: ClipboardList, id: 'nav-manual' },
      { path: '/devices', label: 'My Devices', icon: Smartphone, id: 'nav-devices' },
    ],
  },
  { path: '/my-day', label: 'My Day', icon: ClipboardCheck, id: 'nav-my-day' },
  { path: '/testing', label: 'Testing', icon: FlaskConical, id: 'nav-testing' },
];
const YOU = [
  { path: '/announcements', label: 'Announcements', icon: Megaphone, id: 'nav-announcements' },
  { path: '/profile', label: 'Profile', icon: User, id: 'nav-profile' },
  { path: '/privacy', label: 'Privacy', icon: ShieldCheck, id: 'nav-privacy' },
];

export default function Layout({ children }) {
  const { user, logout, setUser } = useAuth();
  const { socket } = useSocket();
  const location = useLocation();
  const navigate = useNavigate();
  const [deviceStatus, setDeviceStatus] = useState(null);
  const [checkingDevice, setCheckingDevice] = useState(true);

  // Real-time synchronization of profile photo & employee info across devices
  useEffect(() => {
    if (!socket) return;
    const onProfileUpdated = (data) => {
      if (data?.user && setUser) {
        setUser(data.user);
      }
    };
    socket.on('user:profile_updated', onProfileUpdated);
    return () => {
      socket.off('user:profile_updated', onProfileUpdated);
    };
  }, [socket, setUser]);

  useEffect(() => {
    const checkDevice = async () => {
      try {
        const res = await api.get('/employee/dashboard');
        setDeviceStatus(res.data?.data?.deviceStatus);
      } catch (error) {
        console.error(error);
      } finally {
        setCheckingDevice(false);
      }
    };
    checkDevice();
  }, [location.pathname]);

  if (checkingDevice) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-slate-50">
        <Loader2 className="animate-spin text-sky-600" size={40} />
      </div>
    );
  }

  const isMobile = isMobileDevice();
  if (isMobile && deviceStatus?.statusType === 'registered_other_device') {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-slate-50 p-6 text-center">
        <ShieldAlert size={64} className="text-rose-500 mb-6" />
        <h1 className="text-2xl font-bold text-slate-900 mb-2">Access Denied</h1>
        <p className="text-slate-600 mb-8 max-w-sm">
          This mobile is not registered for this account please login with your registered device.
        </p>
        <button
          onClick={() => navigate('/device-onboarding?type=replacement')}
          className="btn-primary w-full max-w-xs mb-4"
        >
          Request Device Replacement
        </button>
        <button
          onClick={async () => { await logout(); navigate('/login'); }}
          className="btn-ghost w-full max-w-xs"
        >
          <LogOut size={18} className="inline mr-2" /> Logout
        </button>
      </div>
    );
  }

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      <PortalHeader logo={companyLogo} portal="Employee" tone="sky" menu={MENU} under={YOU} user={user} onLogout={handleLogout} />
      <AnnouncementBar />
      <main className="w-full flex-1 pb-16">{children}</main>
    </div>
  );
}
