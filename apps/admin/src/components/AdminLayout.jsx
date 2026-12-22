import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useSocket } from '../contexts/SocketContext';
import api from '../lib/api';
import PortalHeader from '../shared/PortalHeader';
import useApprovalCount from '../shared/useApprovalCount';
import companyLogo from '../images/company logo.png';
import {
  ChartColumn, Megaphone, LayoutDashboard, Users, Calendar, ClipboardList, Shield, Wifi, Settings, GitBranch, Building2, Smartphone, Clock, UserCircle2,
  ShieldAlert, KeyRound, ListChecks, Inbox, Trophy, SlidersHorizontal, PlugZap, Rocket, FlaskConical, PackageCheck,
  CalendarDays, FileSpreadsheet, History, CheckCheck, ShieldCheck, UserPlus, CalendarRange, Timer,
} from 'lucide-react';

const MENU = [
  { path: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, id: 'nav-dashboard' },
  { path: '/approvals', label: 'Approvals', icon: CheckCheck, id: 'nav-approvals' },
  {
    label: 'People',
    items: [
      { path: '/employees', label: 'Employees', icon: Users, id: 'nav-employees' },
      { path: '/onboarding', label: 'New People', icon: UserPlus, id: 'nav-onboarding' },
      { path: '/teams', label: 'Teams', icon: GitBranch, id: 'nav-teams' },
      { path: '/announcements', label: 'Announcements', icon: Megaphone, id: 'nav-announcements' },
      { path: '/manager-permissions', label: 'Manager Permissions', icon: Shield, id: 'nav-permissions' },
    ],
  },
  {
    label: 'Attendance',
    items: [
      { path: '/attendance', label: 'Attendance Records', icon: ClipboardList, id: 'nav-attendance' },
      { path: '/analytics', label: 'HR Analytics', icon: ChartColumn, id: 'nav-analytics' },
      { path: '/late-arrivals', label: 'Late Arrivals', icon: Timer, id: 'nav-late' },
      { path: '/overtime', label: 'Overtime Oversight', icon: Clock, id: 'nav-overtime' },
      { path: '/session-reactivations', label: 'Session Reactivations', icon: ShieldAlert, id: 'nav-session-reactivations' },
      { path: '/device-requests', label: 'Device Requests', icon: Smartphone, id: 'nav-device-requests' },
      { path: '/payroll-export', label: 'Payroll Export', icon: FileSpreadsheet, id: 'nav-payroll' },
    ],
  },
  {
    label: 'Leave',
    items: [
      { path: '/leave-requests', label: 'Leave Requests', icon: Calendar, id: 'nav-leaves' },
      { path: '/team-calendar', label: 'Team Calendar', icon: CalendarRange, id: 'nav-team-calendar' },
      { path: '/holidays', label: 'Holidays & Hours', icon: CalendarDays, id: 'nav-holidays' },
    ],
  },
  {
    label: 'Daily work',
    items: [
      { path: '/ops/today', label: 'Ops Today', icon: ListChecks, id: 'nav-ops-today' },
      { path: '/ops/inbox', label: 'Exceptions Inbox', icon: Inbox, id: 'nav-ops-inbox' },
      { path: '/ops/scorecard', label: 'Scorecard', icon: Trophy, id: 'nav-ops-scorecard' },
      { path: '/ops/testing', label: 'Testing', icon: FlaskConical, id: 'nav-ops-testing' },
      { path: '/ops/releases', label: 'Releases', icon: PackageCheck, id: 'nav-ops-releases' },
      { path: '/ops/delivery', label: 'Delivery', icon: Rocket, id: 'nav-ops-delivery' },
    ],
  },
  {
    label: 'Settings',
    items: [
      { path: '/attendance-method', label: 'Attendance Method', icon: Settings, id: 'nav-method' },
      { path: '/wifi-settings', label: 'WiFi / IP Settings', icon: Wifi, id: 'nav-wifi' },
      { path: '/office-locations', label: 'Office Locations', icon: Building2, id: 'nav-locations' },
      { path: '/ops/settings', label: 'Ops Settings', icon: SlidersHorizontal, id: 'nav-ops-settings' },
      { path: '/ops/connections', label: 'Ops Connections', icon: PlugZap, id: 'nav-ops-connections' },
      { path: '/integrations', label: 'Integrations', icon: KeyRound, id: 'nav-integrations' },
      { path: '/privacy', label: 'Privacy', icon: ShieldCheck, id: 'nav-privacy' },
      { path: '/audit-log', label: 'Audit History', icon: History, id: 'nav-audit' },
    ],
  },
];
const YOU = [{ path: '/profile', label: 'My Profile', icon: UserCircle2, id: 'nav-profile' }];

export default function AdminLayout({ children }) {
  const { user, logout } = useAuth();
  const { socket } = useSocket();
  const navigate = useNavigate();
  const [pendingDevicesCount, setPendingDevicesCount] = useState(0);
  const approvalCount = useApprovalCount();
  const [pendingReactivationsCount, setPendingReactivationsCount] = useState(0);

  const fetchPendingCounts = useCallback(async () => {
    try {
      const res = await api.get('/admin/device-requests?status=pending');
      const count = res.data?.data?.counts?.pending ?? (res.data?.data?.requests?.length || 0);
      setPendingDevicesCount(count);
    } catch {}
    try {
      const reactRes = await api.get('/admin/session-reactivations');
      setPendingReactivationsCount(reactRes.data?.data?.kpis?.pendingCount || 0);
    } catch {}
  }, []);

  useEffect(() => {
    fetchPendingCounts();
  }, [fetchPendingCounts]);

  // Real-time socket updates for badge
  useEffect(() => {
    if (!socket) return;
    const handleUpdate = () => fetchPendingCounts();
    socket.on('device:request_created', handleUpdate);
    socket.on('device:request_resolved', handleUpdate);
    socket.on('reactivation:requested', handleUpdate);
    socket.on('attendance:update', handleUpdate);
    return () => {
      socket.off('device:request_created', handleUpdate);
      socket.off('device:request_resolved', handleUpdate);
      socket.off('reactivation:requested', handleUpdate);
      socket.off('attendance:update', handleUpdate);
    };
  }, [socket, fetchPendingCounts]);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const counts = { 'nav-approvals': approvalCount, 'nav-device-requests': pendingDevicesCount, 'nav-session-reactivations': pendingReactivationsCount };
  const withCount = (item) => ({ ...item, count: counts[item.id] || 0 });
  const menu = MENU.map((entry) => (entry.items ? { ...entry, items: entry.items.map(withCount) } : withCount(entry)));

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      <PortalHeader logo={companyLogo} portal="Admin" tone="violet" menu={menu} under={YOU} user={user} onLogout={handleLogout} />
      <main className="w-full flex-1 pb-16">{children}</main>
    </div>
  );
}
