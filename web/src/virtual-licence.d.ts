// The repository's LICENSE text, read at build time by vite.config.ts (#6659).
declare module 'virtual:licence' {
  const text: string;
  export default text;
}
