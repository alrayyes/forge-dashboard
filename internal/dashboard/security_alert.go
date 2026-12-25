package dashboard

import (
	"context"
	"time"
)

// SecurityAlertKind is which list an alert belongs to.
type SecurityAlertKind string

const (
	// SecurityAlertDependency is a dependency alert, found by comparing reads.
	SecurityAlertDependency SecurityAlertKind = ""
	// SecurityAlertSecret is a secret scanning alert. The kind says only that,
	// never which sort of secret.
	SecurityAlertSecret SecurityAlertKind = "secret"
	// SecurityAlertCodeScanning is a code scanning alert.
	SecurityAlertCodeScanning SecurityAlertKind = "codeScanning"
)

// OpenedAlert is a delivery saying an alert that is read live, never kept in a
// snapshot, was just opened. It has a kind and the forge's number and no field
// for anything the alert says.
type OpenedAlert struct {
	Kind   SecurityAlertKind
	Number int
}

// SecurityAlert is security alerts newly opened on one repository (#8043,
// #8595). It names where and how bad, never what the alert is about: the push
// service shows it on a lock screen.
type SecurityAlert struct {
	At    time.Time
	Forge Forge
	Repo  string
	// New is how many alerts opened, at least one.
	New int
	// Severity is the worst of the new alerts, empty when the read can't say:
	// a repository's row holds only the worst of all that are open.
	Severity AdvisorySeverity
	Kind     SecurityAlertKind
	// Number is the forge's number of the one alert a delivery opened, so the
	// same one delivered again is known. It is 0 for dependency alerts.
	Number int
}

// SecurityAlertRecorder is where new security alerts are handed. It must not
// block.
type SecurityAlertRecorder interface {
	RecordSecurityAlert(ctx context.Context, a SecurityAlert)
}

// WithSecurityAlertRecorder makes the aggregator hand r each repository a read
// finds with alerts that were not open on the read before. Without it, nothing
// is recorded.
func WithSecurityAlertRecorder(r SecurityAlertRecorder) AggregatorOption {
	return func(a *Aggregator) { a.securityAlerts = r }
}

// securityAlertsBetween is the repositories whose open alerts, going from before
// to after, include one that was not open. Only a repository whose answer was
// known and whole on both sides counts: the first read after a start has no
// earlier row, a row that could not be read is not a row with none, and a count
// of only some dependencies rises when a lock file lists more of them.
func securityAlertsBetween(before, after Snapshot, at time.Time) []SecurityAlert {
	var out []SecurityAlert
	for _, now := range after.MainBranches {
		was := mainRowOf(before.MainBranches, repoKey{now.Forge, now.FullName})
		if was == nil || !comparableAdvisories(was.Advisories, now.Advisories) {
			continue
		}
		worse := now.Advisories.Highest.Rank() > was.Advisories.Highest.Rank()
		grew := now.Advisories.Count > was.Advisories.Count
		if !worse && !grew {
			continue
		}
		alert := SecurityAlert{At: at, Forge: now.Forge, Repo: now.FullName, New: max(now.Advisories.Count-was.Advisories.Count, 1)}
		// The worst open is among the new ones only when it got worse: a new
		// alert no worse than it hides behind it.
		if worse {
			alert.Severity = now.Advisories.Highest
		}
		out = append(out, alert)
	}

	return out
}

// recordOpenedAlert hands the recorder the alert a delivery says was opened.
// These alerts are read live, so no comparison of reads would ever find one.
func (a *Aggregator) recordOpenedAlert(c RepoChange) {
	if a.securityAlerts == nil || c.Opened == nil {
		return
	}
	a.securityAlerts.RecordSecurityAlert(context.Background(), SecurityAlert{
		At: a.now(), Forge: c.Forge, Repo: c.Repo, New: 1, Kind: c.Opened.Kind, Number: c.Opened.Number,
	})
}

// comparableAdvisories says two answers can be set against each other.
func comparableAdvisories(before, after *Advisories) bool {
	return before != nil && after != nil &&
		before.State == AdvisoriesKnown && after.State == AdvisoriesKnown &&
		before.Partial == after.Partial
}

// noteSecurityAlerts puts into news the alerts that going from before to after
// opened. It runs under a.mu and says nothing: sayBranchStatus does, once the
// lock is released.
func (a *Aggregator) noteSecurityAlerts(news *branchStatusNews, before, after Snapshot, at time.Time) {
	if a.securityAlerts == nil {
		return
	}
	news.alerts = securityAlertsBetween(before, after, at)
}
