package dashboard_test

import (
	"fmt"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// stamped gives every line the per-line timestamp both forges write.
func stamped(lines ...string) string {
	var b strings.Builder
	for _, l := range lines {
		b.WriteString("2026-12-07T09:53:20.0841425Z " + l + "\n")
	}

	return b.String()
}

func joined(lines ...string) string { return strings.Join(lines, "\n") }

func TestLogExcerpt_CutsAroundTheFailure(t *testing.T) {
	t.Parallel()

	const (
		ghError  = "##[error]Process completed with exit code 1."
		fjError  = "⚙️ [runner]: exitcode '1': failure"
		fjSoft   = "⚙️ [runner]: Failed to execute step (but continue-on-error is true): exitcode '1': failure"
		cleanup  = "Post job cleanup."
		orphans  = "Cleaning up orphan processes"
		fjPost   = "⭐ Run Post actions/checkout@v6"
		postWork = "[command]/usr/bin/git version"
	)

	tests := map[string]struct {
		tail string
		want string
	}{
		"github: ends at the error, not the cleanup": {
			tail: stamped("boom", ghError, cleanup, postWork, orphans),
			want: joined("boom", ghError),
		},
		"github: ends at the error, not a later always() step": {
			tail: stamped("boom", ghError, "##[group]Run actions/upload-artifact@v7", "##[endgroup]", "Uploaded", cleanup),
			want: joined("boom", ghError),
		},
		"github: the last of several errors": {
			tail: stamped("##[error]first", "between", ghError, cleanup),
			want: joined("##[error]first", "between", ghError),
		},
		"github: a coloured error is recognised": {
			tail: stamped("boom", "\x1b[31m"+ghError+"\x1b[0m", "later"),
			want: joined("boom", ghError),
		},
		"github: the untimestamped rest of an error stays with it": {
			tail: stamped("boom", "##[error]Error: nope") + "    at a.ts:1\n\n    at b.ts:2\n" + stamped("later", cleanup),
			want: joined("boom", "##[error]Error: nope", "    at a.ts:1", "    at b.ts:2"),
		},
		"a log without timestamps ends on the error line itself": {
			tail: "boom\n" + ghError + "\nlater\n",
			want: joined("boom", ghError),
		},
		"a marker quoted inside a line is not an error": {
			tail: stamped("boom", ghError, `echo "##[error]x"`, cleanup),
			want: joined("boom", ghError),
		},
		"github: a cleanup error does not displace the step's": {
			tail: stamped("boom", ghError, cleanup, "##[error]cache save failed"),
			want: joined("boom", ghError),
		},
		"github: a job that only failed in cleanup keeps that error": {
			tail: stamped("tests ok", cleanup, "##[error]post failed", orphans),
			want: joined("tests ok", cleanup, "##[error]post failed"),
		},
		"no marker: ends before post job cleanup": {
			tail: stamped("boom", cleanup, postWork),
			want: "boom",
		},
		"no marker: ends before orphan cleanup": {
			tail: stamped("boom", orphans, "Terminate orphan process: pid (1) (node)"),
			want: "boom",
		},
		"no marker: ends before service container logs": {
			tail: stamped("boom", "Print service container logs: postgres", "LOG: ready"),
			want: "boom",
		},
		"no marker: ends before container removal": {
			tail: stamped("boom", "Stop and remove container: abc", "abc"),
			want: "boom",
		},
		"no marker: ends before forgejo post steps": {
			tail: stamped("boom", fjPost, postWork, "🏁  Job failed"),
			want: "boom",
		},
		"a tail that is all cleanup is kept": {
			tail: stamped(cleanup, postWork),
			want: joined(cleanup, postWork),
		},
		"forgejo: ends at the runner's failure": {
			tail: stamped("2 failed", fjError, "Uploaded", fjPost, postWork, "🏁  Job failed"),
			want: joined("2 failed", fjError),
		},
		"forgejo: a tolerated failure is not the failure": {
			tail: stamped("boom", fjError, "lint", fjSoft, fjPost),
			want: joined("boom", fjError),
		},
	}
	for name, tc := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			assert.Equal(t, tc.want, dashboard.LogExcerpt(tc.tail, false))
		})
	}
}

func TestLogExcerpt_KeepsTheLinesBeforeTheError(t *testing.T) {
	t.Parallel()

	lines := make([]string, 0, 32)
	for i := 1; i <= 30; i++ {
		lines = append(lines, fmt.Sprintf("l%d", i))
	}
	lines = append(lines, "##[error]bad", "Post job cleanup.")

	got := strings.Split(dashboard.LogExcerpt(stamped(lines...), false), "\n")

	assert.Len(t, got, dashboard.ExcerptLines)
	assert.Equal(t, "l12", got[0])
	assert.Equal(t, "##[error]bad", got[len(got)-1])
}

func TestLogExcerpt_ALongErrorKeepsItsMessageLine(t *testing.T) {
	t.Parallel()

	var rest strings.Builder
	for i := 1; i <= 40; i++ {
		fmt.Fprintf(&rest, "frame %d\n", i)
	}

	got := strings.Split(dashboard.LogExcerpt(stamped("before", "##[error]message")+rest.String(), false), "\n")

	assert.Equal(t, []string{"before", "##[error]message", "frame 1"}, got[:3])
	assert.Equal(t, "frame 10", got[len(got)-1])
}

func TestLogExcerpt_TheByteCapHoldsAroundAnError(t *testing.T) {
	t.Parallel()

	long := strings.Repeat("é", 1500)

	got := dashboard.LogExcerpt(stamped(long, "##[error]"+long, "Post job cleanup."), false)

	assert.LessOrEqual(t, len(got), dashboard.ExcerptBytes)
	assert.NotContains(t, got, "cleanup")
	assert.True(t, strings.HasSuffix(got, "é"))
}
