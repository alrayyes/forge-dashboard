package api

import (
	"context"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// repoSegment is what a forge allows in an owner or repository name. Anything
// else (a dot-only segment, a query or fragment mark, a percent escape, a
// slash) could rewrite the path of the request made with the user's token.
var repoSegment = regexp.MustCompile(`^[A-Za-z0-9_.][A-Za-z0-9._-]{0,99}$`)

func validRepoSegment(s string) bool {
	return repoSegment.MatchString(s) && strings.Trim(s, ".") != ""
}

// parseJobID reads a decimal job id. A non-empty problem names the rule the
// text broke, in words a caller can act on.
func parseJobID(s string) (id int64, problem string) {
	if s == "" {
		return 0, "jobId is required"
	}
	for _, r := range s {
		if r < '0' || r > '9' {
			return 0, "jobId must be digits only"
		}
	}
	id, err := strconv.ParseInt(s, 10, 64)
	if err != nil {
		return 0, "jobId is too large"
	}
	if id <= 0 {
		return 0, "jobId must be a positive integer"
	}

	return id, ""
}

// jobLogFailure is what a caller is told about a failed read: a fixed
// sentence per kind, never the error itself, which can carry a signed URL.
func jobLogFailure(err error) *statusError {
	status := clientErrorStatus(err)
	switch status {
	case http.StatusForbidden:
		return &statusError{status: status, message: "the forge refused to show this job's log"}
	case http.StatusNotFound:
		return &statusError{status: status, message: "the forge has no log for this job"}
	case http.StatusTooManyRequests:
		return &statusError{status: status, message: "the forge is limiting requests; try again shortly"}
	default:
		// Anything else, a Conflict kind included, is the forge failing: the
		// route has no 409 to give.
		return &statusError{status: http.StatusBadGateway, message: "the job's log could not be read"}
	}
}

// repoTracked is true when snap lists fullName on forge. Names compare without
// case, as both forges treat them.
func repoTracked(snap dashboard.Snapshot, forge, fullName string) bool {
	return slices.ContainsFunc(snap.Repos, func(r dashboard.Repo) bool {
		return string(r.Forge) == forge && strings.EqualFold(r.FullName, fullName)
	})
}

// resolveJobSource checks a job read's input and finds the source that serves
// it: the repository must be well formed and one the person tracks, so the
// forge is never asked on a token's authority alone. The source is then asked
// for the capability the caller needs.
func resolveJobSource(ctx context.Context, deps Deps, forge, fullName string, jobID int64) (src dashboard.Source, owner, name string, serr *statusError) {
	owner, name, ok := splitFullName(fullName)
	if !ok || !validRepoSegment(owner) || !validRepoSegment(name) {
		return nil, "", "", &statusError{status: http.StatusBadRequest, message: `fullName must be "owner/repo"`}
	}
	if jobID <= 0 {
		return nil, "", "", &statusError{status: http.StatusBadRequest, message: "jobId must be a positive integer"}
	}

	src, _, serr = lookupForgeSource(ctx, deps, forge)
	if serr != nil {
		return nil, "", "", serr
	}

	return src, owner, name, nil
}

// checkJobTracked refuses a repository the dashboard doesn't track. A
// repository the person never added could still be readable with the token, so
// this runs before the forge is called.
func checkJobTracked(ctx context.Context, deps Deps, forge, fullName string) *statusError {
	warmUpAggregator(ctx, deps)
	deps.Service.WaitFirstRefresh(ctx, deps.firstLoadWait())
	snap := deps.Service.Get()
	if len(snap.Repos) == 0 {
		// A cold start, an outage or a slow first refresh also looks like this,
		// so it can't be told apart from "not tracked": ask the caller to retry.
		return &statusError{status: http.StatusServiceUnavailable, message: "your repositories aren't loaded yet, retry shortly"}
	}
	if !repoTracked(snap, forge, fullName) {
		return &statusError{status: http.StatusNotFound, message: "that repository isn't on your board"}
	}

	return nil
}

// resolveJobLogFor reads the output of one Actions job. Shared by
// handleJobLog and the MCP get_check_log tool so the two can't drift.
func resolveJobLogFor(ctx context.Context, deps Deps, forge, fullName string, jobID int64) (dashboard.JobLog, *statusError) {
	return resolveJobLogKept(ctx, deps, forge, fullName, jobID, nil)
}

// resolveJobLogKept is resolveJobLogFor that answers from memory when keep
// names a finished job already read, and keeps what it reads for the next
// open. A nil keep reads the forge every time. The repository checks run
// either way, so a kept log is never shown for one the person doesn't track.
func resolveJobLogKept(ctx context.Context, deps Deps, forge, fullName string, jobID int64, keep *jobLogKey) (dashboard.JobLog, *statusError) {
	src, owner, name, serr := resolveJobSource(ctx, deps, forge, fullName, jobID)
	if serr != nil {
		return dashboard.JobLog{}, serr
	}
	reader, serr := capabilityFor[dashboard.JobLogReader](src, forge, "doesn't support reading job logs")
	if serr != nil {
		return dashboard.JobLog{}, serr
	}
	if serr := checkJobTracked(ctx, deps, forge, fullName); serr != nil {
		return dashboard.JobLog{}, serr
	}

	if keep != nil && deps.jobLogs != nil {
		if log, ok := deps.jobLogs.get(*keep); ok {
			return log, nil
		}
	}
	log, err := reader.JobLog(ctx, owner, name, jobID)
	if err != nil {
		warnReadFailed("job log fetch failed", src, owner, name, "forge", forge, "repo", fullName, "job", jobID, "error", redactURLs(err))

		return dashboard.JobLog{}, jobLogFailure(err)
	}
	if keep != nil && deps.jobLogs != nil {
		deps.jobLogs.put(*keep, log)
	}

	return log, nil
}

// parseJobLogKey reads the optional attempt and finishedAt a client sends for
// a job it shows as finished. The key is nil, and nothing is kept, unless the
// job finished long enough ago for its log to be final.
func parseJobLogKey(q url.Values, forge, fullName string, jobID int64, now time.Time) (*jobLogKey, string) {
	var attempt int64
	if s := q.Get("attempt"); s != "" {
		n, err := strconv.ParseInt(s, 10, 64)
		if err != nil || n < 0 {
			return nil, "attempt must be a non-negative integer"
		}
		attempt = n
	}
	s := q.Get("finishedAt")
	if s == "" {
		return nil, ""
	}
	finished, err := time.Parse(time.RFC3339, s)
	if err != nil {
		return nil, "finishedAt must be an RFC 3339 time"
	}
	if !jobLogSettled(finished, now) {
		return nil, ""
	}

	return &jobLogKey{forge: forge, fullName: fullName, jobID: jobID, attempt: attempt, finishedAt: finished}, ""
}

// resolveJobExcerptFor reads the excerpt of one failed job: the lines of
// its log around the failure, the shape a checks list shows. Only a forge
// whose client reads excerpts on request serves it; a missing or empty log
// answers an empty excerpt, not an error.
func resolveJobExcerptFor(ctx context.Context, deps Deps, forge, fullName string, jobID int64) (dashboard.JobLog, *statusError) {
	src, owner, name, serr := resolveJobSource(ctx, deps, forge, fullName, jobID)
	if serr != nil {
		return dashboard.JobLog{}, serr
	}
	reader, serr := capabilityFor[dashboard.JobExcerptReader](src, forge, "doesn't support reading job log excerpts")
	if serr != nil {
		return dashboard.JobLog{}, serr
	}
	if serr := checkJobTracked(ctx, deps, forge, fullName); serr != nil {
		return dashboard.JobLog{}, serr
	}

	text, err := reader.JobExcerpt(ctx, owner, name, jobID)
	if err != nil {
		warnReadFailed("job log excerpt fetch failed", src, owner, name, "forge", forge, "repo", fullName, "job", jobID, "error", redactURLs(err))

		return dashboard.JobLog{}, jobLogFailure(err)
	}

	return dashboard.JobLog{Text: text}, nil
}

// handleJobLog serves resolveJobLogFor (or, with excerpt=true, resolveJobExcerptFor) over HTTP: a GET that fetches on demand,
// like the check stream, since a log is never part of a snapshot.
func handleJobLog(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		jobID, problem := parseJobID(q.Get("jobId"))
		if problem != "" {
			writeJSON(w, http.StatusBadRequest, errorBody(problem))

			return
		}
		keep, problem := parseJobLogKey(q, q.Get("forge"), q.Get("fullName"), jobID, time.Now())
		if problem != "" {
			writeJSON(w, http.StatusBadRequest, errorBody(problem))

			return
		}
		resolve := func(ctx context.Context, deps Deps, forge, fullName string, jobID int64) (dashboard.JobLog, *statusError) {
			return resolveJobLogKept(ctx, deps, forge, fullName, jobID, keep)
		}
		switch q.Get("excerpt") {
		case "", "false":
		case "true":
			resolve = resolveJobExcerptFor
		default:
			writeJSON(w, http.StatusBadRequest, errorBody("excerpt must be true or false"))

			return
		}
		log, serr := resolve(r.Context(), deps, q.Get("forge"), q.Get("fullName"), jobID)
		if serr != nil {
			serr.write(w, r)

			return
		}

		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		writeJSON(w, http.StatusOK, log)
	}
}

var urlInText = regexp.MustCompile(`https?://\S+`)

// redactURLs is err's text with every URL taken out, for the log: a signed
// blob URL in it would put a working credential there.
func redactURLs(err error) string {
	return urlInText.ReplaceAllString(err.Error(), "<url>")
}
