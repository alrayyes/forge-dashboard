package dashboard

import "slices"

// The values a response gives for the bot actions. They don't name the bot
// (#6865).
const (
	actionBotRebase       ActionName = "bot_rebase"
	actionBotRecreate     ActionName = "bot_recreate"
	actionCancelBotRebase ActionName = "cancel_bot_rebase"
)

// Public is the name a response gives the action. Inside the server, and in
// the queue's stored rows, a bot action still names its bot: that is what
// decides how it runs. So this is applied only where a response is built.
func (a ActionName) Public() ActionName {
	switch a {
	case ActionDependabotRebase, ActionRenovateRebase:
		return actionBotRebase
	case ActionDependabotRecreate:
		return actionBotRecreate
	case ActionCancelRenovateRebase:
		return actionCancelBotRebase
	default:
		return a
	}
}

// publicActionNames is the public names of actions, each once, in order.
func publicActionNames(actions []ActionName) []ActionName {
	out := make([]ActionName, 0, len(actions))
	for _, a := range actions {
		if name := a.Public(); !slices.Contains(out, name) {
			out = append(out, name)
		}
	}

	return out
}
