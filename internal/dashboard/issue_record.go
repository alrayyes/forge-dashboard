package dashboard

import "time"

// MarkIssueClosed is MarkSettled for an issue: it leaves the snapshot at once,
// subscribers are told, and a read begun before now can't bring it back (#6442).
func (a *Aggregator) MarkIssueClosed(forge Forge, repo string, number int) {
	a.mu.Lock()
	next, _ := apply(a.board, removal{forge: forge, repo: repo, number: number, issue: true, seq: a.currentSeq()}, time.Now())
	a.board = next
	a.mu.Unlock()

	a.notify(next.snap)
}

// MarkIssueClosed delegates to the Aggregator, see Aggregator.MarkIssueClosed.
// With none running there is no board to update, so it does nothing.
func (s *Service) MarkIssueClosed(forge Forge, repo string, number int) {
	if agg := s.aggregator(); agg != nil {
		agg.MarkIssueClosed(forge, repo, number)
	}
}
