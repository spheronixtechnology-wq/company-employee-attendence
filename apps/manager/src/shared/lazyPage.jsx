// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { Component, Suspense, lazy } from 'react';
import { Loader2 } from 'lucide-react';

const FLAG = 'reloaded-for-new-version';
const remember = (value) => {
  try {
    if (value) sessionStorage.setItem(FLAG, '1');
    else sessionStorage.removeItem(FLAG);
    return true;
  } catch {
    return false;
  }
};
const alreadyReloaded = () => {
  try {
    return sessionStorage.getItem(FLAG) === '1';
  } catch {
    return true; // can't tell, so don't risk reloading for ever
  }
};

/**
 * A page whose code is fetched when it is first opened, so the site starts faster.
 * After a new version is released, a tab that was still open asks for files that no longer
 * exist. Then the site reloads itself once to get the new version.
 *
 *   const TeamsPage = lazyPage(() => import('./pages/TeamsPage'));
 *   const Two = lazyPage(() => import('./pages/Many'), 'Two');   // a named export
 */
export const lazyPage = (load, name = 'default') =>
  lazy(async () => {
    try {
      const module = await load();
      remember(false);
      return { default: module[name] };
    } catch (err) {
      // Reloading without a connection would replace the website with the browser's own error page.
      if (navigator.onLine !== false && !alreadyReloaded() && remember(true)) {
        window.location.reload();
        return new Promise(() => {}); // the page is going away
      }
      throw err;
    }
  });

/** Shows a way out when a page breaks, instead of a white screen. */
class PageProblem extends Component {
  constructor(props) {
    super(props);
    this.state = { broken: false };
  }

  static getDerivedStateFromError() {
    return { broken: true };
  }

  componentDidMount() {
    this.online = () => this.state.broken && window.location.reload(); // the connection is back: open the page
    window.addEventListener('online', this.online);
  }

  componentWillUnmount() {
    window.removeEventListener('online', this.online);
  }

  componentDidCatch(err) {
    console.error('[Page]', err);
  }

  render() {
    if (!this.state.broken) return this.props.children;
    if (navigator.onLine === false) {
      return (
        <div role="alert" className="card mx-auto mt-10 max-w-md text-center">
          <p className="font-semibold text-slate-900">You are offline.</p>
          <p className="mt-1 text-sm text-slate-600">This page opens by itself when your internet is back.</p>
        </div>
      );
    }
    return (
      <div role="alert" className="card mx-auto mt-10 max-w-md text-center">
        <p className="font-semibold text-slate-900">This page could not be shown.</p>
        <p className="mb-4 mt-1 text-sm text-slate-600">Check your connection and try again. If it keeps happening, tell your admin.</p>
        <button type="button" className="btn-primary" onClick={() => window.location.reload()}>Try again</button>
      </div>
    );
  }
}

/** Goes around the pages. Give it a key that changes with the address, so a problem on one page doesn't stay. */
export const Pages = ({ children }) => (
  <PageProblem>
    <Suspense fallback={<div className="flex justify-center py-24" role="status" aria-label="Loading"><Loader2 className="animate-spin text-slate-500" size={32} /></div>}>
      {children}
    </Suspense>
  </PageProblem>
);
