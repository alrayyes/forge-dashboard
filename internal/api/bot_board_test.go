package api_test

import (
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/require"
)

// botPR is a pull request a dependency bot opened, as a fake source lists it.
// bot-rebase reads the bot from the author on the board, so a test of what a
// rebase does to the forge needs one there.
func botPR(forge dashboard.Forge, fullName string, number int, author string) dashboard.PullRequest {
	return dashboard.PullRequest{
		Forge: forge, Repo: fullName, Number: number, Author: author,
		MergeStatus: dashboard.MergeMergeable, CI: dashboard.CISuccess,
	}
}

// newBotBoardServer is newTestServerWithForgeSource, held until the first read
// has put pr on the board.
func newBotBoardServer(t *testing.T, forge dashboard.Forge, source dashboard.Source, mods ...func(*api.Deps)) (string, *http.Cookie) {
	t.Helper()

	srvURL, cookie := newTestServerWithForgeSource(t, forge, source, mods...)
	require.Eventually(t, func() bool {
		prs, _ := fetchDashboardWith(t, srvURL, cookie, "?includeDrafts=true")["pullRequests"].([]any)

		return len(prs) == 1
	}, pollBudget, 10*time.Millisecond)

	return srvURL, cookie
}
