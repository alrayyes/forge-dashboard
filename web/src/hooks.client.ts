import { recordClientError } from './lib/client-error';

// An unexpected error shows the visitor a generic message, never the thrown
// error's own text (#1175, rules/error-pages.md): that can carry a path, a
// query or a stack. The detail goes to the console for whoever has it open,
// and its message and first frame are kept for the error page's Copy, which
// the visitor chooses to press (#8173).
export function handleError({
  error,
  status,
}: {
  error: unknown;
  status?: number;
}) {
  console.error(error);
  recordClientError(error, status ?? 500);
  return { message: 'Something went wrong on our side' };
}
