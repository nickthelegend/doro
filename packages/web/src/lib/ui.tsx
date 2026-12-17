import type { ReactNode } from 'react';

// The Doro mark: a QR finder square left open at the bottom, so it reads as a doorway,
// with the finder's centre standing in it. "The code is the door."
export function Mark({ ring = 'var(--pink)', core = 'currentColor', bg }: { ring?: string; core?: string; bg?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      {bg && <rect width="32" height="32" rx="8" fill={bg} />}
      <path d="M13 25.5H10A3.5 3.5 0 0 1 6.5 22V10A3.5 3.5 0 0 1 10 6.5H22A3.5 3.5 0 0 1 25.5 10V22A3.5 3.5 0 0 1 22 25.5H19" fill="none" stroke={ring} strokeWidth="4" />
      <rect x="12.25" y="11.75" width="7.5" height="7.5" rx="1.75" fill={core} />
    </svg>
  );
}

const paths: Record<string, ReactNode> = {
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  x: <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  pin: (
    <>
      <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" />
      <circle cx="12" cy="10" r="2.3" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="15" r="4" />
      <path d="M11 12l8-8M16 7l2.5 2.5M14 9l2 2" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="2.5" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </>
  ),
  camera: (
    <>
      <path d="M4 8.5A2 2 0 0 1 6 6.5h2l1.5-2h5l1.5 2h2a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
      <circle cx="12" cy="12.5" r="3.5" />
    </>
  ),
  bolt: <path d="M13 3L5 13.5h6L10 21l8-10.5h-6z" />,
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  sync: (
    <>
      <path d="M19 8a7.5 7.5 0 0 0-13.5 1.5M5 16a7.5 7.5 0 0 0 13.5-1.5" />
      <path d="M19 4v4h-4M5 20v-4h4" />
    </>
  ),
  copy: (
    <>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2.5" />
      <path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
    </>
  ),
  ticket: (
    <>
      <path d="M4 7.5A1.5 1.5 0 0 1 5.5 6h13A1.5 1.5 0 0 1 20 7.5V10a2 2 0 0 0 0 4v2.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 16.5V14a2 2 0 0 0 0-4z" />
      <path d="M14 6.5v11" strokeDasharray="2 2" />
    </>
  ),
  calendar: (
    <>
      <rect x="4" y="5.5" width="16" height="14.5" rx="2.5" />
      <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
    </>
  ),
  wifioff: (
    <>
      <path d="M3 3l18 18" />
      <path d="M8.5 16.5a5 5 0 0 1 7 0M5.5 13a9 9 0 0 1 5-2.4M18.5 13a9 9 0 0 0-2.2-1.6M2.5 9.5a13.5 13.5 0 0 1 5.3-3M21.5 9.5A13.5 13.5 0 0 0 12 5.5" />
      <circle cx="12" cy="19.5" r="0.6" />
    </>
  ),
  door: (
    <>
      <path d="M6 20.5V5a1.5 1.5 0 0 1 1.5-1.5h9A1.5 1.5 0 0 1 18 5v15.5M3.5 20.5h17" />
      <circle cx="14.5" cy="12.5" r="0.9" />
    </>
  ),
  node: (
    <>
      <circle cx="6" cy="12" r="2.5" />
      <circle cx="18" cy="6" r="2.5" />
      <circle cx="18" cy="18" r="2.5" />
      <path d="M8.3 11l7.4-3.8M8.3 13l7.4 3.8" />
    </>
  ),
};

export function Icon({ name, title }: { name: keyof typeof paths | string; title?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined}>
      {title && <title>{title}</title>}
      {paths[name]}
    </svg>
  );
}

export function DateChip({ iso }: { iso: string }) {
  const d = new Date(iso);
  return (
    <div className="datechip" aria-hidden="true">
      <div className="m">{d.toLocaleString([], { month: 'short' })}</div>
      <div className="d">{d.getDate()}</div>
    </div>
  );
}

export function State({ icon, title, children, action }: { icon: string; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="state">
      <div className="glyph">
        <Icon name={icon} />
      </div>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Loading({ what }: { what: string }) {
  return (
    <div className="loading-line" role="status">
      {what}
    </div>
  );
}

export const fmtDay = (iso: string) => new Date(iso).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
export const fmtClock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
