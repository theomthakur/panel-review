import { useEffect, useRef, useState, type ReactNode } from 'react';
import '../shell.css';
import ThemeSwitch from './ThemeSwitch';

export type Page = 'investigation' | 'complaints' | 'ask' | 'analytics' | 'sources' | 'activity' | 'demo' | 'architecture' | 'presentation';
type NavigationItem = Page | 'walkthrough';
// Primary work first; reporting next; data plumbing and demo controls in a quieter secondary section.
const GROUPS: { label: string; secondary?: boolean; pages: { id: NavigationItem; label: string }[] }[] = [
  { label: 'Investigate', pages: [
    { id: 'investigation', label: 'Investigation' },
    { id: 'complaints', label: 'Complaints' },
    { id: 'ask', label: 'Ask AI' },
  ] },
  { label: 'Reporting', pages: [
    { id: 'analytics', label: 'Analytics' },
  ] },
  { label: 'Reviewer resources', pages: [
    { id: 'walkthrough', label: 'Start walkthrough' },
    { id: 'architecture', label: 'System diagram' },
    { id: 'presentation', label: 'Presentation' },
  ] },
  { label: 'Data and demo', secondary: true, pages: [
    { id: 'sources', label: 'Sources' },
    { id: 'activity', label: 'Activity' },
    { id: 'demo', label: 'Demo controls' },
  ] },
];
const PAGES = GROUPS.flatMap((g) => g.pages);
const COLLAPSED_KEY = 'panel-review.sidebar-collapsed';
const MOBILE_QUERY = '(max-width: 760px)';

function PageIcon({ page }: { page: NavigationItem }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      {page === 'investigation' ? <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 8h6M9 12h6M9 16h4" /></> :
        page === 'ask' ? <><path d="M4 5h16v11H10l-4 3v-3H4V5Z" /><path d="M12 8.2l.8 1.7 1.7.8-1.7.8-.8 1.7-.8-1.7-1.7-.8 1.7-.8.8-1.7Z" /></> :
        page === 'analytics' ? <><path d="M4 20h16" /><circle cx="8" cy="14" r="2.2" /><circle cx="15" cy="9" r="3.2" /><circle cx="18.5" cy="16" r="1.4" /></> :
        page === 'complaints' ? <path d="M4 4h16v12H9l-5 4V4Z M8 8h8M8 12h5" /> :
        page === 'walkthrough' ? <><circle cx="12" cy="12" r="9" /><path d="m10 8 6 4-6 4z" /></> :
        page === 'architecture' ? <><rect x="9" y="3" width="6" height="5" rx="1" /><rect x="3" y="16" width="6" height="5" rx="1" /><rect x="15" y="16" width="6" height="5" rx="1" /><path d="M12 8v4m-6 4v-4h12v4" /></> :
        page === 'presentation' ? <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M12 16v4m-4 0h8m-8-9 3-2 2 2 3-3" /></> :
        page === 'demo' ? <><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></> :
        page === 'sources' ? <><ellipse cx="12" cy="6" rx="7" ry="3" /><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3" /></> :
        <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>}
    </svg>
  );
}

export default function PageShell({ currentPage, onNavigate, onStartWalkthrough, user, children }: {
  currentPage: Page;
  onNavigate: (page: Page) => void;
  onStartWalkthrough: () => void;
  user: string;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(COLLAPSED_KEY) === 'true'; } catch { return false; }
  });
  const [mobile, setMobile] = useState(() => matchMedia(MOBILE_QUERY).matches);
  const [open, setOpen] = useState(false);
  const sidebar = useRef<HTMLElement>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const drawerOpen = mobile && open;
  const currentLabel = PAGES.find((page) => page.id === currentPage)?.label;

  useEffect(() => {
    const query = matchMedia(MOBILE_QUERY);
    function onResize() {
      const focusedSidebar = sidebar.current?.contains(document.activeElement);
      setMobile(query.matches);
      setOpen(false);
      if (query.matches && focusedSidebar) menuButton.current?.focus();
      if (!query.matches && (document.activeElement === menuButton.current || document.activeElement === closeButton.current)) {
        sidebar.current?.querySelector<HTMLButtonElement>('[aria-current="page"]')?.focus();
      }
    }
    query.addEventListener('change', onResize);
    return () => query.removeEventListener('change', onResize);
  }, []);

  useEffect(() => {
    try { localStorage.setItem(COLLAPSED_KEY, String(collapsed)); } catch { /* Navigation still works when storage is unavailable. */ }
  }, [collapsed]);

  useEffect(() => {
    if (!drawerOpen) return;
    const content = workspace.current;
    const previousOverflow = document.body.style.overflow;
    if (content) content.inert = true;
    document.body.style.overflow = 'hidden';
    closeButton.current?.focus();
    return () => {
      if (content) content.inert = false;
      document.body.style.overflow = previousOverflow;
    };
  }, [drawerOpen]);

  function closeDrawer() {
    setOpen(false);
    // Wait until the workspace is no longer inert before restoring focus.
    requestAnimationFrame(() => menuButton.current?.focus());
  }

  return (
    <div className={`app panel-shell${collapsed ? ' sidebar-collapsed' : ''}`}>
      <a className="skip-link" href="#main">Skip to content</a>
      {drawerOpen && <div className="shell-backdrop" aria-hidden="true" onClick={closeDrawer} />}
      <aside id="workspace-navigation" className="sidebar" ref={sidebar} hidden={mobile && !open}
        role={drawerOpen ? 'dialog' : undefined} aria-modal={drawerOpen ? true : undefined} aria-label="Workspace navigation"
        onKeyDown={(event) => {
          if (!drawerOpen) return;
          if (event.key === 'Escape') { event.preventDefault(); closeDrawer(); }
          if (event.key === 'Tab') {
            const controls = Array.from(sidebar.current?.querySelectorAll<HTMLElement>('button, a[href]') ?? [])
              .filter((element) => element.offsetParent !== null);
            const first = controls[0];
            const last = controls[controls.length - 1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
          }
        }}>
        <div className="shell-brand-row">
          <div className="brand" aria-label="Panel Review">
            <img className="shell-mark" src="/panel-review-mark.svg" alt="" width="32" height="36" />
            <div className="shell-wordmark">Panel Review<span>QUALITY WORKSPACE</span></div>
          </div>
          <button className="shell-icon-button shell-drawer-close" ref={closeButton} onClick={closeDrawer} aria-label="Close navigation menu" title="Close navigation menu">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6" /></svg>
          </button>
        </div>
        <nav className="sidebar-nav" aria-label="Main navigation">
          {GROUPS.map((group) => (
            <div className={`nav-group${group.secondary ? ' secondary' : ''}`} key={group.label} role="group" aria-labelledby={`nav-group-${group.label.replace(/\s+/g, '-')}`}>
              <div className="nav-group-label" id={`nav-group-${group.label.replace(/\s+/g, '-')}`}>{group.label}</div>
              {group.pages.map((page) => (
                <button key={page.id} aria-label={page.label} title={page.label} aria-current={currentPage === page.id ? 'page' : undefined}
                  className={`nav-item${currentPage === page.id ? ' active' : ''}`} data-testid={`tab-${page.id}`}
                  onClick={() => {
                    if (page.id === 'walkthrough') onStartWalkthrough();
                    else onNavigate(page.id);
                    if (mobile) closeDrawer();
                  }}>
                  <PageIcon page={page.id} /><span className="shell-nav-label">{page.label}</span>
                  <span className="shell-tooltip" aria-hidden="true">{page.label}</span>
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="shell-sidebar-bottom" data-testid="sidebar-settings">
          <div className="nav-group-label" id="settings-label">Appearance</div>
          <ThemeSwitch labelledBy="settings-label" />
          <button className="shell-collapse" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed} aria-controls="workspace-navigation" title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => setCollapsed((value) => !value)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /><path d={collapsed ? 'm13 9 3 3-3 3' : 'm16 9-3 3 3 3'} /></svg>
            <span className="shell-nav-label">Collapse sidebar</span>
            <span className="shell-tooltip" aria-hidden="true">Expand sidebar</span>
          </button>
          <div className="profile" title={`${user}: simulated demo user, no real sign-in`} data-testid="simulated-identity">
            <span className="avatar" aria-hidden="true">PM</span>
            <div className="shell-profile-label">{user}<span>Simulated demo user · PM</span></div>
          </div>
        </div>
      </aside>
      <div className="workspace" ref={workspace}>
        <div className="shell-mobile-bar">
          <button ref={menuButton} className="shell-icon-button" aria-label="Open navigation menu" title="Open navigation menu"
            aria-expanded={drawerOpen} aria-controls="workspace-navigation" onClick={() => setOpen(true)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
          </button>
          <img src="/panel-review-mark.svg" alt="" width="22" height="25" /><strong>Panel Review</strong>
          <span className="shell-current-page">{currentLabel}</span>
        </div>
        {children}
      </div>
    </div>
  );
}
