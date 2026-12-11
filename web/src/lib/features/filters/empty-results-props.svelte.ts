// Props a test can change after mounting: $state only compiles in a .svelte.ts.
export function reactiveProps<T extends object>(props: T): T {
  const state = $state(props);
  return state;
}
