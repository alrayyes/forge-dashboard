package push

import (
	"context"
	"fmt"
	"net/url"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// Listening is the owner's choices, and whether any device would hear of them.
// A caller that has to ask a forge to learn of an event asks it first.
func (s *Service) Listening(ctx context.Context) (Preferences, bool, error) {
	p, err := s.preferences(ctx)
	if err != nil {
		return Preferences{}, false, err
	}
	subs, err := s.store.PushSubscriptions(ctx)
	if err != nil {
		return Preferences{}, false, fmt.Errorf("push: read subscriptions: %w", err)
	}

	return p, len(subs) > 0, nil
}

// RunnerOffline says a self-hosted runner of repo went offline. id keeps one
// runner's notification from replacing another's, and is never shown.
func (s *Service) RunnerOffline(ctx context.Context, forge dashboard.Forge, repo, id string) {
	s.notify(ctx, func(p Preferences) bool { return p.RunnerOffline }, Payload{
		Title: repo + ": a self-hosted runner went offline", Body: openBoard,
		Tag: fmt.Sprintf("runner:%s:%s:%s", forge, repo, id),
		URL: lineURL("runner", forge, repo, id),
	})
}

// MirrorFailed says a push mirror of repo started failing. id is as for
// RunnerOffline.
func (s *Service) MirrorFailed(ctx context.Context, forge dashboard.Forge, repo, id string) {
	s.notify(ctx, func(p Preferences) bool { return p.MirrorFailed }, Payload{
		Title: repo + ": a push mirror started failing", Body: openBoard,
		Tag: fmt.Sprintf("mirror:%s:%s:%s", forge, repo, id),
		URL: lineURL("mirror", forge, repo, id),
	})
}

// lineURL opens one line under Needs you: the item of repo the board lists
// under kind.
func lineURL(kind string, forge dashboard.Forge, repo, item string) string {
	return needsYouURL + "?" + url.Values{"line": {fmt.Sprintf("%s:%s:%s:%s", kind, forge, repo, item)}}.Encode()
}
