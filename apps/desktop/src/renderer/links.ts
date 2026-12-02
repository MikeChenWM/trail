// Records the app is asked to open. A trail:// link is for one workspace: it opens there or not at all,
// and one that comes while nobody is signed in waits for the sign-in.
import { ApiError, api, local, type Me } from "@trail/views";

interface Link {
  n: number;
  prefix: string | null;
}

let waiting: Link | null = null;

async function open(l: Link, show: (n: number) => void, last: Me | undefined) {
  if (!window.trail.hasCredentials()) return void (waiting = l);
  const here = (me: Me) => !l.prefix || l.prefix === me.workspace.prefix.toUpperCase();
  // As this device knows it, at once; then as the server says.
  const shown = !!last && here(last);
  if (shown) show(l.n);
  const me = await api.me().catch((e) => {
    if (e instanceof ApiError && e.status === 401) waiting = l;
    else return last;
  });
  if (me && !here(me)) window.trail.notHere(`${l.prefix}-${l.n}`, me.workspace.name);
  else if (me && !shown) show(l.n);
}

/** For App's `subscribeOpen`. */
export function subscribeOpen(show: (n: number) => void) {
  const offOpen = window.trail.onOpen((n, prefix) => void local.lastMe<Me>().then((last) => open({ n, prefix }, show, last)));
  const offSignedIn = window.trail.onSignedIn((r) => {
    const l = waiting;
    if (!r.ok || !l) return;
    waiting = null;
    void open(l, show, undefined);
  });
  return () => {
    offOpen();
    offSignedIn();
  };
}
