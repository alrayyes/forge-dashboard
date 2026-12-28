package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// The reason is joined onto the sentence's start, so only an ordinary first
// word loses its capital (#8931).
func TestAutoMergeStatusOf_NamesKeepTheirCapitals(t *testing.T) {
	t.Parallel()

	for message, want := range map[string]string{
		"A required check is failing.":       "a required check is failing.",
		"The branch changed while updating.": "the branch changed while updating.",
		"Auto-merge isn't allowed.":          "auto-merge isn't allowed.",
		"GitHub won't allow this.":           "GitHub won't allow this.",
		"Forgejo refused the merge.":         "Forgejo refused the merge.",
		"Forgejo's checks are still running": "Forgejo's checks are still running",
		"Gitea refused the merge.":           "Gitea refused the merge.",
		"Dependabot is rebasing.":            "Dependabot is rebasing.",
		"Renovate is already rebasing.":      "Renovate is already rebasing.",
		"CI is still running.":               "CI is still running.",
		"Échec de la fusion.":                "échec de la fusion.",
		"":                                   "",
	} {
		t.Run(message, func(t *testing.T) {
			t.Parallel()

			pr := amPR(nil)
			refused := func(code dashboard.ActionCode) string {
				return dashboard.AutoMergeStatusOf(pr, &dashboard.AutoMergeFailure{
					UpdatedAt: pr.UpdatedAt,
					Refusal:   dashboard.ActionRefusal{Code: code, Message: message},
				}).Message
			}

			assert.Equal(t, "Auto-merge stopped: "+want, refused(dashboard.ActionNotMergeable))
			assert.Equal(t, "Auto-merge is waiting: "+want, refused(dashboard.ActionRateLimited))
		})
	}
}
