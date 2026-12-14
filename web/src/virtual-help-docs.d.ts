// The listed docs' Markdown by slug, one module each, made by vite.config.ts
// (#6852).
declare module 'virtual:help-docs' {
  const sources: Record<string, () => Promise<{ default: string }>>;
  export default sources;
}
