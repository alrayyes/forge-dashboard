package dashboard

import (
	"context"
	"regexp"
	"strings"
	"time"
)

// MaxJobLogBytes caps the log text one answer carries. A job log can run to
// many megabytes; a person reading it in a dialog wants the end, where a
// failure shows.
const MaxJobLogBytes = 256 * 1024

// JobLog is one Actions job's output as plain text. Truncated says the start
// was cut to fit MaxJobLogBytes.
type JobLog struct {
	Text      string `json:"text"`
	Truncated bool   `json:"truncated"`
}

// FailedJob is one job of a workflow run that failed: what reading its output
// needs.
type FailedJob struct {
	JobID       int64      `json:"jobId"`
	Name        string     `json:"name"`
	CompletedAt *time.Time `json:"completedAt,omitempty"`
	Attempt     int64      `json:"attempt,omitempty"`
}

// FailedRunJobsReader lists the failed jobs of one workflow run. A forge that
// can't say which failed answers a *RunTooLargeError, and a run or route that
// isn't there a not-found *ClientError.
type FailedRunJobsReader interface {
	FailedRunJobs(ctx context.Context, owner, name string, runID int64) ([]FailedJob, error)
}

// RunChecksReader lists every job of the newest attempt of one scheduled
// workflow run, passed, failed, going and skipped alike, as the checks the
// board shows. file is the workflow's file name. A run too long to list whole
// answers a *RunTooLargeError, and a run or route that isn't there a
// not-found *ClientError.
type RunChecksReader interface {
	RunChecks(ctx context.Context, owner, name string, run ScheduleRun, file string) ([]Check, error)
}

// JobLogReader is implemented by a Source (or a ForgeClient behind a
// GenericSource) that can read the output of one Actions job, by the id a
// Check carries. Fetched on demand, never as part of a snapshot.
type JobLogReader interface {
	JobLog(ctx context.Context, owner, name string, jobID int64) (JobLog, error)
}

// JobExcerptReader is implemented by a Source (or a ForgeClient behind a
// GenericSource) that reads the excerpt of one failed job on request: the end
// of its log, cut to the size a checks list shows. A job whose log is gone or
// empty has an empty excerpt, not an error; a refused token or a rate limit is
// an error.
type JobExcerptReader interface {
	JobExcerpt(ctx context.Context, owner, name string, jobID int64) (string, error)
}

// jobLogEscape matches a terminal escape: an OSC string (title, hyperlink),
// a CSI sequence (colour, cursor), or a short ESC sequence such as a charset
// switch. Stray control characters other than newline and tab go with them.
var jobLogEscape = regexp.MustCompile(`\x1b\][^\x07\x1b\n]*(?:\x07|\x1b\\)?|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[ -/]*[0-~]?`)

var jobLogControl = regexp.MustCompile(`[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]`)

// NewJobLog turns the raw bytes a forge sent into a JobLog: colour codes and
// carriage returns removed, invalid UTF-8 dropped, and only the last
// MaxJobLogBytes kept, starting on a whole line. cut says raw is already only
// the end of a longer log, so its first line may be partial. Secrets are left
// as the forge masked them; nothing here edits the words.
func NewJobLog(raw []byte, cut bool) JobLog {
	text := strings.ToValidUTF8(string(raw), "")
	text = jobLogEscape.ReplaceAllString(text, "")
	text = strings.ReplaceAll(text, "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")
	text = jobLogControl.ReplaceAllString(text, "")
	if len(text) <= MaxJobLogBytes && !cut {
		return JobLog{Text: text}
	}

	tail := text
	if len(tail) > MaxJobLogBytes {
		// The window starts mid-line unless the byte before it ends a line.
		start := len(tail) - MaxJobLogBytes
		cut = tail[start-1] != '\n'
		tail = tail[start:]
	}
	// The first line is partial, so it goes, unless it is all there is.
	if i := strings.IndexByte(tail, '\n'); cut && i >= 0 && strings.TrimSpace(tail[i+1:]) != "" {
		tail = tail[i+1:]
	}

	return JobLog{Text: strings.ToValidUTF8(tail, ""), Truncated: true}
}
