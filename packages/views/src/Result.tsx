// What a person decides by: the pictures that came with the question, large enough to judge, and what the
// work produced when it isn't code. The text is read where it is; each file opens by itself, over the page,
// with the decision in reach.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { FILE_MIME, fileKind, type FileKind, type Result, type ResultFile, type ResultText, withModel } from "@trail/core";
import { api, shownError } from "./api";
import { Icon, type IconName } from "./icons";
import { local } from "./local";
import { Markdown } from "./Markdown";
import { MAX_PAGES, openPdf, pdfjs, pixelRatio, type PDFDocumentProxy, type PDFPageProxy } from "./pdf";
import { safePage } from "./page";
import { Sheet, Time, VersionSwitch } from "./ui";
import { rich, t } from "./i18n";

const isCut = (r: Result) => r.length > [...r.excerpt].length;

/** A copy kept on the device before results had files has none. */
export const imagesOf = (r: { files?: ResultFile[] }) => r.files?.filter((f) => fileKind(f.type) === "image") ?? [];

const cacheKey = (n: number, rev: number) => `result:${n}:${rev}`;

/** A version never changes, so a copy on this device is as good as the server's. */
async function read(meId: string | undefined, n: number, rev: number): Promise<ResultText> {
  const saved = meId ? await local.read<ResultText>(meId, cacheKey(n, rev)) : undefined;
  if (saved) return saved;
  const fresh = await api.result(n, rev);
  if (meId) void local.write(meId, cacheKey(n, rev), fresh);
  return fresh;
}

/** A version's whole text; null until it's here. What the record carries already is only its start. */
function useText(meId: string | undefined, n: number, rev: number): { text: ResultText | null; err: string | null } {
  const [got, setGot] = useState<{ text: ResultText | null; err: string | null }>({ text: null, err: null });
  useEffect(() => {
    let stale = false;
    setGot({ text: null, err: null });
    read(meId, n, rev).then(
      (text) => !stale && setGot({ text, err: null }),
      (e: Error) => !stale && setGot({ text: null, err: shownError(e) }),
    );
    return () => {
      stale = true;
    };
  }, [meId, n, rev]);
  return got;
}

/** What's been opened lately stays in memory, so going back and forth doesn't fetch it again. */
const recent = new Map<string, Promise<Blob>>();
const RECENT = 12;
/** A large file isn't kept on the device; it's fetched when it's looked at. */
const KEEP_BYTES = 2_000_000;

const MIME: Record<string, string> = { ...FILE_MIME, html: "text/html" };
const fromBase64 = (body: string) => Uint8Array.from(atob(body), (c) => c.charCodeAt(0));

async function load(meId: string | undefined, n: number, f: ResultFile): Promise<Blob> {
  const key = `file:${f.id}`;
  const kept = meId ? await local.read<Blob>(meId, key) : undefined;
  if (kept instanceof Blob) return kept;
  const body = f.stored ? null : await api.resultFile(n, f.id);
  const blob = body ? new Blob([f.type === "html" ? body.body : fromBase64(body.body)], { type: MIME[f.type] }) : await api.storedFile(n, f.id);
  if (meId && blob.size <= KEEP_BYTES) void local.write(meId, key, blob);
  return blob;
}

/** A file never changes; it's kept once it was looked at. */
function useFile(meId: string | undefined, n: number, f: ResultFile): { blob: Blob | null; url: string | null; err: string | null } {
  const [got, setGot] = useState<{ id: string; blob: Blob | null; url: string | null; err: string | null } | null>(null);
  const { id } = f;
  useEffect(() => {
    let stale = false;
    let url: string | null = null;
    const key = `${meId}:${id}`;
    const work = recent.get(key) ?? load(meId, n, f);
    recent.delete(key);
    recent.set(key, work);
    if (recent.size > RECENT) recent.delete(recent.keys().next().value!);
    work.then(
      (blob) => {
        if (stale) return;
        url = URL.createObjectURL(blob);
        setGot({ id, blob, url, err: null });
      },
      (e: Error) => {
        recent.delete(key);
        if (!stale) setGot({ id, blob: null, url: null, err: shownError(e) });
      },
    );
    return () => {
      stale = true;
      if (url) URL.revokeObjectURL(url);
    };
    // A file's id is all there is to it: what it holds never changes.
  }, [meId, n, id]);
  return got?.id === id ? got : { blob: null, url: null, err: null };
}

function Picture({ n, meId, f }: { n: number; meId: string | undefined; f: ResultFile }) {
  const { url, err } = useFile(meId, n, f);
  if (err) return <span className="meta">{f.name}</span>;
  return url ? <img src={url} alt={f.name} /> : <span className="picture-wait" />;
}

const size = (bytes: number) => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`);
const FILE_ICON: Record<FileKind, IconName> = { page: "doc", image: "image", video: "video", pdf: "doc", text: "list" };

const caption = (f: ResultFile) => f.name.replace(/\.[a-z0-9]+$/i, "");

/** A file that isn't a picture, by name: what it is, and how big. */
function FileName({ f }: { f: ResultFile }) {
  return (
    <>
      <Icon name={FILE_ICON[fileKind(f.type)]} />
      <span>{f.name}</span>
      {f.stored && <small>{size(f.bytes)}</small>}
    </>
  );
}

/** Files, small; a click opens that one. */
export function Files({ n, meId, files, onOpen }: { n: number; meId: string | undefined; files: ResultFile[] | undefined; onOpen: (f: ResultFile) => void }) {
  if (!files?.length) return null;
  return (
    <div className="thumbs">
      {files.map((f) => (
        <button
          key={f.id}
          className={fileKind(f.type) === "image" ? "thumb" : "thumb named"}
          aria-label={t("Open {name}", { name: f.name })}
          data-tip={f.name}
          onClick={() => onOpen(f)}
        >
          {fileKind(f.type) === "image" ? <Picture n={n} meId={meId} f={f} /> : <FileName f={f} />}
        </button>
      ))}
    </div>
  );
}

/** What the question is about, large enough to answer it from here; a click opens that one. */
export function Shown({ n, meId, files, onOpen }: { n: number; meId: string | undefined; files: ResultFile[]; onOpen: (f: ResultFile) => void }) {
  return (
    <div className={files.length > 1 ? "shown several" : "shown"}>
      {files.map((f) => (
        <figure key={f.id}>
          {fileKind(f.type) === "video" ? (
            <Video n={n} meId={meId} f={f} />
          ) : (
            <button aria-label={t("Open {name}", { name: f.name })} onClick={() => onOpen(f)}>
              <Picture n={n} meId={meId} f={f} />
            </button>
          )}
          {files.length > 1 && <figcaption className="meta">{caption(f)}</figcaption>}
        </figure>
      ))}
    </div>
  );
}

function Waiting({ err, f }: { err: string | null; f: ResultFile }) {
  return (
    <div className="preview wait">
      {err ? <p className="error">{err}</p> : <p className="meta">{f.stored ? t("Loading {size}…", { size: size(f.bytes) }) : t("Loading…")}</p>}
    </div>
  );
}

function Video({ n, meId, f }: { n: number; meId: string | undefined; f: ResultFile }) {
  const { url, err } = useFile(meId, n, f);
  if (!url) return <Waiting err={err} f={f} />;
  return <video src={url} controls playsInline aria-label={f.name} />;
}

/** A PDF, every page drawn to the width there is (pdf.ts): the same on a phone as on a desktop. */
function Pdf({ n, meId, f }: { n: number; meId: string | undefined; f: ResultFile }) {
  const { blob, err } = useFile(meId, n, f);
  const [doc, setDoc] = useState<{ pdf: PDFDocumentProxy; ratio: number } | null>(null);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    if (!blob) return;
    let stale = false;
    let opened: PDFDocumentProxy | null = null;
    setBroken(false);
    blob
      .arrayBuffer()
      .then(openPdf)
      .then(async (pdf) => {
        opened = pdf;
        if (stale) return;
        const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
        if (!stale) setDoc({ pdf, ratio: first.height / first.width });
      })
      .catch(() => !stale && setBroken(true));
    return () => {
      stale = true;
      setDoc(null);
      void opened?.loadingTask.destroy();
    };
  }, [blob]);
  if (broken) return <Waiting err={t("This PDF can't be opened.")} f={f} />;
  if (!doc) return <Waiting err={err} f={f} />;
  return <PdfPages pdf={doc.pdf} ratio={doc.ratio} name={f.name} />;
}

function PdfPages({ pdf, ratio, name }: { pdf: PDFDocumentProxy; ratio: number; name: string }) {
  const scroller = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = column.current!;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const count = Math.min(pdf.numPages, MAX_PAGES);
  return (
    <div className="pdf" ref={scroller} role="document" aria-label={name}>
      <div className="pdf-pages" ref={column}>
        {Array.from({ length: count }, (_, at) => (
          <PdfPage key={at} pdf={pdf} at={at} width={width} ratio={ratio} scroller={scroller} />
        ))}
        {pdf.numPages > count && <p className="meta">{t("The first {count} of {total} pages.", { count, total: pdf.numPages })}</p>}
      </div>
    </div>
  );
}

/** One page, drawn when it comes near the screen and again when the width changes; its text can be selected. */
function PdfPage({
  pdf,
  at,
  width,
  ratio,
  scroller,
}: {
  pdf: PDFDocumentProxy;
  at: number;
  width: number;
  ratio: number;
  scroller: RefObject<HTMLDivElement | null>;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(at < 2);
  const [shape, setShape] = useState<{ ratio: number; scale: number } | null>(null);
  useEffect(() => {
    if (near) return;
    const seen = new IntersectionObserver(([e]) => e?.isIntersecting && setNear(true), { root: scroller.current, rootMargin: "100% 0px" });
    seen.observe(holder.current!);
    return () => seen.disconnect();
  }, [near, scroller]);
  useEffect(() => {
    if (!near || width <= 0) return;
    let stale = false;
    let task: ReturnType<PDFPageProxy["render"]> | null = null;
    let layer: { cancel: () => void } | null = null;
    void (async () => {
      const [{ pdfjs: lib }, page] = await Promise.all([pdfjs(), pdf.getPage(at + 1)]);
      if (stale) return;
      const scale = width / page.getViewport({ scale: 1 }).width;
      const viewport = page.getViewport({ scale });
      const ratio = pixelRatio(viewport.width, viewport.height, window.devicePixelRatio || 1);
      // A new canvas each time, put in place once it's drawn: the old one stays until then.
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width * ratio);
      canvas.height = Math.floor(viewport.height * ratio);
      task = page.render({ canvas, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] });
      await task.promise;
      if (stale) return;
      paper.current!.replaceChildren(canvas);
      setShape({ ratio: viewport.height / viewport.width, scale });
      text.current!.replaceChildren();
      const words = new lib.TextLayer({ textContentSource: page.streamTextContent(), container: text.current!, viewport });
      layer = words;
      await words.render();
    })().catch(() => {}); // a draw that stops is the next one starting, or the PDF closing
    return () => {
      stale = true;
      task?.cancel();
      layer?.cancel();
    };
  }, [near, width, pdf, at]);
  return (
    <div ref={holder} className="pdf-page" style={{ "--ratio": shape?.ratio ?? ratio, "--total-scale-factor": shape?.scale ?? 1 } as CSSProperties}>
      <div ref={paper} className="pdf-paper" />
      <div ref={text} className="textLayer" />
    </div>
  );
}

const MAX_ROWS = 500;

/** Rows and cells of a CSV: quotes may hold commas, lines and doubled quotes. */
export function csvRows(text: string): string[][] {
  const rows: string[][] = [[]];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length && rows.length <= MAX_ROWS + 1; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') (cell += c), i++;
      else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === "," || c === "\n") {
      rows.at(-1)!.push(cell.replace(/\r$/, ""));
      cell = "";
      if (c === "\n") rows.push([]);
    } else cell += c;
  }
  rows.at(-1)!.push(cell);
  return rows.filter((r) => r.length > 1 || r[0]);
}

function Text({ n, meId, f }: { n: number; meId: string | undefined; f: ResultFile }) {
  const { blob, err } = useFile(meId, n, f);
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    setText(null);
    void blob?.text().then((s) => !stale && setText(s));
    return () => {
      stale = true;
    };
  }, [blob]);
  if (text === null) return <Waiting err={err} f={f} />;
  if (f.type !== "csv")
    return (
      <div className="reader whole">
        <div className="md">
          <pre>
            <code>{text}</code>
          </pre>
        </div>
      </div>
    );
  const rows = csvRows(text);
  const [head, ...body] = rows;
  return (
    <div className="reader whole">
      <div className="md md-table">
        <table>
          <thead>
            <tr>
              {head?.map((c, i) => (
                <th key={i}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.slice(0, MAX_ROWS).map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j}>{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {body.length > MAX_ROWS && <p className="meta">{t("The first {n} rows.", { n: MAX_ROWS })}</p>}
    </div>
  );
}

/** One file by itself, over the page; ← and → go through the rest. */
export function FilePreview({
  n,
  meId,
  files,
  first,
  foot,
  onClose,
}: {
  n: number;
  meId: string | undefined;
  files: ResultFile[];
  first: ResultFile;
  foot?: ReactNode;
  onClose: () => void;
}) {
  const [id, setId] = useState(first.id);
  /** Pictures fit the window; pressed, they show at their own size. */
  const [whole, setWhole] = useState(true);
  const at = Math.max(
    0,
    files.findIndex((f) => f.id === id),
  );
  const f = files[at] ?? first;
  const kind = fileKind(f.type);
  useEffect(() => setWhole(true), [f.id]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const to = e.key === "ArrowRight" ? at + 1 : e.key === "ArrowLeft" ? at - 1 : -1;
      if (!files[to] || (e.target as Element).closest?.("input, textarea, video")) return;
      e.preventDefault();
      setId(files[to].id);
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [files, at]);
  const step = (by: 1 | -1) => files[at + by] && setId(files[at + by]!.id);
  return (
    <Sheet
      label={f.name}
      title={f.name}
      icon={FILE_ICON[kind]}
      wide
      foot={foot}
      onClose={onClose}
      actions={
        files.length > 1 && (
          <>
            <span className="meta">{t("{at} of {total}", { at: at + 1, total: files.length })}</span>
            <button className="ib sm" aria-label={t("Previous (←)")} data-tip={t("Previous")} data-keys="←" disabled={at === 0} onClick={() => step(-1)}>
              <Icon name="chevron-left" size={14} />
            </button>
            <button className="ib sm" aria-label={t("Next (→)")} data-tip={t("Next")} data-keys="→" disabled={at === files.length - 1} onClick={() => step(1)}>
              <Icon name="chevron-right" size={14} />
            </button>
          </>
        )
      }
    >
      {kind === "page" ? (
        <Page n={n} meId={meId} f={f} onClose={onClose} />
      ) : kind === "video" ? (
        <div className="preview still" key={f.id}>
          <Video n={n} meId={meId} f={f} />
        </div>
      ) : kind === "pdf" ? (
        <Pdf n={n} meId={meId} f={f} key={f.id} />
      ) : kind === "text" ? (
        <Text n={n} meId={meId} f={f} key={f.id} />
      ) : (
        <button
          className={whole ? "preview" : "preview full"}
          aria-label={whole ? t("Show at full size") : t("Fit the window")}
          onClick={() => setWhole((v) => !v)}
        >
          <Picture n={n} meId={meId} f={f} />
        </button>
      )}
    </Sheet>
  );
}

/** The laid-out version, on paper of its own: it can't run, load or lead anywhere (page.ts). */
function Page({ n, meId, f, onClose }: { n: number; meId: string | undefined; f: ResultFile; onClose: () => void }) {
  const { blob, err } = useFile(meId, n, f);
  const [doc, setDoc] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    setDoc(null);
    void blob?.text().then((s) => !stale && setDoc(safePage(s)));
    return () => {
      stale = true;
    };
  }, [blob]);
  if (!doc) return <div className="reader">{err ? <p className="error">{err}</p> : <p className="meta">{t("Loading…")}</p>}</div>;
  return (
    <iframe
      className="result-page"
      aria-label={f.name}
      // Same origin without scripts: only so Esc still closes the sheet while the page has the focus.
      sandbox="allow-same-origin"
      srcDoc={doc}
      onLoad={(e) => e.currentTarget.contentDocument?.addEventListener("keydown", (k) => k.key === "Escape" && onClose())}
    />
  );
}

/** What the work produced, whole: it scrolls in the card it's on. */
export function ResultBody({ n, meId, r }: { n: number; meId: string | undefined; r: Result }) {
  const { text } = useText(meId, n, r.rev);
  return <Markdown text={text?.body ?? r.excerpt} />;
}

/** Text in a card that scrolls by itself, so what's under it stays in reach. */
export function ReadBox({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="read-box" role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  );
}

/** Reads a long result at the size of the window. */
export function ReadButton({ r, onRead }: { r: Result; onRead: () => void }) {
  if (!isCut(r)) return null;
  return (
    <button className="ib sm" aria-label={t("Read in a larger window")} data-tip={t("Larger")} onClick={onRead}>
      <Icon name="expand" size={14} />
    </button>
  );
}

/** Marks a result that's older than what the person last asked to have changed. */
export function BeforeSentBack() {
  return <span className="tag before">{t("Before it was sent back")}</span>;
}

export function ResultCard({
  n,
  meId,
  r,
  before,
  onRead,
  onOpen,
}: {
  n: number;
  meId: string | undefined;
  r: Result;
  before: boolean;
  onRead: () => void;
  onOpen: (f: ResultFile) => void;
}) {
  return (
    <section className="card result" aria-label={t("Result")}>
      <header className="changes-head">
        <Icon name="doc" size={14} />
        <b>{t("Result")}</b>
        {before && <BeforeSentBack />}
        <div className="grow" />
        <span className="meta">{rich("{name}, {time}", { name: withModel(r.by.name, r.model), time: <Time iso={r.at} /> })}</span>
        <ReadButton r={r} onRead={onRead} />
      </header>
      <ReadBox label={t("Result")}>
        <ResultBody n={n} meId={meId} r={r} />
      </ReadBox>
      <Files n={n} meId={meId} files={r.files} onOpen={onOpen} />
    </section>
  );
}

/** One version of a result in full, over the record, the others a step away; its files open by themselves. */
export function ResultReader({
  n,
  meId,
  title,
  rev,
  latest,
  foot,
  before,
  onVersion,
  onOpen,
  onClose,
}: {
  n: number;
  meId: string | undefined;
  title: string;
  rev: number;
  latest: number;
  foot?: ReactNode;
  /** This version is from before the record was last sent back. */
  before: (at: string) => boolean;
  onVersion: (rev: number) => void;
  onOpen: (f: ResultFile, files: ResultFile[]) => void;
  onClose: () => void;
}) {
  const { text, err } = useText(meId, n, rev);
  return (
    <Sheet label={t("Result")} title={title} icon="doc" onClose={onClose} foot={foot} actions={<VersionSwitch rev={rev} latest={latest} onGo={onVersion} />}>
      <div className="reader">
        {text && (
          <>
            <p className="meta">
              {rich("{name}, {time}", { name: withModel(text.by.name, text.model), time: <Time iso={text.at} /> })} {before(text.at) && <BeforeSentBack />}
            </p>
            <Markdown text={text.body} />
            <Files n={n} meId={meId} files={text.files} onOpen={(f) => onOpen(f, text.files)} />
          </>
        )}
        {err && <p className="error">{err}</p>}
        {!text && !err && <p className="meta">{t("Loading…")}</p>}
      </div>
    </Sheet>
  );
}
