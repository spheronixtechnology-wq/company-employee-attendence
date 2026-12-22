// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { useCallback, useEffect, useState } from 'react';
import api from '../lib/api';
import { useSocket } from '../contexts/SocketContext';

/** Live notices after which the list of waiting requests may have changed. */
export const APPROVAL_EVENTS = [
  'leave:request_created', 'leave:request_resolved', 'leave:request_cancelled', 'remote:request_created', 'remote:resolved', 'overtime:resolved', 'overtime:request_created', 'overtime:work_submitted', 'reactivation:requested',
  'device:request_created', 'device:request_resolved', 'attendance:manual_request_created', 'attendance:update',
];

/** Calls `fn` shortly after such a notice; several in a row are one call. */
export const useApprovalNotices = (fn) => {
  const { socket } = useSocket();
  useEffect(() => {
    if (!socket) return undefined;
    let timer;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(fn, 500);
    };
    APPROVAL_EVENTS.forEach((e) => socket.on(e, soon));
    return () => {
      clearTimeout(timer);
      APPROVAL_EVENTS.forEach((e) => socket.off(e, soon));
    };
  }, [socket, fn]);
};

/** How many requests wait for this person, for the number in the menu. */
export default function useApprovalCount() {
  const [count, setCount] = useState(0);
  const load = useCallback(() => {
    api.get('/approvals').then((res) => setCount(res.data.data.items.filter((i) => i.canDecide).length)).catch(() => {});
  }, []);
  useApprovalNotices(load);
  useEffect(() => {
    load();
    const timer = setInterval(() => document.visibilityState === 'visible' && load(), 60000);
    window.addEventListener('approvals:changed', load);
    return () => {
      clearInterval(timer);
      window.removeEventListener('approvals:changed', load);
    };
  }, [load]);
  return count;
}
