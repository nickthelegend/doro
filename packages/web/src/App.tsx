import { NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { Home } from './pages/Home.tsx';
import { Organiser } from './pages/Organiser.tsx';
import { EventPage } from './pages/Event.tsx';
import { Tickets } from './pages/Tickets.tsx';
import { Door } from './pages/Door.tsx';
import { Wallet } from './pages/Wallet.tsx';

// Routes under /e and /wallet are served with COOP/COEP (the browser Fiber node needs SharedArrayBuffer),
// so every nav link does a full document load (reloadDocument) to pick up the right headers.
export function TopBar({ dark }: { dark?: boolean }) {
  const link = (to: string, label: string) => (
    <NavLink to={to} reloadDocument className={({ isActive }) => (isActive ? 'active' : '')}>
      {label}
    </NavLink>
  );
  return (
    <header className="topbar" style={dark ? { color: 'var(--paper)' } : undefined}>
      <a className="brand" href="/">
        <img src="/icon.svg" alt="" /> Doro
      </a>
      <nav className="nav">
        {link('/o', 'Organiser')}
        {link('/t', 'My tickets')}
        {link('/wallet', 'Fiber wallet')}
        {link('/door', 'Door')}
      </nav>
    </header>
  );
}

export function App() {
  const loc = useLocation();
  const door = loc.pathname.startsWith('/door');
  return (
    <div className={door ? 'door-shell' : undefined}>
      <div className="shell">
        <TopBar dark={door} />
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/o" element={<Organiser />} />
          <Route path="/o/:id" element={<Organiser />} />
          <Route path="/e/:id" element={<EventPage />} />
          <Route path="/t" element={<Tickets />} />
          <Route path="/door" element={<Door />} />
          <Route path="/wallet" element={<Wallet />} />
          <Route path="*" element={<p className="muted">Not found.</p>} />
        </Routes>
      </div>
    </div>
  );
}
