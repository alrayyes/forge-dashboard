package dashboard

import (
	"slices"
	"strings"
)

// excerptErrorLines is how many untimestamped lines after an error line stay
// with it. It is half the excerpt, so a long stack trace leaves room for the
// lines that led up to it.
const excerptErrorLines = ExcerptLines / 2

// excerptEnd is how many of lines the excerpt may use, ending at the failure.
// That is the last failure the runner reported before its cleanup began, or,
// for a job that only broke while cleaning up, the last one anywhere. A log
// with none ends where the cleanup begins. stamped says which lines carried a
// timestamp.
func excerptEnd(lines []string, stamped []bool) int {
	// 0 also stands for "no cleanup seen": either way every line is searched
	// and, with no failure, every line is kept.
	cleanup := max(slices.IndexFunc(lines, startsCleanup), 0)
	failed := lastFailure(lines[:cleanup])
	if failed < 0 {
		failed = lastFailure(lines)
	}
	if failed < 0 {
		// A tail that is nothing but cleanup is better than no excerpt.
		if cleanup == 0 {
			return len(lines)
		}

		return cleanup
	}
	end := failed + 1
	// GitHub stamps only the first line of a multi-line error.
	for stamped[failed] && end < len(lines) && !stamped[end] && end-failed <= excerptErrorLines {
		end++
	}

	return end
}

// lastFailure is the index of the last line reporting a failed step, or -1.
func lastFailure(lines []string) int {
	for i, line := range slices.Backward(lines) {
		if reportsFailure(line) {
			return i
		}
	}

	return -1
}

// reportsFailure reports whether line is a runner's own error line: GitHub's
// "##[error]", or the prefix Forgejo's runner puts on its messages. Forgejo
// uses the same prefix for a failure continue-on-error lets pass.
func reportsFailure(line string) bool {
	if strings.HasPrefix(line, "##[error]") {
		return true
	}
	message, ok := strings.CutPrefix(line, "\u2699\ufe0f [runner]: ")

	return ok && !strings.HasPrefix(message, "Failed to execute step (but continue-on-error is true)")
}

// startsCleanup reports whether line is one a runner writes once the job's own
// steps are over. All are GitHub's but the last, which is Forgejo's.
func startsCleanup(line string) bool {
	if line == "Post job cleanup." || line == "Cleaning up orphan processes" {
		return true
	}

	return slices.ContainsFunc([]string{
		"Print service container logs: ",
		"Stop and remove container: ",
		"\u2b50 Run Post ",
	}, func(prefix string) bool { return strings.HasPrefix(line, prefix) })
}
