import { useState, useEffect, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useSocket } from '../contexts/SocketContext';
import api from '../lib/api';
import PortalHeader from '../shared/PortalHeader';
import { AnnouncementBar } from '../shared/AnnouncementsPage';
import useApprovalCount from '../shared/useApprovalCount';
import companyLogo from '../images/company logo.png';
import {
  ChartColumn, Home, Megaphone, LayoutDashboard, ClipboardList, Calendar, FileText, Smartphone, Users, Settings, Wifi, Building2, Clock, UserCircle2, ShieldAlert,
  ClipboardCheck, ListChecks, Inbox, Trophy, FlaskConical, CalendarDays, FileSpreadsheet, CheckCheck, ShieldCheck, CalendarRange, Timer,
} from 'lucide-react';

const MENU = [
  { path: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, id: 'nav-dashboard' },
  { path: '/approvals', label: 'Approvals', icon: CheckCheck, id: 'nav-approvals' },
  { path: '/team/members', label: 'My Team', icon: Users, id: 'nav-members' },
  {
    label: 'Attendance',
    items: [
      { path: '/team/attendance', label: 'Team Attendance', icon: ClipboardList, id: 'nav-attendance' },
      { path: '/analytics', label: 'HR Analytics', icon: ChartColumn, id: 'nav-analytics' },
      { path: '/late-arrivals', label: 'Late Arrivals', icon: Timer, id: 'nav-late' },
      { path: '/team/overtime', label: 'Overtime', icon: Clock, id: 'nav-overtime' },
      { path: '/session-reactivations', label: 'Session Reactivations', icon: ShieldAlert, id: 'nav-session-reactivations' },
      { path: '/device-requests', label: 'Device Requests', icon: Smartphone, id: 'nav-device-requests' },
      { path: '/team/payroll-export', label: 'Monthly Export', icon: FileSpreadsheet, id: 'nav-payroll' },
    ],
  },
  {
    label: 'Leave',
    items: [
      { path: '/team/leave-requests', label: 'Leave Requests', icon: Calendar, id: 'nav-leaves' },
      { path: '/team-calendar', label: 'Team Calendar', icon: CalendarRange, id: 'nav-team-calendar' },
      { path: '/holidays', label: 'Holidays & Hours', icon: CalendarDays, id: 'nav-holidays' },
    ],
  },
  {
    label: 'Daily work',
    items: [
      { path: '/my-day', label: 'My Day', icon: ClipboardCheck, id: 'nav-my-day' },
      { path: '/team/daily-logs', label: 'Daily Logs', icon: FileText, id: 'nav-logs' },
      { path: '/ops/today', label: 'Ops Today', icon: ListChecks, id: 'nav-ops-today' },
      { path: '/ops/inbox', label: 'Ops Inbox', icon: Inbox, id: 'nav-ops-inbox' },
      { path: '/ops/scorecard', label: 'Scorecard', icon: Trophy, id: 'nav-ops-scorecard' },
      { path: '/ops/testing', label: 'Testing', icon: FlaskConical, id: 'nav-ops-testing' },
    ],
  },
  {
    label: 'Settings',
    items: [
      { path: '/attendance-method', label: 'Attendance Method', icon: Settings, id: 'nav-method' },
      { path: '/wifi-settings', label: 'WiFi / IP Settings', icon: Wifi, id: 'nav-wifi' },
      { path: '/office-locations', label: 'Office Locations', icon: Building2, id: 'nav-locations' },
    ],
  },
];
const YOU = [
  { path: '/announcements', label: 'Announcements', icon: Megaphone, id: 'nav-announcements' },
  { path: '/remote-work', label: 'Work from Home', icon: Home, id: 'nav-remote' },
  { path: '/profile', label: 'My Profile', icon: UserCircle2, id: 'nav-profile' },
  { path: '/privacy', label: 'Privacy', icon: ShieldCheck, id: 'nav-privacy' },
];

export default function ManagerLayout({ children }) {
  const { user, logout } = useAuth();
  const { socket } = useSocket();
  const location = useLocation();
  const navigate = useNavigate();
  const approvalCount = useApprovalCount();
  const [unreadCount, setUnreadCount] = useState(0);
  const [manualPendingCount, setManualPendingCount] = useState(0);
  const [pendingReactivationsCount, setPendingReactivationsCount] = useState(0);

  // Fetch pending manual attendance request count
  const fetchManualPending = useCallback(() => {
    api.get('/manager/team/attendance?date=' + new Date().toISOString().split('T')[0])
      .then(res => {
        const records = res.data?.data?.attendance || [];
        const count = records.filter(r =>
          r.status === 'manual_pending' || (r.manualRequest && r.manualRequest.status === 'pending')
        ).length;
        setManualPendingCount(count);
      })
      .catch(() => {});
  }, []);

  // Fetch pending session reactivation request count
  const fetchPendingReactivations = useCallback(() => {
    api.get('/manager/session-reactivations')
      .then(res => {
        setPendingReactivationsCount(res.data?.data?.kpis?.pendingCount || 0);
      })
      .catch(() => {});
  }, []);

  // Poll unread notification count (new team requests etc.) every 30s + on tab focus
  const fetchUnread = useCallback(() => {
    api.get('/manager/notifications/unread-count')
      .then(res => setUnreadCount(res.data.data.count || 0))
      .catch(() => {});
  }, []);

  useEffect(() => {
    fetchUnread();
    fetchManualPending();
    fetchPendingReactivations();
    const intervalId = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchUnread();
        fetchManualPending();
        fetchPendingReactivations();
      }
    }, 30000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        fetchUnread();
        fetchManualPending();
        fetchPendingReactivations();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [fetchUnread, fetchManualPending, fetchPendingReactivations, location.pathname]);

  // Real-time WebSocket listener for instant badge counter bumps and clears
  useEffect(() => {
    if (!socket) return;
    const onNewEvent = () => fetchUnread();
    const onManualRequest = () => fetchManualPending();
    socket.on('notification:new', onNewEvent);
    socket.on('device:request_created', onNewEvent);
    socket.on('device:request_resolved', onNewEvent);
    socket.on('leave:request_created', onNewEvent);
    socket.on('leave:request_resolved', onNewEvent);
    // Instantly bump the Team Attendance badge when a manual request comes in
    socket.on('attendance:manual_request_created', onManualRequest);
    socket.on('reactivation:requested', fetchPendingReactivations);
    socket.on('attendance:update', fetchPendingReactivations);
    return () => {
      socket.off('notification:new', onNewEvent);
      socket.off('device:request_created', onNewEvent);
      socket.off('device:request_resolved', onNewEvent);
      socket.off('leave:request_created', onNewEvent);
      socket.off('leave:request_resolved', onNewEvent);
      socket.off('attendance:manual_request_created', onManualRequest);
      socket.off('reactivation:requested', fetchPendingReactivations);
      socket.off('attendance:update', fetchPendingReactivations);
    };
  }, [socket, fetchUnread, fetchManualPending, fetchPendingReactivations]);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const counts = { 'nav-approvals': approvalCount, 'nav-device-requests': unreadCount, 'nav-attendance': manualPendingCount, 'nav-session-reactivations': pendingReactivationsCount };
  const withCount = (item) => ({ ...item, count: counts[item.id] || 0 });
  const menu = MENU.map((entry) => (entry.items ? { ...entry, items: entry.items.map(withCount) } : withCount(entry)));

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      <PortalHeader logo={companyLogo} portal="Manager" tone="emerald" menu={menu} under={YOU} user={user} onLogout={handleLogout} />
      <AnnouncementBar />
      <main className="w-full flex-1 pb-16">{children}</main>
    </div>
  );
}
