// What the bundler (Vite) hands a page for `import x from "file?url"`: the address the file is served at.
declare module "*?url" {
  const url: string;
  export default url;
}

// What Vite hands a page for import.meta.glob: each matching file, loaded when asked for.
interface ImportMeta {
  glob<T>(pattern: string): Record<string, () => Promise<T>>;
}
