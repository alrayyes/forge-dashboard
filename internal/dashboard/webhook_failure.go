package dashboard

import (
	"context"
	"errors"
	"maps"
	"strings"
	"time"
)

// HookOperation is what the server was doing with a hook, or for the hook
// pass, when it failed.
type HookOperation string

// The things done to a repository's hook.
const (
	HookCreate        HookOperation = "create"
	HookUpgrade       HookOperation = "upgrade"
	HookRewriteSecret HookOperation = "rewrite_secret"
	// HookVerify is a refresh asking whether the repository has the hook.
	HookVerify HookOperation = "check"
)

// What the hook pass does with the server's own storage. A failure of one
// names no forge and no repository.
const (
	HookLoadCredentials  HookOperation = "load_credentials"
	HookReadSecretRecord HookOperation = "read_secret_record"
	HookSaveSecretRecord HookOperation = "save_secret_record"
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

// HookFailure is one repository's hook the server couldn't check, create or
// bring up to date, or storage the hook pass couldn't use. It holds nothing of the error's text, which can name an address or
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

// HookFailureRecorder is where each hook failure is handed. It must not block.
type HookFailureRecorder interface {
	RecordHookFailure(ctx context.Context, f HookFailure)
}

// WithHookFailureRecorder makes the aggregator hand r every webhook it
// couldn't check, create or bring up to date, and every storage failure of the
// hook pass (#6741). Without it, nothing is recorded.
func WithHookFailureRecorder(r HookFailureRecorder) AggregatorOption {
	return func(a *Aggregator) { a.hookFailures = r }
}

// forgeUnavailable reports whether err says the forge couldn't be asked right
// now, rather than answering about the repository. A sign-in that has to be
// renewed is one way it couldn't: nothing was sent.
func forgeUnavailable(err *ClientError) bool {
	return err.Kind == ForgeErrorRateLimited || err.Kind == ForgeErrorUnreachable || err.Kind == ForgeErrorUpstream ||
		err.Kind == ForgeErrorSigninExpired
}

// recordFailure hands job's failure to the recorder, if there is one.
func (cfg *webhookUpgradeConfig) recordFailure(ctx context.Context, forge Forge, job repoJob, err error) {
	recordHookFailure(ctx, cfg.failures, cfg.state, HookFailure{Forge: forge, Repo: job.fullName, Operation: job.operation}, err)
}

// noteStorage records how one use of the server's storage by the pass went.
func (cfg *webhookUpgradeConfig) noteStorage(operation HookOperation, err error) {
	if err == nil {
		cfg.state.forgetFailures(operation, "", "")

		return
	}
	recordHookFailure(cfg.ctx, cfg.failures, cfg.state, HookFailure{Operation: operation}, err)
}

// recordHookFailure hands f, with what err says about it, to r if there is one
// and state says it is news. A call cut off by the server stopping is left out:
// its outcome is unknown.
func recordHookFailure(ctx context.Context, r HookFailureRecorder, state *WebhookUpgrades, f HookFailure, err error) {
	if r == nil || errors.Is(err, context.Canceled) || ctx.Err() != nil {
		return
	}
	f.Outcome = HookFailed
	if clientErr, ok := errors.AsType[*ClientError](err); ok {
		f.Outcome, f.ErrorKind, f.UpstreamStatus = HookRefused, clientErr.Kind, clientErr.UpstreamStatus
		if forgeUnavailable(clientErr) {
			f.Outcome = HookUnavailable
		}
	}
	at, fresh := state.noteFailure(f)
	if !fresh {
		return
	}
	f.At = at
	r.RecordHookFailure(ctx, f)
}

type hookCheckReportKey struct{}

type hookCheckReport func(ctx context.Context, forge Forge, repo string, err error)

// ReportHookCheck is for a Source to say how asking whether forge's repo has
// the hook went during a refresh; a nil err is a success. It does nothing on a
// context no Aggregator is recording on.
func ReportHookCheck(ctx context.Context, forge Forge, repo string, err error) {
	if report, ok := ctx.Value(hookCheckReportKey{}).(hookCheckReport); ok {
		report(ctx, forge, repo, err)
	}
}

// reportingHookChecks makes ReportHookCheck on the returned context reach the
// recorder, if there is one. Repeats are remembered with the hook pass's, so
// they outlive this Aggregator, or on the Aggregator's own without a pass.
func (a *Aggregator) reportingHookChecks(ctx context.Context) context.Context {
	if a.hookFailures == nil {
		return ctx
	}
	state := a.hookCheckRepeats
	if cfg := a.webhookUpgrade; cfg != nil {
		state = cfg.state
	}

	return context.WithValue(ctx, hookCheckReportKey{}, hookCheckReport(func(ctx context.Context, forge Forge, repo string, err error) {
		if err == nil {
			state.forgetFailures(HookVerify, forge, repo)

			return
		}
		recordHookFailure(ctx, a.hookFailures, state, HookFailure{Forge: forge, Repo: repo, Operation: HookVerify}, err)
	}))
}

// failureKey names one way a hook operation fails. The repository goes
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

// forgetFailures makes every failure of operation on repo news again, after a
// success.
func (w *WebhookUpgrades) forgetFailures(operation HookOperation, forge Forge, repo string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	prefix, suffix := string(operation)+"|", "|"+string(forge)+"|"+repo
	maps.DeleteFunc(w.reported, func(key string, _ time.Time) bool {
		return strings.HasPrefix(key, prefix) && strings.HasSuffix(key, suffix)
	})
}
