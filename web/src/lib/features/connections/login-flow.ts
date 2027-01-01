import type { Schema, Unchecked } from '#lib/data/api.js';

/** An error from the auth API that keeps the HTTP status it came with. */
export class ApiError extends Error {
  readonly status: number;
  /** Seconds the server asked the client to wait, from Retry-After. */
  readonly retryAfter?: number;
  /** The server's machine-readable reason, when it sends one. */
  readonly code?: string;

  constructor(
    message: string,
    status: number,
    retryAfter?: number,
    code?: string,
  ) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
    this.code = code;
  }
}

/**
 * The error for a response that was not ok, with the server's own message
 * from `body` (or `fallback`) and the seconds in Retry-After when it sent a
 * count of them. A date in Retry-After is ignored: the server sends seconds.
 */
export function failedRequest(
  res: Response,
  fallback: string,
  body: Partial<Schema<'Error'>>,
): ApiError {
  const header = res.headers.get('Retry-After') ?? '';
  const seconds = /^\d+$/.test(header) ? Number(header) : undefined;
  return new ApiError(body.error || fallback, res.status, seconds, body.code);
}

function rateLimited(err: unknown): err is ApiError {
  return err instanceof ApiError && err.status === 429;
}

function plural(n: number, unit: string): string {
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}

function waitTime(seconds: number): string {
  return seconds >= 120
    ? plural(Math.ceil(seconds / 60), 'minute')
    : plural(seconds, 'second');
}

/** What to tell a visitor whose address the server has limited. */
export function waitMessage(err: ApiError): string {
  const seconds = err.retryAfter;
  if (seconds === undefined || seconds < 1) {
    return 'Too many sign-in attempts. Wait a moment, then try again.';
  }
  return `Too many sign-in attempts. Try again in ${waitTime(seconds)}.`;
}

/** What to tell the new owner of a reset board whose setup code failed. */
export function setupCodeFailure(err: unknown): string {
  if (rateLimited(err)) {
    const seconds = err.retryAfter;
    return seconds === undefined || seconds < 1
      ? 'Too many tries. Wait a moment, then try again.'
      : `Too many tries. Try again in ${waitTime(seconds)}.`;
  }
  if (err instanceof ApiError && err.code === 'setup_code_refused') {
    return "That code didn't work. Check it, or run the reset command again for a new one.";
  }
  return "Couldn't check the code. Try again.";
}

/**
 * The message for a registration that failed, a limited one included. The
 * browser reports a cancelled or timed-out prompt as NotAllowedError.
 */
export function registrationFailure(err: unknown): string {
  if (rateLimited(err)) return waitMessage(err);
  if (err instanceof Error && err.name === 'NotAllowedError') {
    return 'No passkey was created. Try again, or choose another way.';
  }
  return (err instanceof Error && err.message) || 'Registration failed.';
}

/** What the login page does when sign-in cannot start. */
export type LoginFailure = { action: 'register' | 'show'; message: string };

/** Where the first visit stands, as the server says it. */
export type Registration = {
  /** Nobody owns the board. */
  open: boolean;
  /** The board was reset and waits for its new owner. */
  reset: boolean;
  /** This browser still has to enter the setup code. */
  codeRequired: boolean;
  /** The forge this browser holds the board's setup for. */
  holding?: string;
  /** When another browser's hold on setup ends. */
  heldUntil?: string;
};

// The hold fields are absent unless a hold is running.
function heldFields({ holding, heldUntil }: Unchecked<'RegistrationStatus'>) {
  return {
    ...(typeof holding === 'string' ? { holding } : {}),
    ...(typeof heldUntil === 'string' ? { heldUntil } : {}),
  };
}

/**
 * Whether self-registration is open, as the server says it right now. A failed
 * request counts as closed: the answer could not be confirmed, so nothing is
 * offered on it.
 */
export async function checkRegistration(
  fetchFn: typeof fetch = fetch,
): Promise<Registration> {
  const closed = { open: false, reset: false, codeRequired: false };
  try {
    const res = await fetchFn('/api/v1/auth/registration-status', {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return closed;
    const data = (await res.json()) as Unchecked<'RegistrationStatus'>;
    return {
      open: data.open === true,
      reset: data.reset === true,
      codeRequired: data.setupCodeRequired === true,
      ...heldFields(data),
    };
  } catch {
    return closed;
  }
}

/**
 * A 404 from login/begin means no passkey is registered, which is the state an
 * operator leaves behind with reset-passkeys. Registration is open then, so the
 * page switches to it; leaving the visitor on a sign-in that cannot work is a
 * dead end. A cancelled or timed-out prompt gets a short retry line; the
 * browser gives the same error when no passkey is saved, so only a repeat
 * (`repeated`) gets the longer one, which names the reset command. Any other
 * failure is shown as it came.
 */
export function loginFailure(
  err: unknown,
  registrationOpen: boolean,
  repeated = false,
): LoginFailure {
  if (err instanceof ApiError && err.status === 404 && registrationOpen) {
    return {
      action: 'register',
      message: 'No passkey is registered yet. Create the first one.',
    };
  }
  if (err instanceof Error && err.name === 'NotAllowedError') {
    return {
      action: 'show',
      message: repeated
        ? 'This device may have no passkey saved for this site. If every passkey is lost, run forge-dashboard reset-passkeys on the server. Otherwise add a new passkey on the Account page from a device that is signed in.'
        : 'Sign-in was cancelled or timed out. Try again.',
    };
  }
  if (rateLimited(err)) {
    return { action: 'show', message: waitMessage(err) };
  }
  const message = err instanceof Error ? err.message : '';
  return { action: 'show', message: message || 'Sign-in failed.' };
}

/**
 * Keeps count of failed prompts for one login page. The browser reports a
 * cancelled prompt and a missing passkey the same way, so the second
 * NotAllowedError in a row is taken as the missing passkey. Any other
 * outcome starts the count again.
 */
export function loginFailureTracker(): (
  err: unknown,
  registrationOpen: boolean,
) => LoginFailure {
  let notAllowedBefore = false;
  return (err, registrationOpen) => {
    const notAllowed = err instanceof Error && err.name === 'NotAllowedError';
    const failure = loginFailure(
      err,
      registrationOpen,
      notAllowed && notAllowedBefore,
    );
    notAllowedBefore = notAllowed;
    return failure;
  };
}
