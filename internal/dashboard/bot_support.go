package dashboard

// BotOf names the dependency bot that opened pr, from its author and head
// branch, and says whether it is a bot's pull request at all. It is the one
// answer the bot-neutral rebase action uses to pick a mechanism, the same
// author rules KindOf and the allowed actions use.
func BotOf(pr PullRequest, renovateAuthors []string) (BotName, bool) {
	switch {
	case isDependabotPR(pr):
		return BotDependabot, true
	case isRenovatePR(pr, renovateAuthors):
		return BotRenovate, true
	default:
		return "", false
	}
}

// BotSupports says whether bot has action on forge. Dependabot's commands are
// GitHub comments and it doesn't run on Forgejo. Renovate has a rebase on
// both forges and no recreate.
func BotSupports(bot BotName, forge Forge, action BotAction) bool {
	switch bot {
	case BotDependabot:
		return forge == ForgeGitHub && (action == BotRebase || action == BotRecreate)
	case BotRenovate:
		return action == BotRebase
	default:
		return false
	}
}
