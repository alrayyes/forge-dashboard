// Props a test can change after the header is drawn, and a bound flag it can
// read back: a plain object would not tell the header anything changed.
export function reactiveProps<T extends object>(initial: T): T {
  const props = $state(initial);
  return props;
}
