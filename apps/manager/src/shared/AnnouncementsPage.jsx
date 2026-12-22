// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, Megaphone } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import api from '../lib/api';
import { Notice, Spinner, errText, fmtDay, useLoad } from '../ops/opsUi';
import { notify } from './notify';

const CHANGED = 'announcements:changed';

/** A line under the menu while something is unread or waits for a confirmation. */
export function AnnouncementBar() {
  const { pathname } = useLocation();
  const [data, setData] = useState(null);
  const load = useCallback(() => {
    api.get('/announcements').then((res) => setData(res.data.data)).catch(() => {});
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(() => document.visibilityState === 'visible' && load(), 5 * 60000);
    window.addEventListener(CHANGED, load);
    return () => {
      clearInterval(timer);
      window.removeEventListener(CHANGED, load);
    };
  }, [load]);
  if (!data?.open || pathname === '/announcements') return null;
  const first = data.items[0];
  return (
    <Link to="/announcements" className="flex min-h-[44px] items-center justify-center gap-2 bg-amber-100 px-4 py-2 text-center text-sm text-amber-950 hover:bg-amber-200">
      <Megaphone size={16} className="shrink-0" aria-hidden="true" />
      <span>{first.mustConfirm ? 'Please read and confirm: ' : 'New: '}<strong>{first.title}</strong>{data.open > 1 && ` and ${data.open - 1} more`}</span>
    </Link>
  );
}

/** Messages from the company. Opening one marks it as read; some also ask for a confirmation. */
export default function AnnouncementsPage() {
  const { data, error, loading, reload } = useLoad('/announcements');
  const [open, setOpen] = useState(null);

  const send = async (path) => {
    try {
      const res = await api.post(path);
      await reload();
      window.dispatchEvent(new Event(CHANGED));
      return res.data.message;
    } catch (err) {
      notify.error(errText(err));
      return null;
    }
  };
  const show = (a) => {
    setOpen(open === a._id ? null : a._id);
    if (!a.readAt) send(`/announcements/${a._id}/read`);
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5 px-4 py-6">
      <h1 className="text-2xl font-bold text-slate-900">Announcements</h1>
      {error && <Notice kind="error">{error}</Notice>}
      {loading && !data && <Spinner />}
      {data && data.items.length === 0 && <Notice>There are no announcements now.</Notice>}
      <ul className="space-y-3">
        {(data?.items || []).map((a) => {
          const isOpen = open === a._id;
          return (
            <li key={a._id} className={`rounded-2xl border bg-white ${a.open ? 'border-amber-300' : 'border-slate-200'}`}>
              <button type="button" aria-expanded={isOpen} onClick={() => show(a)} className="flex min-h-[56px] w-full items-center gap-3 px-5 py-3 text-left">
                <span className="flex-1">
                  <span className={`block text-slate-900 ${a.open ? 'font-bold' : 'font-medium'}`}>{a.title}</span>
                  <span className="text-sm text-slate-600">{fmtDay(a.from)}{a.mustConfirm && (a.confirmedAt ? ` · You confirmed it on ${fmtDay(a.confirmedAt)}` : ' · Needs your confirmation')}{!a.readAt && !a.mustConfirm && ' · New'}</span>
                </span>
                <ChevronDown size={18} aria-hidden="true" className={`shrink-0 text-slate-600 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
              </button>
              {isOpen && (
                <div className="space-y-4 border-t border-slate-200 px-5 py-4">
                  <p className="whitespace-pre-line break-words text-slate-800">{a.body}</p>
                  {a.mustConfirm && !a.confirmedAt && <button type="button" className="btn-primary" onClick={async () => { const m = await send(`/announcements/${a._id}/confirm`); if (m) notify.success(m); }}>I have read this and agree</button>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
