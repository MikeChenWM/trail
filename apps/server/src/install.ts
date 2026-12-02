// `curl -fsSL https://<server>/install | sh`: installs the CLI this server hands out (so the CLI
// always matches the server) into ~/.local, then signs in by approving a code in the browser. What's left
// for the person to do comes last, where they'll see it.
export function installScript(base: string): string {
  const url = base.replace(/'/g, "");
  return `#!/bin/sh
# Installs the Trail CLI from ${url}
set -eu
URL='${url}'
HOME_DIR="\${TRAIL_HOME:-$HOME/.local/share/trail}"
BIN_DIR="\${TRAIL_BIN:-$HOME/.local/bin}"

if ! command -v node >/dev/null 2>&1; then
  echo "Trail needs Node.js 20 or newer. Install it from https://nodejs.org, then run this again." >&2
  exit 1
fi
if [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  echo "Trail needs Node.js 20 or newer; this machine has $(node -v)." >&2
  exit 1
fi

mkdir -p "$HOME_DIR" "$BIN_DIR"
curl -fsSL "$URL/cli/trail.mjs" -o "$HOME_DIR/trail.mjs.next"
mv "$HOME_DIR/trail.mjs.next" "$HOME_DIR/trail.mjs"
cat > "$BIN_DIR/trail" <<EOF
#!/bin/sh
export TRAIL_SELF="\\$0"
exec node "$HOME_DIR/trail.mjs" "\\$@"
EOF
chmod +x "$BIN_DIR/trail" "$HOME_DIR/trail.mjs"
echo "Installed Trail $(node "$HOME_DIR/trail.mjs" --version) to $BIN_DIR/trail"

on_path() { case ":$PATH:" in *":$1:"*) return 0 ;; *) return 1 ;; esac; }

# Signing in gives the agents here rules that run trail, so it has to work before anyone changes their
# PATH: a link from a folder that's on it, theirs to write, with no trail of its own: ~/bin, another of
# theirs (not a version manager's shims, which it clears), Homebrew's. A new link only: no file there is
# changed, and no shell startup file. Not when they chose where it goes.
if ! on_path "$BIN_DIR" && [ -z "\${TRAIL_BIN:-}" ]; then
  OLD_IFS="$IFS"; IFS=:
  set -f
  # shellcheck disable=SC2086
  set -- "$HOME/bin" $PATH /opt/homebrew/bin /usr/local/bin
  set +f
  IFS="$OLD_IFS"
  for d in "$@"; do
    case "$d" in
      "$HOME/bin" | /opt/homebrew/bin | /usr/local/bin) ;;
      "$HOME"/*) case "$d" in */shims | */shims/* | */node_modules/*) continue ;; esac ;;
      *) continue ;;
    esac
    on_path "$d" && [ -d "$d" ] && [ -w "$d" ] || continue
    [ -e "$d/trail" ] || [ -L "$d/trail" ] || ln -s "$BIN_DIR/trail" "$d/trail" 2>/dev/null || continue
    [ "$(readlink "$d/trail" 2>/dev/null)" = "$BIN_DIR/trail" ] || continue
    echo "Linked it from $d, which is on your PATH"
    break
  done
fi
RUN=trail
FOUND="$(command -v trail 2>/dev/null || true)"
[ "$FOUND" = "$BIN_DIR/trail" ] || [ "$(readlink "$FOUND" 2>/dev/null)" = "$BIN_DIR/trail" ] || RUN="$BIN_DIR/trail"
[ "$RUN" = trail ] || echo "Your shell doesn't find trail yet: run it as $RUN"

# How to sign in, the choices in plain sight: what plain login changes besides the sign-in, how to leave
# that alone, and the sign-in of a machine an agent has to itself.
echo
echo "Sign in with one of these:"
echo "  $RUN login --server $URL"
echo "      as you; also adds Trail's rules to each agent tool's rules file here (like ~/.claude/CLAUDE.md)"
echo "  $RUN login --server $URL --no-rules"
echo "      as you, leaving those files alone"
echo "  $RUN login --server $URL --agent <client>"
echo "      on a machine an agent has to itself: as that agent (codex, claude-code, ...)"
if (: </dev/tty) 2>/dev/null; then
  echo "Starting the first now. Ctrl-C to pick another."
  "$BIN_DIR/trail" login --server "$URL" </dev/tty || echo "Sign in later with one of the lines above."
fi

if [ "$RUN" != trail ]; then
  SAYS="Run this line:"
  ADD="echo 'export PATH=\\"$BIN_DIR:\\$PATH\\"' >>"
  case "\${SHELL:-}" in
    */zsh) LINE="$ADD \${ZDOTDIR:-$HOME}/.zshrc" ;;
    */bash) if [ "$(uname)" = Darwin ]; then LINE="$ADD $HOME/.bash_profile"; else LINE="$ADD $HOME/.bashrc"; fi ;;
    */fish) LINE="fish_add_path $BIN_DIR" ;;
    *) SAYS="Add this line to your shell's startup file:"; LINE="export PATH=\\"$BIN_DIR:\\$PATH\\"" ;;
  esac
  echo
  # Many Linux profiles add ~/.local/bin once it exists: then only a new login is left.
  if [ "$BIN_DIR" = "$HOME/.local/bin" ] && grep -qs '\\.local/bin' "$HOME/.profile"; then
    echo "One thing left: your ~/.profile adds $BIN_DIR to your PATH at login, so log in again. Until then: $RUN"
  else
    echo "One thing left: trail isn't on your PATH yet. $SAYS"
    echo "  $LINE"
    echo "then open a new terminal. Until then: $RUN"
  fi
fi
`;
}
