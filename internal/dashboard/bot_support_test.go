package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// botAnswer is BotOf's two results as one value to compare.
type botAnswer struct {
	Name  dashboard.BotName
	IsBot bool
}

func TestBotOf_NamesTheBotFromTheAuthor(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		pr      dashboard.PullRequest
		authors []string
		want    dashboard.BotName
		isBot   bool
	}{
		"dependabot rest login":    {dashboard.PullRequest{Author: "dependabot[bot]"}, nil, dashboard.BotDependabot, true},
		"dependabot graphql login": {dashboard.PullRequest{Author: "dependabot"}, nil, dashboard.BotDependabot, true},
		"renovate app login":       {dashboard.PullRequest{Author: "renovate[bot]"}, nil, dashboard.BotRenovate, true},
		"renovate by head branch":  {dashboard.PullRequest{Author: "svc", HeadBranch: "renovate/x"}, nil, dashboard.BotRenovate, true},
		"renovate by saved login":  {dashboard.PullRequest{Author: "Mend"}, []string{"mend"}, dashboard.BotRenovate, true},
		"a person":                 {dashboard.PullRequest{Author: "alice"}, nil, "", false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got, ok := dashboard.BotOf(tc.pr, tc.authors)

			assert.Equal(t, botAnswer{tc.want, tc.isBot}, botAnswer{got, ok})
		})
	}
}

func TestBotSupports_SaysWhatEachBotCanBeAskedOnEachForge(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		bot    dashboard.BotName
		forge  dashboard.Forge
		action dashboard.BotAction
		want   bool
	}{
		"dependabot rebase on github":    {dashboard.BotDependabot, dashboard.ForgeGitHub, dashboard.BotRebase, true},
		"dependabot recreate on github":  {dashboard.BotDependabot, dashboard.ForgeGitHub, dashboard.BotRecreate, true},
		"dependabot rebase on forgejo":   {dashboard.BotDependabot, dashboard.ForgeForgejo, dashboard.BotRebase, false},
		"dependabot recreate on forgejo": {dashboard.BotDependabot, dashboard.ForgeForgejo, dashboard.BotRecreate, false},
		"renovate rebase on github":      {dashboard.BotRenovate, dashboard.ForgeGitHub, dashboard.BotRebase, true},
		"renovate rebase on forgejo":     {dashboard.BotRenovate, dashboard.ForgeForgejo, dashboard.BotRebase, true},
		"renovate recreate on github":    {dashboard.BotRenovate, dashboard.ForgeGitHub, dashboard.BotRecreate, false},
		"renovate recreate on forgejo":   {dashboard.BotRenovate, dashboard.ForgeForgejo, dashboard.BotRecreate, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			assert.Equal(t, tc.want, dashboard.BotSupports(tc.bot, tc.forge, tc.action))
		})
	}
}
