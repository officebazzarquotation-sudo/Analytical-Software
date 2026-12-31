import { Suspense, useEffect, useState } from "react"
import { BadgeIndianRupee, BarChart3, Bell, CalendarClock, ChartNoAxesColumnIncreasing, Check, ChevronRight, Database, FileSpreadsheet, LayoutDashboard, LogOut, Menu, Moon, Package, PanelLeftClose, PanelLeftOpen, PhoneCall, Settings2, Sun, UploadCloud, UsersRound } from "lucide-react"
import { Link, NavLink, Outlet, useLocation } from "react-router-dom"
import { messageOf, useDemo } from "@/app/demo-provider"
import { notifications } from "@/services/selectors"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { OwnerAiChat, StaffAiChat } from "@/components/ai/owner-ai-chat"

const modules = [
  { to: "/", name: "Dashboard", icon: LayoutDashboard },
  { to: "/sales", name: "Sales Analysis", icon: ChartNoAxesColumnIncreasing },
  { to: "/products", name: "Product Analysis", icon: Package },
  { to: "/customers", name: "Customer Analysis", icon: UsersRound },
  { to: "/follow-up-dashboard", name: "Follow-up Dashboard", icon: LayoutDashboard },
  { to: "/follow-ups", name: "Follow-up Management", icon: PhoneCall },
  { to: "/product-rates", name: "Product Rates", icon: BadgeIndianRupee },
  { to: "/import", name: "Import Data", icon: UploadCloud },
  { to: "/settings", name: "Settings", icon: Settings2 },
]

function NotificationPanel() {
  const { state, overview, repository, commit, today } = useDemo()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState("")
  const items = notifications(state, overview, today)
  const unread = items.filter(item => !state.readNotifications.includes(item.id))
  const icons = { purchase: PhoneCall, today: CalendarClock, callback: CalendarClock, import: FileSpreadsheet, sales: FileSpreadsheet }

  async function markRead(ids: string[]) {
    setError("")
    try { commit(await repository.markNotificationsRead(ids)) }
    catch (problem) { setError(messageOf(problem)) }
  }

  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <Button variant="ghost" size="icon" className="notification-trigger" aria-label={"Notifications" + (unread.length ? ", " + unread.length + " unread" : "")}>
        <Bell size={19} />{unread.length > 0 && <i aria-hidden="true" />}
      </Button>
    </PopoverTrigger>
    <PopoverContent align="end" sideOffset={10} className="notice-popover">
      <div className="notice-heading">
        <strong>Notifications</strong>
        {unread.length > 0 && <Button variant="ghost" size="sm" onClick={() => void markRead(unread.map(item => item.id))}><Check /> Mark all as read</Button>}
      </div>
      {error && <p role="alert" className="field-error notice-error">{error}</p>}
      {items.length === 0 && <p className="notice-empty">You’re all caught up.</p>}
      <ul className="notice-list">
        {items.map(item => {
          const Icon = icons[item.kind]
          const isUnread = !state.readNotifications.includes(item.id)
          return <li key={item.id} className={isUnread ? "unread" : undefined}>
            <Link to={item.to} onClick={() => { setOpen(false); if (isUnread) void markRead([item.id]) }}>
              <span className="notice-icon"><Icon size={16} /></span>
              <span><strong>{item.title}</strong><small>{item.detail}</small></span>
              {isUnread && <i aria-label="Unread" />}
            </Link>
          </li>
        })}
      </ul>
    </PopoverContent>
  </Popover>
}

function ThemeToggle() {
  const { theme, toggleTheme } = useDemo()
  const isDark = theme === "dark"
  const label = isDark ? "Switch to light mode" : "Switch to dark mode"
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={label}
      aria-pressed={isDark}
      title={label}
      onClick={() => void toggleTheme()}
    >
      {isDark ? <Sun size={18} /> : <Moon size={18} />}
    </Button>
  )
}

export function Shell() {
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const { pathname } = useLocation()
  const { state, authMode, authUser, signOut } = useDemo()
  const isStaff = authUser?.role === "staff"
  const live = state.mode === "live"
  const modeTitle = authMode === "neon" ? "Neon Cloud" : live ? "Local workspace" : "Demo Mode"
  const modeSub = authMode === "neon" ? "PostgreSQL database" : live ? "Business data" : "Fictional data"
  const workspaceLinks = isStaff ? [] : modules.slice(0, 4)
  const followUpLinks = modules.slice(4, 6)
  const staffRateLinks = isStaff ? modules.slice(6, 7) : []
  const manageLinks = isStaff ? [] : modules.slice(7)
  const section = "/" + (pathname.split("/")[1] ?? "")
  const current = modules.find(module => module.to === section)?.name ?? "Page not found"
  const company = state.settings.companyName

  useEffect(() => {
    document.title = current + " | " + company
    window.scrollTo(0, 0)
  }, [current, company, pathname])

  function links(entries: typeof modules) {
    return entries.map(({ to, name, icon: Icon }) => <NavLink
      key={to} to={to} end={to === "/"} title={name} aria-label={name} onClick={() => setMobileOpen(false)}>
      <Icon size={18} strokeWidth={1.8} /><span>{name}</span>
    </NavLink>)
  }

  return <div className={"app-shell" + (collapsed ? " sidebar-collapsed" : "") + (mobileOpen ? " mobile-open" : "")} onKeyDown={event => {
    if (event.key === "Escape" && mobileOpen) setMobileOpen(false)
  }}>
    <a className="skip-link" href="#main-content">Skip to content</a>
    {mobileOpen && <button type="button" className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />}
    <aside className="sidebar" id="primary-sidebar">
      <div className="brand-container">
        <Link to="/" className="brand" aria-label={company + " dashboard"} onClick={() => setMobileOpen(false)}>
          <span className="brand-icon"><BarChart3 size={22} strokeWidth={2.4} /></span>
          <span className="brand-text">
            {company === "OB Analytical Software"
              ? <><strong>OB Analytical</strong><small>SOFTWARE</small></>
              : <strong>{company}</strong>}
          </span>
        </Link>
        <span className="brand-tooltip" aria-hidden="true">{company}</span>
      </div>
      <nav aria-label="Main navigation" className="side-navigation">
        {workspaceLinks.length > 0 && <div className="nav-group"><span className="nav-label">Workspace</span>{links(workspaceLinks)}</div>}
        <div className="nav-group"><span className="nav-label">Follow-ups</span>{links(followUpLinks)}</div>
        {staffRateLinks.length > 0 && <div className="nav-group"><span className="nav-label">Reference</span>{links(staffRateLinks)}</div>}
        {manageLinks.length > 0 && <div className="nav-group"><span className="nav-label">Manage</span>{links(manageLinks)}</div>}
      </nav>
      <div className="sidebar-bottom">
        <div className="demo-marker" title={modeTitle + " · " + modeSub}>
          <span className="demo-icon"><Database size={16} /></span>
          <span className="brand-text"><strong>{modeTitle}</strong><small>{modeSub}</small></span>
        </div>
      </div>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <div className="topbar-left">
          <Button variant="ghost" size="icon" className="desktop-toggle" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-controls="primary-sidebar" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
            {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </Button>
          <Button variant="ghost" size="icon" className="mobile-toggle" aria-label={mobileOpen ? "Close navigation" : "Open navigation"}
            aria-controls="primary-sidebar" aria-expanded={mobileOpen} onClick={() => setMobileOpen(!mobileOpen)}><Menu /></Button>
          <span className="topbar-divider" />
          <nav className="breadcrumbs" aria-label="Breadcrumb">
            <span className="breadcrumb-root">{section === "/import" || section === "/settings" ? "Manage" : section === "/follow-ups" || section === "/follow-up-dashboard" ? "Follow-ups" : section === "/product-rates" ? "Reference" : "Workspace"}</span><ChevronRight aria-hidden="true" size={13} />
            {section !== pathname && ["/customers", "/products"].includes(section)
              ? <><Link to={section}>{current}</Link><ChevronRight size={13} aria-hidden="true" /><strong>{section === "/products" ? "Product profile" : "Customer profile"}</strong></>
              : <strong>{current}</strong>}
          </nav>
        </div>
        <div className="topbar-right">
          <span className="topbar-demo">{modeTitle}{authUser ? " · " + (authUser.role === "owner" ? "Owner" : "Staff") : ""}</span>
          <NotificationPanel />
          <ThemeToggle />
          {authUser && <Button variant="ghost" size="icon" aria-label="Sign out" title={"Sign out (" + authUser.name + ")"} onClick={() => void signOut()}><LogOut size={17} /></Button>}
          <span className="topbar-divider profile-divider" />
          {isStaff
            ? <span className="profile-avatar" title={authUser?.name ?? "Staff"}>{authUser?.name.slice(0, 2).toUpperCase() || "ST"}</span>
            : <Link to="/settings" className="profile-avatar" title="Workspace settings" aria-label="Workspace settings">{authUser ? authUser.name.slice(0, 2).toUpperCase() : "OB"}</Link>}
        </div>
      </header>
      <main id="main-content" className="page-content">
        <Suspense fallback={<p className="empty" role="status">Loading {current.toLowerCase()}…</p>}><Outlet /></Suspense>
      </main>
    </div>
    {authMode === "neon" && authUser?.role === "owner" && <OwnerAiChat />}
    {authMode === "neon" && authUser?.role === "staff" && <StaffAiChat />}
  </div>
}
