// Draws every file made from Trail's mark (packages/views/src/mark.json), so the shapes live in one
// place. Run after changing the mark, from apps/desktop: npx electron build/make-icon.cjs
//   build/icon.png                 the desktop app's icon
//   ../web/public/favicon.svg      the browser tab (the small drawing, light and dark)
//   ../web/public/favicon-32.png, apple-touch-icon.png
//   ../../docs/logo-*.svg          the mark and the name, for the README
const { app, BrowserWindow } = require("electron");
const { mkdirSync, readFileSync, writeFileSync } = require("fs");
const { join } = require("path");

const mark = JSON.parse(readFileSync(join(__dirname, "../../../packages/views/src/mark.json"), "utf8"));
const word = JSON.parse(readFileSync(join(__dirname, "wordmark.json"), "utf8")); // "rail" in Inter, 2048 units to the em
const web = join(__dirname, "../../web/public");
const docs = join(__dirname, "../../../docs");
mkdirSync(web, { recursive: true });

// The app's --fg in light and dark (packages/views/src/styles.css): the mark is one color, like in the app.
const LIGHT = "#0f0f0f";
const DARK = "#ededed";
const ON_TILE = "#ffffff";
const shapes = (paths, ink) => `<g fill="${ink}">${paths.map((d) => `<path d="${d}"/>`).join("")}</g>`;

writeFileSync(
  join(web, "favicon.svg"),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${mark.viewBox}"><style>path{fill:${LIGHT}}@media (prefers-color-scheme:dark){path{fill:${DARK}}}</style>${mark.small.map((d) => `<path d="${d}"/>`).join("")}</svg>\n`,
);

// The name: the mark is the T. It stands on the letters' baseline and reaches their cap height.
const s = 25.8;
const left = 52 * s + 60;
const lockup = (c) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -1640 ${left + word.width} 1720" height="64" role="img" aria-label="Trail"><g transform="translate(${-6 * s} ${-60.6 * s}) scale(${s})">${shapes(mark.stones, c)}</g><g transform="translate(${left} 0) scale(1 -1)" fill="${c}">${word.letters.map((l) => `<path transform="translate(${l.x})" d="${l.d}"/>`).join("")}</g></svg>\n`;
writeFileSync(join(docs, "logo-light.svg"), lockup(LIGHT));
writeFileSync(join(docs, "logo-dark.svg"), lockup(DARK));

const svg = (paths, c, size) => `<svg width="${size}" height="${size}" viewBox="${mark.viewBox}">${shapes(paths, c)}</svg>`;
const page = (body) =>
  `<!doctype html><style>html,body{margin:0;background:transparent}div{display:flex;align-items:center;justify-content:center}svg{display:block}</style>${body}`;
const PNGS = [
  // macOS: the tile is 824 of 1024, with its own shadow.
  [
    join(__dirname, "icon.png"),
    1024,
    `<div style="position:absolute;left:100px;top:100px;width:824px;height:824px;border-radius:186px;background:linear-gradient(180deg,#2b2b2b,#151515);box-shadow:0 10px 24px rgba(0,0,0,.28),inset 0 1px 0 rgba(255,255,255,.08)">${svg(mark.stones, ON_TILE, 500)}</div>`,
  ],
  // iOS rounds the corners itself and wants no transparency.
  [
    join(web, "apple-touch-icon.png"),
    180,
    `<div style="width:180px;height:180px;background:linear-gradient(180deg,#2b2b2b,#151515)">${svg(mark.stones, ON_TILE, 108)}</div>`,
  ],
  [
    join(web, "favicon-32.png"),
    32,
    `<div style="width:32px;height:32px;border-radius:7px;background:#1b1b1b">${svg(mark.small, ON_TILE, 32).replace("<svg ", '<svg style="transform:scale(.75)" ')}</div>`,
  ],
];

app.commandLine.appendSwitch("force-device-scale-factor", "1");
app.whenReady().then(async () => {
  for (const [file, size, body] of PNGS) {
    const w = new BrowserWindow({
      width: size,
      height: size,
      useContentSize: true,
      show: false,
      transparent: true,
      frame: false,
      webPreferences: { offscreen: true },
    });
    await w.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(page(body)));
    await new Promise((r) => setTimeout(r, 400));
    const img = await w.webContents.capturePage({ x: 0, y: 0, width: size, height: size });
    const got = img.getSize();
    writeFileSync(file, (got.width === size ? img : img.resize({ width: size, height: size })).toPNG());
    console.log(file, got.width, "x", got.height);
    w.destroy();
  }
  app.quit();
});
app.on("window-all-closed", () => {});
