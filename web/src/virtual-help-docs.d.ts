// The listed docs' Markdown by slug, one module each, made by vite.config.ts
// (#6852).
declare module 'virtual:help-search' {
  import type { SearchRecord } from '#lib/help/search.js';

  const records: SearchRecord[];
  export default records;
}

declare module 'virtual:help-docs' {
  const sources: Record<string, () => Promise<{ default: string }>>;
  export default sources;
}
