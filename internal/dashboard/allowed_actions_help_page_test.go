package dashboard_test

import (
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The Help page "Why can't I merge this?" gives each reason the words the row
// shows. The server writes some of them, so each is pinned here: change a
// message and the page has to change with it. The words the web writes are
// pinned in web/src/lib/help/why-cant-i-merge.test.ts.
func TestAllowedActions_HelpPageNamesEachServerReason(t *testing.T) {
	t.Parallel()

	file, err := os.ReadFile("../../docs/why-cant-i-merge-this.md")
	require.NoError(t, err)
	var headings []string
	for _, m := range regexp.MustCompile(`(?m)^### (.+)$`).FindAllStringSubmatch(string(file), -1) {
		headings = append(headings, m[1])
	}

	no := false
	cases := []struct {
		name   string
		mutate func(*dashboard.PullRequest)
		prefix string
	}{
		{"unconfirmed conflict", func(p *dashboard.PullRequest) { p.MergeStatus = dashboard.MergeConflicting; p.ConflictConfirmed = &no }, ""},
		{"failing CI", func(p *dashboard.PullRequest) { p.MergeStatus = dashboard.MergeBlocked; p.CI = dashboard.CIFailure }, ""},
		{"only run cancelled", func(p *dashboard.PullRequest) { p.MergeStatus = dashboard.MergeBlocked; p.CI = dashboard.CICancelled }, ""},
		{"protection", func(p *dashboard.PullRequest) { p.MergeStatus = dashboard.MergeBlocked; p.CI = dashboard.CISuccess }, ""},
		{"draft", func(p *dashboard.PullRequest) { p.Draft = true }, ""},
		{"checking", func(p *dashboard.PullRequest) { p.MergeStatus = dashboard.MergeChecking }, ""},
		// The row says "Stacked on #840. Merge that one first."; the page's
		// heading is the part that doesn't change.
		{"stacked", func(p *dashboard.PullRequest) { p.StackedOn = &dashboard.StackRef{Number: 840} }, "Stacked on"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			var message string
			for _, a := range dashboard.AllowedActions(ghPR(tc.mutate), nil) {
				if a.Action == dashboard.ActionMerge && a.Blocked != nil {
					message = a.Blocked.Message
				}
			}
			require.NotEmpty(t, message)

			want := message
			if tc.prefix != "" {
				want = tc.prefix
			}
			assert.True(t, slices.ContainsFunc(headings, func(h string) bool {
				return strings.HasPrefix(h, want)
			}), "no heading %q in %v", want, headings)
		})
	}
}
