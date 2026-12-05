// The body a mocked GET /api/v1/main-branches answers with, with the fields
// api/openapi.yaml requires (MainBranches) filled in one place. `forges` is
// every forge's health; a spec that is not about forge health sends none, and
// what a spec states wins.
export const mainBranchesBody = <T extends object>(over: T) => ({
  forges: [],
  ...over,
});
