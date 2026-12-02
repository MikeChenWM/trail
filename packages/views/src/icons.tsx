// The one icon set. 16px, 1.5px strokes in currentColor, so icons take the color of the text next to
// them. Add new icons here; pages never draw their own.

const PATHS = {
  inbox: (
    <>
      <path d="M2.5 9.5h3l1 1.5h3l1-1.5h3" />
      <path d="M3.9 3.5h8.2l1.4 6v3a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-3z" />
    </>
  ),
  issues: (
    <>
      <rect x="2.5" y="4.5" width="8.5" height="9" rx="1.75" />
      <path d="M5.5 2.5h6.25a1.75 1.75 0 0 1 1.75 1.75v7" />
    </>
  ),
  project: (
    <>
      <path d="M8 1.9l5.4 3.05v6.1L8 14.1l-5.4-3.05v-6.1z" />
      <path d="M2.8 5.1L8 8l5.2-2.9M8 8v6" />
    </>
  ),
  done: (
    <>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M5.6 8.2l1.6 1.6 3.2-3.3" />
    </>
  ),
  agent: (
    <>
      <rect x="2.5" y="5" width="11" height="8.25" rx="2.5" />
      <path d="M8 5V3" />
      <path d="M6 8.6v1.1M10 8.6v1.1" />
    </>
  ),
  // An open book: how to do something.
  skill: (
    <>
      <path d="M8 4.25C6.9 3.2 5.2 2.75 2.25 2.75v9.5c2.95 0 4.65.45 5.75 1.5 1.1-1.05 2.8-1.5 5.75-1.5v-9.5c-2.95 0-4.65.45-5.75 1.5z" />
      <path d="M8 4.25v9.5" />
    </>
  ),
  search: (
    <>
      <circle cx="7" cy="7" r="4.25" />
      <path d="M10.2 10.2l3.3 3.3" />
    </>
  ),
  compose: (
    <>
      <path d="M13 8.75V12a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 3 12V4.5A1.5 1.5 0 0 1 4.5 3h3.25" />
      <path d="M11.7 2.3a1.35 1.35 0 0 1 1.9 1.9L8.75 9.05 6.6 9.4l.35-2.15z" />
    </>
  ),
  rocket: (
    <>
      <path d="M8 1.75c2 1.4 3 3.4 3 5.75l-1.4 2.75H6.4L5 7.5c0-2.35 1-4.35 3-5.75z" />
      <circle cx="8" cy="6.25" r="1.1" />
      <path d="M6.4 10.25 5.5 13.5 8 12.4l2.5 1.1-.9-3.25" />
    </>
  ),
  briefcase: (
    <>
      <rect x="2.25" y="5" width="11.5" height="8" rx="1.5" />
      <path d="M6 5V3.75A1.25 1.25 0 0 1 7.25 2.5h1.5A1.25 1.25 0 0 1 10 3.75V5M2.25 8.75h11.5" />
    </>
  ),
  code: <path d="M5.25 5 2.25 8l3 3M10.75 5l3 3-3 3" />,
  megaphone: (
    <>
      <path d="M2.75 6.75v2.5l8 3V3.75z" />
      <path d="M10.75 6.25a1.9 1.9 0 0 1 0 3.5M4.75 10.1l.75 2.9h1.75" />
    </>
  ),
  sliders: (
    <>
      <path d="M2.5 5h5.75M11.25 5h2.25M2.5 11h2.25M7.75 11h5.75" />
      <circle cx="9.75" cy="5" r="1.5" />
      <circle cx="6.25" cy="11" r="1.5" />
    </>
  ),
  // A page with its properties beside it.
  pane: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="2" />
      <path d="M10 3v10" />
    </>
  ),
  list: <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />,
  board: (
    <>
      <rect x="2.5" y="2.5" width="4" height="11" rx="1" />
      <rect x="9.5" y="2.5" width="4" height="7" rx="1" />
    </>
  ),
  "chevron-down": <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />,
  "chevron-up": <path d="m4.5 9.5 3.5-3.5 3.5 3.5" />,
  "chevron-left": <path d="M10 3.5 5.5 8l4.5 4.5" />,
  "chevron-right": <path d="m6 3.5 4.5 4.5L6 12.5" />,
  close: <path d="m4 4 8 8M12 4l-8 8" />,
  link: <path d="M7 9a2.5 2.5 0 0 0 3.5 0l2-2a2.5 2.5 0 0 0-3.5-3.5l-.5.5M9 7a2.5 2.5 0 0 0-3.5 0l-2 2A2.5 2.5 0 0 0 7 12.5l.5-.5" />,
  image: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="2" />
      <circle cx="5.75" cy="6.5" r="1" />
      <path d="m3 12 3.75-3.5 2 1.75L11 8l3 3" />
    </>
  ),
  video: (
    <>
      <rect x="1.75" y="3.75" width="8.75" height="8.5" rx="2" />
      <path d="m10.5 7.25 3.75-2.25v6l-3.75-2.25z" />
    </>
  ),
  expand: <path d="M9.5 2.75h3.75V6.5M13.25 2.75 9 7M6.5 13.25H2.75V9.5M2.75 13.25 7 9" />,
  doc: (
    <>
      <path d="M4.5 2h4.75L12.5 5.25V13a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" />
      <path d="M9 2.25V5.5h3.25M6 8.5h4M6 11h2.5" />
    </>
  ),
  pr: (
    <>
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="4.5" cy="12.5" r="1.5" />
      <circle cx="11.5" cy="12.5" r="1.5" />
      <path d="M4.5 5v6M11.5 11V6.5a2 2 0 0 0-2-2H7" />
    </>
  ),
  more: (
    <g fill="currentColor" stroke="none">
      <circle cx="3.5" cy="8" r="1.2" />
      <circle cx="8" cy="8" r="1.2" />
      <circle cx="12.5" cy="8" r="1.2" />
    </g>
  ),
  trash: <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M6.75 7v3.5M9.25 7v3.5" />,
  pencil: <path d="M11.7 2.3a1.35 1.35 0 0 1 1.9 1.9L5.5 12.3l-3 .7.7-3z" />,
  terminal: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="2" />
      <path d="m5 7 2 1.5L5 10M8.5 10h2.5" />
    </>
  ),
  phone: (
    <>
      <rect x="4.5" y="1.75" width="7" height="12.5" rx="1.75" />
      <path d="M7.25 11.75h1.5" />
    </>
  ),
  invite: (
    <>
      <circle cx="6.5" cy="5.5" r="2.5" />
      <path d="M2 13.5c.6-2.4 2.3-3.75 4.5-3.75s3.9 1.35 4.5 3.75M12.5 5v4M10.5 7h4" />
    </>
  ),
  branch: (
    <>
      <circle cx="4.5" cy="3.75" r="1.5" />
      <circle cx="4.5" cy="12.25" r="1.5" />
      <circle cx="11.5" cy="5.25" r="1.5" />
      <path d="M4.5 5.25v5.5M11.5 6.75c0 2.5-3 2.75-6.4 4.2" />
    </>
  ),
  settings: (
    <>
      <circle cx="8" cy="8" r="2" />
      <path d="M8 1.75v1.5M8 12.75v1.5M3.6 3.6l1.05 1.05M11.35 11.35l1.05 1.05M1.75 8h1.5M12.75 8h1.5M3.6 12.4l1.05-1.05M11.35 4.65l1.05-1.05" />
      <circle cx="8" cy="8" r="4.25" />
    </>
  ),
  sun: (
    <>
      <circle cx="8" cy="8" r="2.75" />
      <path d="M8 1.75v1.25M8 13v1.25M3.58 3.58l.88.88M11.54 11.54l.88.88M1.75 8H3M13 8h1.25M3.58 12.42l.88-.88M11.54 4.46l.88-.88" />
    </>
  ),
  moon: <path d="M13.25 9.6A5.5 5.5 0 0 1 6.4 2.75a5.5 5.5 0 1 0 6.85 6.85z" />,
  system: (
    <>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 2.25a5.75 5.75 0 0 1 0 11.5z" fill="currentColor" stroke="none" />
    </>
  ),
  laptop: (
    <>
      <rect x="3" y="3.5" width="10" height="7" rx="1" />
      <path d="M1.5 12.5h13" />
    </>
  ),
  globe: (
    <>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M2.25 8h11.5M8 2.25c1.7 1.6 2.5 3.5 2.5 5.75S9.7 12.15 8 13.75C6.3 12.15 5.5 10.25 5.5 8S6.3 3.85 8 2.25z" />
    </>
  ),
  // Google's mark keeps its own colors (their sign-in guidelines).
  google: (
    <g stroke="none">
      <path fill="#4285F4" d="M14.7 8.15c0-.5-.04-.98-.13-1.44H8v2.73h3.76a3.2 3.2 0 0 1-1.4 2.1v1.75h2.26c1.32-1.22 2.08-3.01 2.08-5.14z" />
      <path fill="#34A853" d="M8 15c1.89 0 3.47-.62 4.62-1.7l-2.26-1.76c-.62.42-1.42.67-2.36.67-1.82 0-3.36-1.23-3.91-2.88H1.76v1.8A7 7 0 0 0 8 15z" />
      <path fill="#FBBC05" d="M4.09 9.33a4.2 4.2 0 0 1 0-2.66v-1.8H1.76a7 7 0 0 0 0 6.26z" />
      <path fill="#EA4335" d="M8 3.79c1.03 0 1.95.35 2.67 1.04l2-2A6.7 6.7 0 0 0 8 1 7 7 0 0 0 1.76 4.87l2.33 1.8C4.64 5.02 6.18 3.79 8 3.79z" />
    </g>
  ),
  signout: <path d="M9.5 3.5H12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H9.5M6.5 5 3.5 8l3 3M3.5 8h6.5" />,
  // client glyphs, drawn white on the agent's square
} as const;

export type IconName = keyof typeof PATHS;

export function hasIcon(name: string): name is IconName {
  return name in PATHS;
}

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}
