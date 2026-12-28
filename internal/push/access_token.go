package push

import "context"

// AccessTokenExpiring says one of org's access tokens expires soon. id keeps
// one token's notification from replacing another's, and is never shown, nor
// is the token's name. Telling once is the caller's job.
func (s *Service) AccessTokenExpiring(ctx context.Context, org, id string) {
	s.notify(ctx, func(p Preferences) bool { return p.AccessTokenExpiring }, Payload{
		Title: org + ": an access token is about to expire", Body: openBoard,
		Tag: "access-token:" + org + ":" + id,
		URL: needsYouURL,
	})
}
