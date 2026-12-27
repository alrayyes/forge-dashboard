package push

import "context"

// ActionsAllowanceLow says account has less than a fifth of its included GitHub
// Actions use left. Telling once is the caller's job.
func (s *Service) ActionsAllowanceLow(ctx context.Context, account string) {
	s.notify(ctx, func(p Preferences) bool { return p.ActionsAllowanceLow }, Payload{
		Title: account + ": less than 20% of included Actions use is left", Body: openBoard,
		Tag: "allowance:" + account,
		URL: "/insights.html#api-limits",
	})
}
