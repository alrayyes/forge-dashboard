// Whether the session check found a session: null until it answers. The app
// layout writes it; a public page reads it to word what it offers a visitor.
export const session = $state<{ signedIn: boolean | null }>({
  signedIn: null,
});
