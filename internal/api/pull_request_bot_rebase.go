package api

import (
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// handlePullRequestBotRebase asks the dependency bot that opened a pull
// request to rebase it or recreate it. The caller never names the bot: the
// server reads the author off the board and picks the bot's own mechanism,
// so a client has one action for both. A bot that has no such action, or
// doesn't run on that forge, is refused before the forge is asked.
func handlePullRequestBotRebase(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		t, ok := readDependabotTarget(w, r)
		if !ok {
			return
		}
		bot, ok := botOfTarget(w, r, deps, t.actionTarget)
		if !ok {
			return
		}

		action := dashboard.BotAction(t.action)
		if !dashboard.BotSupports(bot, dashboard.Forge(t.req.Forge), action) {
			writeUnsupported(w, bot, action)

			return
		}

		if bot == dashboard.BotDependabot {
			runDependabotAction(w, r, deps, t)

			return
		}
		runRenovateRebase(w, r, deps, t.actionTarget)
	}
}

// handlePullRequestBotRebaseCancel takes back a rebase asked of a dependency
// bot. Only Renovate's rebase box can be taken back; a Dependabot comment
// can't be unsent.
func handlePullRequestBotRebaseCancel(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		t, ok := readActionTarget(w, r)
		if !ok {
			return
		}
		bot, ok := botOfTarget(w, r, deps, t)
		if !ok {
			return
		}

		if bot != dashboard.BotRenovate {
			writeUnsupported(w, bot, "cancel")

			return
		}
		runRenovateRebaseCancel(w, r, deps, t)
	}
}

// botOfTarget finds which bot opened the pull request on the signed-in user's
// board, and answers 409 itself when it isn't on the board or isn't a bot's.
func botOfTarget(w http.ResponseWriter, r *http.Request, deps Deps, t actionTarget) (dashboard.BotName, bool) {
	pr, found := deps.Service.FindPullRequest(dashboard.Forge(t.req.Forge), t.req.FullName, t.req.Number)
	if found {
		// A failed read leaves no extra Renovate logins, which is what the
		// board shows too when its own read fails.
		renovateAuthors, _ := deps.SettingsStore.RenovateAuthors(r.Context())
		if bot, isBot := dashboard.BotOf(pr, renovateAuthors); isBot {
			return bot, true
		}
	}

	const message = "This isn't a dependency bot's pull request."
	writeJSON(w, http.StatusConflict, actionErrorBody{Error: message, Code: string(dashboard.ActionNotMergeable), Message: message})

	return "", false
}

// writeUnsupported answers a bot action the bot doesn't have, without the
// forge having been asked.
func writeUnsupported(w http.ResponseWriter, bot dashboard.BotName, action dashboard.BotAction) {
	message := "This pull request's bot can't do that (" + string(bot) + " " + string(action) + ")."
	writeJSON(w, http.StatusConflict, actionErrorBody{Error: message, Code: string(dashboard.ActionUnsupported), Message: message})
}
