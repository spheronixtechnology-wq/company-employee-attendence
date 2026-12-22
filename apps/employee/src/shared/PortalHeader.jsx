// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ChevronDown, LogOut, Menu, X } from 'lucide-react';

/** Colours of each website. */
const TONES = {
  violet: { tag: 'bg-violet-100 text-violet-800', on: 'bg-violet-100 text-violet-800', hover: 'hover:bg-violet-50 hover:text-violet-800', photo: 'bg-violet-700' },
  emerald: { tag: 'bg-emerald-100 text-emerald-900', on: 'bg-emerald-100 text-emerald-900', hover: 'hover:bg-emerald-50 hover:text-emerald-900', photo: 'bg-emerald-700' },
  sky: { tag: 'bg-sky-100 text-sky-900', on: 'bg-sky-100 text-sky-900', hover: 'hover:bg-sky-50 hover:text-sky-900', photo: 'bg-sky-700' },
};

const Count = ({ n, id }) => (n > 0 ? <span id={id} className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-rose-700 px-1.5 text-[11px] font-bold text-white">{n > 99 ? '99+' : n}</span> : null);

const Photo = ({ user, tone }) => {
  const [broken, setBroken] = useState(false);
  return user?.avatarUrl && !broken ? (
    <img src={user.avatarUrl} alt="" className="h-9 w-9 rounded-full object-cover" onError={() => setBroken(true)} />
  ) : (
    <span aria-hidden="true" className={`flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold text-white ${TONES[tone].photo}`}>{user?.name?.[0]?.toUpperCase() || '?'}</span>
  );
};

/** A button that opens a small list below it. Escape, a click elsewhere and opening a page close it. */
const DropDown = ({ id, open, setOpen, button, buttonClass, label, align = 'left', children }) => {
  const box = useRef(null);
  const toggle = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => !box.current?.contains(e.target) && setOpen(null);
    const key = (e) => {
      if (e.key !== 'Escape') return;
      setOpen(null);
      toggle.current?.focus();
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('focusin', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('focusin', away);
      document.removeEventListener('keydown', key);
    };
  }, [open, setOpen]);
  return (
    <div className="relative" ref={box}>
      <button ref={toggle} type="button" id={id} aria-expanded={open} aria-controls={`${id}-list`} aria-label={label} onClick={() => setOpen(open ? null : id)} className={buttonClass}>
        {button}
        <ChevronDown size={14} aria-hidden="true" className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      <div id={`${id}-list`} hidden={!open} className={`absolute top-full z-50 mt-2 max-h-[75vh] w-60 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-2 shadow-xl ${align === 'right' ? 'right-0' : 'left-0'}`}>
        {children}
      </div>
    </div>
  );
};

/**
 * The bar at the top of every website and the menu on phones.
 * `menu` holds pages ({ path, label, icon, id, count }) and groups of pages ({ label, items }), so
 * all of them fit on a laptop without scrolling sideways. Logout is in the menu under the person's
 * name: it no longer floats over the buttons of a page.
 */
export default function PortalHeader({ logo, portal, tone, menu, user, under, onLogout }) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(null);
  const [drawer, setDrawer] = useState(false);
  const look = TONES[tone];
  const isOn = (item) => pathname === item.path || pathname.startsWith(`${item.path}/`);

  useEffect(() => {
    setOpen(null);
    setDrawer(false);
  }, [pathname]);
  useEffect(() => {
    if (!drawer) return undefined;
    const key = (e) => e.key === 'Escape' && setDrawer(false);
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [drawer]);

  const top = 'flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[13px] font-medium transition-colors';
  const row = (item, prefix = '') => (
    <Link
      key={item.path}
      to={item.path}
      id={`${prefix}${item.id}`}
      aria-current={isOn(item) ? 'page' : undefined}
      onClick={() => { setOpen(null); setDrawer(false); }}
      className={`flex min-h-[44px] items-center gap-3 rounded-xl px-3 text-sm ${isOn(item) ? `${look.on} font-semibold` : `text-slate-700 ${look.hover}`}`}
    >
      <item.icon size={17} aria-hidden="true" className="shrink-0" />
      <span className="flex-1">{item.label}</span>
      <Count n={item.count} />
    </Link>
  );
  const logout = (id) => (
    <button type="button" id={id} onClick={onLogout} className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium text-rose-700 hover:bg-rose-50">
      <LogOut size={17} aria-hidden="true" /> Log out
    </button>
  );

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-[84px] max-w-[1600px] items-center gap-3 px-4 sm:px-6">
          <Link to="/dashboard" className="flex shrink-0 items-center gap-2.5" aria-label={`Spheronix ${portal}, dashboard`}>
            <img src={logo} alt="" className="h-12 w-auto object-contain" />
            <span className={`hidden rounded-full px-2.5 py-1 text-[11px] font-bold sm:inline-flex lg:hidden xl:inline-flex ${look.tag}`}>{portal}</span>
          </Link>

          <nav aria-label="Main" className="hidden min-w-0 flex-1 items-center gap-0.5 lg:flex">
            {menu.map((entry) => entry.items ? (
              <DropDown
                key={entry.label}
                id={`menu-${entry.label.toLowerCase().replace(/\W+/g, '-')}`}
                open={open === `menu-${entry.label.toLowerCase().replace(/\W+/g, '-')}`}
                setOpen={setOpen}
                button={<>{entry.label}<Count n={entry.items.reduce((sum, i) => sum + (i.count || 0), 0)} /></>}
                buttonClass={`${top} ${entry.items.some(isOn) ? `${look.on} font-semibold` : `text-slate-700 ${look.hover}`}`}
              >
                {entry.items.map((item) => row(item))}
              </DropDown>
            ) : (
              <Link key={entry.path} to={entry.path} id={entry.id} aria-current={isOn(entry) ? 'page' : undefined} className={`${top} ${isOn(entry) ? `${look.on} font-semibold` : `text-slate-700 ${look.hover}`}`}>
                {entry.label}<Count n={entry.count} id={`${entry.id}-count`} />
              </Link>
            ))}
          </nav>

          <div className="ml-auto flex shrink-0 items-center gap-2">
            <div className="hidden lg:block">
              <DropDown
                id="profile-menu"
                label={`Your menu, ${user?.name || ''}`}
                align="right"
                open={open === 'profile-menu'}
                setOpen={setOpen}
                button={<><Photo user={user} tone={tone} /><span className="hidden max-w-[150px] text-left leading-tight xl:block"><span className="block truncate text-[13px] font-semibold text-slate-900">{user?.name}</span><span className="block truncate text-[11px] text-slate-600">{user?.teamId?.name || portal}</span></span></>}
                buttonClass="flex min-h-[44px] items-center gap-2 rounded-full border border-slate-200 bg-white py-1 pl-1 pr-3 text-slate-700 hover:bg-slate-50"
              >
                {under.map((item) => row(item))}
                <div className="my-1 border-t border-slate-200" />
                {logout('logout-btn')}
              </DropDown>
            </div>
            <button type="button" id="menu-btn" onClick={() => setDrawer(true)} aria-label="Open menu" aria-expanded={drawer} className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100 lg:hidden">
              <Menu size={24} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {drawer && (
        <div className="fixed inset-0 z-50 flex bg-slate-900/50 lg:hidden" onClick={(e) => e.target === e.currentTarget && setDrawer(false)}>
          <div role="dialog" aria-modal="true" aria-label="Menu" className="flex h-full w-[min(86vw,20rem)] flex-col bg-white shadow-2xl">
            <div className="flex items-center gap-3 border-b border-slate-200 p-4">
              <Photo user={user} tone={tone} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-slate-900">{user?.name}</p>
                <p className="truncate text-xs text-slate-600">{user?.teamId?.name || portal}</p>
              </div>
              <button type="button" autoFocus onClick={() => setDrawer(false)} aria-label="Close menu" className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100"><X size={22} aria-hidden="true" /></button>
            </div>
            <nav aria-label="Main" className="flex-1 space-y-4 overflow-y-auto p-3">
              <div>{menu.filter((e) => !e.items).map((item) => row(item, 'drawer-'))}</div>
              {menu.filter((e) => e.items).map((group) => (
                <div key={group.label}>
                  <p className="px-3 pb-1 text-xs font-semibold text-slate-600">{group.label}</p>
                  {group.items.map((item) => row(item, 'drawer-'))}
                </div>
              ))}
              <div>
                <p className="px-3 pb-1 text-xs font-semibold text-slate-600">You</p>
                {under.map((item) => row(item, 'drawer-'))}
              </div>
            </nav>
            <div className="border-t border-slate-200 p-3">{logout('drawer-logout-btn')}</div>
          </div>
        </div>
      )}
    </>
  );
}
