package dashboard

import (
	"net/url"
	"strconv"
	"time"
)

// LogAvailability says whether a check's log can be read now. Matches
// components.schemas.CheckLogAvailability.
type LogAvailability string

// The answers. LogUnknown is "the server can't tell", never "unavailable".
const (
	LogIsAvailable   LogAvailability = "available"
	LogIsUnavailable LogAvailability = "unavailable"
	LogUnknown       LogAvailability = "unknown"
)

// LogSource is where a list of checks ran: what WithLog needs to say whether a
// log can be read and where a failed job's excerpt is.
type LogSource struct {
	Forge    Forge
	FullName string
}

// WithLog fills in each check's LogAvailable and ExcerptURL, so the page reads
// the answer instead of working it out from the forge's name or abilities. It
// returns a copy, so a source's own list is not changed.
func WithLog(src LogSource, checks []Check) []Check {
	if checks == nil {
		return nil
	}

	caps, known := CapabilitiesOf(src.Forge)
	out := make([]Check, len(checks))
	for i, c := range checks {
		c.LogAvailable = logAvailability(c, caps, known)
		c.ExcerptURL = excerptURL(src, c, caps, known)
		out[i] = c
	}

	return out
}

func logAvailability(c Check, caps ForgeCapabilities, known bool) LogAvailability {
	switch {
	case c.JobID == 0 || c.NotReported:
		return LogIsUnavailable
	case !known, c.State == CheckUnknown:
		return LogUnknown
	}

	switch c.State {
	case CheckRunning:
		if caps.ServesRunningLog {
			return LogIsAvailable
		}

		return LogIsUnavailable
	case CheckSuccess, CheckFailure, CheckCancelled, CheckTimedOut:
		return LogIsAvailable
	case CheckQueued, CheckSkipped, CheckAwaitingApproval:
		return LogIsUnavailable
	default:
		// A state added after this was written: say the server can't tell.
		return LogUnknown
	}
}

// excerptURL is where to read a failed job's excerpt, set only where the
// check list doesn't carry it and the forge serves it from the log endpoint.
func excerptURL(src LogSource, c Check, caps ForgeCapabilities, known bool) string {
	failed := c.State == CheckFailure || c.State == CheckTimedOut
	if !known || !caps.ServerLogExcerpts || !failed || c.JobID == 0 || c.Excerpt != "" {
		return ""
	}

	q := url.Values{
		"forge":    {string(src.Forge)},
		"fullName": {src.FullName},
		"jobId":    {strconv.FormatInt(c.JobID, 10)},
		"excerpt":  {"true"},
	}
	if c.CompletedAt != nil {
		attempt := c.JobAttempt
		if attempt == 0 {
			attempt = c.RunAttempt
		}
		if attempt > 0 {
			q.Set("attempt", strconv.FormatInt(attempt, 10))
		}
		q.Set("finishedAt", c.CompletedAt.UTC().Format(time.RFC3339Nano))
	}

	return "/api/v1/checks/log?" + q.Encode()
}

// WithLogInRuns is WithLog for the jobs of a default branch row's runs, in
// place: the runs are the adapter's own, just built.
func WithLogInRuns(src LogSource, runs []MainBranchRun) {
	for i := range runs {
		runs[i].Checks = WithLog(src, runs[i].Checks)
	}
}
