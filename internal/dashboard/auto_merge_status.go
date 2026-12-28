package dashboard

import (
	"maps"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// AutoMergeState is whether an armed pull request's auto-merge will clear by
// itself. Matches components.schemas.AutoMergeStatus.state.
type AutoMergeState string

// The states of an armed pull request.
const (
	AutoMergeWaiting AutoMergeState = "waiting"
	AutoMergeStopped AutoMergeState = "stopped"
)

// ActionForgeHasNotMerged says the forge holds the merge, checks passed and it has
// not run it in time. Only AutoMergeStatus carries it, never a refusal, so it
// stays out of action_refusal.go's list, which is ActionError.code's.
const ActionForgeHasNotMerged ActionCode = "forge_has_not_merged"

// AutoMergeStatus says in words where an armed pull request stands. Matches
// components.schemas.AutoMergeStatus.
type AutoMergeStatus struct {
	State   AutoMergeState `json:"state"`
	Code    ActionCode     `json:"code,omitempty"`
	Message string         `json:"message"`
	// Notice is the reason as a row's box, where a stop has short words.
	Notice *Notice `json:"notice,omitempty"`
}

// AutoMergeFailure is the refusal of the last merge tried on a pull request.
// It speaks for that version of the pull request only: once UpdatedAt moves,
// the pass tries again and the old refusal no longer applies.
type AutoMergeFailure struct {
	UpdatedAt time.Time
	Refusal   ActionRefusal
}

// AutoMerged is a pull request this app merged for its user, kept briefly so
// the page can say so after the pull request has left the board.
type AutoMerged struct {
	Forge  Forge
	Repo   string
	Number int
	At     time.Time
}

// AutoMergeReport is what the pass knows that the snapshot doesn't: why each
// armed pull request's last merge was refused, keyed "forge/owner/repo#number",
// and what it merged in the last few minutes, newest first.
type AutoMergeReport struct {
	Failures map[string]AutoMergeFailure
	Merged   []AutoMerged
	// Cancelled holds the armed auto-merges this app took back off because the
	// pull request went empty, keyed like Failures, for the last few minutes
	// (#1375). The row says why the auto-merge is gone.
	Cancelled map[string]AutoMergeCancelled
	// Overdue holds the pull requests whose forge holds the merge and has not
	// run it in time, keyed like Failures.
	Overdue map[string]bool
}

// AutoMergeCancelled is an armed auto-merge this app cancelled, and why.
type AutoMergeCancelled struct {
	At      time.Time
	Refusal ActionRefusal
}

// autoMergedKeep is how long a merge stays in the report.
const autoMergedKeep = 10 * time.Minute

// autoMergeCI is pr's CI as auto-merge reads it. A job waiting on a deployment
// review reads as failing for the row's pill, but to auto-merge it is a check
// that hasn't finished.
func autoMergeCI(pr PullRequest) CIStatus {
	if pr.CI == CIFailure && pr.FailingOnlyForApproval && pr.DeploymentWaitOnly {
		return CIPending
	}

	return pr.CI
}

// AutoMergeStatusOf explains an armed pull request. Its sentences say "the
// forge", never a forge's name: the page words that with the forge's label
// (#4072). A refusal of the current version outranks what the fields say,
// since it is what actually happened when the merge was tried. A rate limit
// only waits.
func AutoMergeStatusOf(pr PullRequest, failure *AutoMergeFailure) AutoMergeStatus {
	status := func(state AutoMergeState, code ActionCode, message string) AutoMergeStatus {
		return AutoMergeStatus{State: state, Code: code, Message: message}
	}

	if failure != nil && failure.UpdatedAt.Equal(pr.UpdatedAt) {
		if failure.Refusal.Code == ActionRateLimited {
			return status(AutoMergeWaiting, ActionRateLimited, "Auto-merge is waiting: "+lowerFirst(failure.Refusal.Message))
		}

		stopped := status(AutoMergeStopped, failure.Refusal.Code, "Auto-merge stopped: "+lowerFirst(failure.Refusal.Message))
		stopped.Notice = stopNotice(failure.Refusal.Code, failure.Refusal.Message)

		return stopped
	}

	ci := autoMergeCI(pr)

	switch {
	case pr.MergeStatus == MergeConflicting:
		return status(AutoMergeStopped, ActionConflict, "Auto-merge stopped: merge conflict. Resolve it on the forge and it carries on.")
	case ci == CIFailure && pr.FailingOnlyForApproval:
		return status(AutoMergeWaiting, ActionBlockedByProtection, "Auto-merge is waiting for workflow approval. Approve the runs on the forge and it carries on.")
	case ci == CIFailure:
		return status(AutoMergeStopped, ActionChecksFailing, "Auto-merge stopped: a check failed.")
	case pr.Empty:
		empty := status(AutoMergeStopped, ActionAlreadyUpToDate, "Auto-merge stopped: nothing left to merge.")
		empty.Notice = nothingToMergeNotice()

		return empty
	case pr.Draft:
		return status(AutoMergeWaiting, ActionNotMergeable, "Auto-merge is waiting for the draft to be marked ready.")
	case pr.StackedOn != nil:
		return status(AutoMergeWaiting, ActionStacked, "Auto-merge is waiting for the pull request it is stacked on to merge.")
	case heldForBranchUpdate(pr):
		// The forge won't merge a behind branch here, and doesn't update it
		// itself, so it waits until someone does (#3428). Without the rule a
		// behind branch merges as soon as checks pass, so it isn't blamed.
		return status(AutoMergeWaiting, ActionBehind, "Auto-merge is waiting for the branch to be updated.")
	case waitingOnChecks(ci) != "":
		return status(AutoMergeWaiting, ActionChecksPending, waitingOnChecks(ci))
	case pr.MergeStatus != MergeMergeable:
		return status(AutoMergeWaiting, ActionNotMergeable, "Auto-merge is waiting for the forge to say it can merge.")
	}

	return status(AutoMergeWaiting, "", "Checks passed.")
}

// AutoMergeOverdueStatusOf explains a merge the forge holds and has not run
// though nothing is left to wait for. The reason is what blocks Merge, when
// something does.
func AutoMergeOverdueStatusOf(pr PullRequest) AutoMergeStatus {
	reason := "the forge hasn't merged it"
	if blocked := mergeAvailability(pr).Blocked; blocked != nil {
		reason = lowerFirst(blocked.Message)
	}

	return AutoMergeStatus{
		State:   AutoMergeStopped,
		Code:    ActionForgeHasNotMerged,
		Message: "Auto-merge hasn't happened: checks passed, but " + reason + ".",
		Notice:  overdueNotice(pr),
	}
}

// CancelledAutoMergeStatus explains an auto-merge this app just took off.
func CancelledAutoMergeStatus(refusal ActionRefusal) AutoMergeStatus {
	notice := stopNotice(refusal.Code, refusal.Message)
	if refusal.Code == ActionAlreadyUpToDate {
		notice = &Notice{Level: NoticeWarning, Title: "Auto-merge was cancelled", Line: "Nothing left to merge"}
	}

	return AutoMergeStatus{State: AutoMergeStopped, Code: refusal.Code, Message: refusal.Message, Notice: notice}
}

// heldForBranchUpdate is true when the base branch needs a pull request to be
// current and this one is behind. An unknown rule is not a yes.
func heldForBranchUpdate(pr PullRequest) bool {
	return pr.Behind && pr.BaseRequiresUpToDate != nil && *pr.BaseRequiresUpToDate
}

// waitingOnChecks says what an armed pull request with no passing run is
// waiting for, or "" when checks aren't what it waits on.
func waitingOnChecks(ci CIStatus) string {
	switch ci {
	case CICancelled:
		return "Auto-merge is waiting: the only run left was cancelled. It carries on once a run passes."
	case CIPending:
		return "Auto-merge is waiting for checks to finish."
	case CINone:
		return "Auto-merge is waiting for a check to report and pass."
	default:
		return ""
	}
}

// properNouns are the names a refusal can start with that are capitalised like
// ordinary words. GitHub, GitLab and acronyms show it by a later capital.
var properNouns = []string{"Codeberg", "Dependabot", "Forgejo", "Gitea", "Renovate"}

// lowerFirst lowercases the first letter of s so it can follow a colon, unless
// its first word is a name or an acronym.
func lowerFirst(s string) string {
	first, size := utf8.DecodeRuneInString(s)
	word := s
	if end := strings.IndexFunc(s, func(r rune) bool { return !unicode.IsLetter(r) }); end >= 0 {
		word = s[:end]
	}

	if size == 0 || slices.Contains(properNouns, word) || strings.IndexFunc(word[min(size, len(word)):], unicode.IsUpper) >= 0 {
		return s
	}

	return string(unicode.ToLower(first)) + s[size:]
}

// AutoMergeReport returns a copy of what the pass knows, with merges older
// than ten minutes left out.
func (a *Aggregator) AutoMergeReport() AutoMergeReport {
	cfg := a.autoMerge
	if cfg == nil {
		return AutoMergeReport{Overdue: a.scheduled.overdue()}
	}

	cfg.mu.Lock()
	defer cfg.mu.Unlock()

	report := AutoMergeReport{
		Failures:  make(map[string]AutoMergeFailure, len(cfg.failures)),
		Cancelled: make(map[string]AutoMergeCancelled, len(cfg.cancelled)),
		Overdue:   a.scheduled.overdue(),
	}
	maps.Copy(report.Failures, cfg.failures)
	for key, c := range cfg.cancelled {
		if a.now().Sub(c.At) < autoMergedKeep {
			report.Cancelled[key] = c
		}
	}
	for _, m := range cfg.merged {
		if a.now().Sub(m.At) < autoMergedKeep {
			report.Merged = append(report.Merged, m)
		}
	}

	return report
}

// AutoMergeReport delegates to the Aggregator; empty when none is running.
func (s *Service) AutoMergeReport() AutoMergeReport {
	agg := s.aggregator()
	if agg == nil {
		return AutoMergeReport{}
	}

	return agg.AutoMergeReport()
}

// mergeRefusal explains a refused merge. A "not allowed" from a forge
// comes with the same status as an unmergeable pull request, so the
// text decides.
func mergeRefusal(err error) ActionRefusal {
	if strings.Contains(strings.ToLower(err.Error()), "not allowed to merge") {
		return ActionRefusal{Code: ActionPermission, Message: "The forge doesn't let your connection merge this pull request. Check its permissions in Settings."}
	}

	return ClassifyActionRefusal(err, nil)
}
