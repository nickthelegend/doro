import { NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { Home } from './pages/Home.tsx';
import { Organiser } from './pages/Organiser.tsx';
import { EventPage } from './pages/Event.tsx';
import { Tickets } from './pages/Tickets.tsx';
import { Door } from './pages/Door.tsx';
import { Wallet } from './pages/Wallet.tsx';
import { Mark, State } from './lib/ui.tsx';

// Routes under /e and /wallet are served with COOP/COEP (the browser Fiber node needs SharedArrayBuffer),
// so every nav link does a full document load (reloadDocument) to pick up the right headers.
export function TopBar({ dark }: { dark?: boolean }) {
  const link = (to: string, label: string, short: string) => (
    <NavLink to={to} reloadDocument className={({ isActive }) => (isActive ? 'active' : '')}>
      <span className="hide-sm">{label}</span>
      <span className="show-sm">{short}</span>
    </NavLink>
  );
  return (
    <div className={`topbar-wrap ${dark ? 'on-night' : ''}`}>
      <header className="topbar wrap">
        <a className="brand" href="/" aria-label="Doro home">
          <Mark core={dark ? 'var(--on-night)' : 'var(--ink)'} />
          doro
        </a>
        <nav className="nav" aria-label="Main">
          {link('/o', 'Organiser', 'Host')}
          {link('/t', 'My tickets', 'Tickets')}
          {link('/wallet', 'Fiber wallet', 'Wallet')}
          {link('/door', 'Door', 'Door')}
        </nav>
        <span className="spacer hide-sm" />
        <span className="netpill">
          <span className="dot" /> CKB testnet
        </span>
      </header>
    </div>
  );
}

export function App() {
  const loc = useLocation();
  const door = loc.pathname.startsWith('/door');
  const home = loc.pathname === '/';
  return (
    <div className={door ? 'door-shell' : undefined}>
      {!home && <TopBar dark={door} />}
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/o" element={<Organiser />} />
        <Route path="/o/:id" element={<Organiser />} />
        <Route path="/e/:id" element={<EventPage />} />
        <Route path="/t" element={<Tickets />} />
        <Route path="/door" element={<Door />} />
        <Route path="/wallet" element={<Wallet />} />
        <Route
          path="*"
          element={
            <main className="page narrow">
              <State icon="door" title="No page here" action={<a className="btn" href="/">Go home</a>}>
                That link doesn't match a Doro page. Event links look like /e/ followed by an id.
              </State>
            </main>
          }
        />
      </Routes>
    </div>
  );
}
