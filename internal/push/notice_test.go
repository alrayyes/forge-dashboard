package push_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/stretchr/testify/assert"
)

func TestDefaultPreferences_MentionsAndAssignmentsAreOn(t *testing.T) {
	t.Parallel()
	assert.True(t, push.DefaultPreferences().MentionedOrAssigned)
}

func TestNoticePayload_NamesTheRepoAndWhatHappenedNeverATitle(t *testing.T) {
	t.Parallel()
	notice := dashboard.ForgeNotice{
		Forge: dashboard.ForgeForgejo, Repo: "o/r", Number: 4, Title: "A secret title", Kind: dashboard.NoticeMention,
	}

	mention := push.NoticePayload(notice)
	notice.Kind, notice.IsPullRequest = dashboard.NoticeAssigned, true
	assigned := push.NoticePayload(notice)

	assert.Equal(t, push.Payload{
		Title: "o/r: you were mentioned", Body: "Issue #4",
		Tag: "notice:forgejo:o/r#4", URL: "/needs-you.html?notice=forgejo%3Ao%2Fr%234",
	}, mention)
	assert.Equal(t, push.Payload{
		Title: "o/r: you were assigned", Body: "Pull request #4",
		Tag: "notice:forgejo:o/r#4", URL: "/needs-you.html?notice=forgejo%3Ao%2Fr%234",
	}, assigned)
}
