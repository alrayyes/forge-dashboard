package dashboard

import (
	"context"
	"errors"
	"maps"
	"strings"
	"time"
)

// HookOperation is what the hook pass was doing when it failed.
type HookOperation string

// The things the pass does to a repository's hook.
const (
	HookCreate        HookOperation = "create"
	HookUpgrade       HookOperation = "upgrade"
	HookRewriteSecret HookOperation = "rewrite_secret"
)

// HookOutcome is what a failure of the hook pass came to.
type HookOutcome string

// The ways the pass fails.
const (
	// HookUnavailable is a forge that was rate limited, unreachable or
	// failing on its side, so the pass tries again later.
	HookUnavailable HookOutcome = "unavailable"
	// HookRefused is the forge saying no.
	HookRefused HookOutcome = "refused"
	// HookFailed is a failure with no answer from the forge to blame.
	HookFailed HookOutcome = "failed"
)

// HookFailure is one repository's hook the server couldn't create or bring up
// to date. It holds nothing of the error's text, which can name an address or
// a token.
type HookFailure struct {
	At        time.Time
	Forge     Forge
	Repo      string
	Operation HookOperation
	Outcome   HookOutcome
	ErrorKind ForgeErrorKind
	// UpstreamStatus is ClientError's, zero unless the forge itself failed.
	UpstreamStatus int
}

// HookFailureRecorder is where the hook pass hands each failure. It must not
// block.
type HookFailureRecorder interface {
	RecordHookFailure(ctx context.Context, f HookFailure)
}

// WithHookFailureRecorder makes the aggregator hand r every webhook it
// couldn't create or bring up to date (#6741). Without it, nothing is
// recorded.
func WithHookFailureRecorder(r HookFailureRecorder) AggregatorOption {
	return func(a *Aggregator) { a.hookFailures = r }
}

// forgeUnavailable reports whether err says the forge couldn't be asked right
// now, rather than answering about the repository.
func forgeUnavailable(err *ClientError) bool {
	return err.Kind == ForgeErrorRateLimited || err.Kind == ForgeErrorUnreachable || err.Kind == ForgeErrorUpstream
}

// recordFailure hands job's failure to the recorder, if there is one. A call
// cut off by the server stopping is left out: its outcome is unknown.
func (cfg *webhookUpgradeConfig) recordFailure(ctx context.Context, forge Forge, job repoJob, err error) {
	if cfg.failures == nil || errors.Is(err, context.Canceled) || ctx.Err() != nil {
		return
	}
	f := HookFailure{Forge: forge, Repo: job.fullName, Operation: job.operation, Outcome: HookFailed}
	if clientErr, ok := errors.AsType[*ClientError](err); ok {
		f.Outcome, f.ErrorKind, f.UpstreamStatus = HookRefused, clientErr.Kind, clientErr.UpstreamStatus
		if forgeUnavailable(clientErr) {
			f.Outcome = HookUnavailable
		}
	}
	at, fresh := cfg.state.noteFailure(f)
	if !fresh {
		return
	}
	f.At = at
	cfg.failures.RecordHookFailure(ctx, f)
}

// failureKey names one way a repository's hook job fails. The repository goes
// last, as keyIsOf expects.
func failureKey(f HookFailure) string {
	return strings.Join([]string{string(f.Operation), string(f.Outcome), string(f.ErrorKind), string(f.Forge), f.Repo}, "|")
}

// noteFailure says whether f is news: the same failure wasn't recorded within
// the retry wait. An unavailable forge is asked again on every refresh, and one
// event in that time says as much as all of them.
func (w *WebhookUpgrades) noteFailure(f HookFailure) (time.Time, bool) {
	w.mu.Lock()
	defer w.mu.Unlock()
	now, key := w.now(), failureKey(f)
	if last, ok := w.reported[key]; ok && now.Sub(last) < w.retryAfter {
		return now, false
	}
	w.reported[key] = now

	return now, true
}

// forgetFailures makes every failure of job news again, after a success.
func (w *WebhookUpgrades) forgetFailures(forge Forge, job repoJob) {
	w.mu.Lock()
	defer w.mu.Unlock()
	prefix, suffix := string(job.operation)+"|", "|"+string(forge)+"|"+job.fullName
	maps.DeleteFunc(w.reported, func(key string, _ time.Time) bool {
		return strings.HasPrefix(key, prefix) && strings.HasSuffix(key, suffix)
	})
}
