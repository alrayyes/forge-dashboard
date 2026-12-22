package api

import (
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// discardStream is a response writer that keeps nothing, so a benchmark
// measures the work of a publish and not the buffer it lands in.
type discardStream struct{ header http.Header }

func (d *discardStream) Header() http.Header {
	if d.header == nil {
		d.header = http.Header{}
	}

	return d.header
}
func (*discardStream) Write(p []byte) (int, error) { return len(p), nil }
func (*discardStream) WriteHeader(int)             {}
func (*discardStream) Flush()                      {}

// publishSnapshot is a board of pulls pull requests and as many issues. A
// round that differs from the one before it retitles every tenth pull request,
// so each publish has changes to send.
func publishSnapshot(pulls, round int) dashboard.Snapshot {
	snap := dashboard.Snapshot{GeneratedAt: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)}
	for i := range pulls {
		title := fmt.Sprintf("change %d", i)
		if i%10 == 0 {
			title = fmt.Sprintf("change %d, round %d", i, round%2)
		}
		snap.PullRequests = append(snap.PullRequests, dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: i + 1, Title: title})
		snap.Issues = append(snap.Issues, dashboard.Issue{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: i + 1, Title: title})
	}

	return snap
}

// renderPublishSnapshot stands in for buildDashboardResponse: it allocates a
// view for each row as the real one does.
func renderPublishSnapshot(snap dashboard.Snapshot) *renderedBoard {
	r := dashboardResponse{GeneratedAt: snap.GeneratedAt}
	for _, p := range snap.PullRequests {
		r.PullRequests = append(r.PullRequests, pullRequestView{Forge: p.Forge, Repo: p.Repo, Number: p.Number, Title: p.Title})
	}
	for _, i := range snap.Issues {
		r.Issues = append(r.Issues, issueView{Forge: i.Forge, Repo: i.Repo, Number: i.Number, Title: i.Title})
	}

	return newRenderedBoard(r)
}

// BenchmarkPublishToFiveConnections is one snapshot published to five open
// streams on the same view (#8245).
func BenchmarkPublishToFiveConnections(b *testing.B) {
	const connections, pulls = 5, 100
	w := &discardStream{}
	feeds := make([]subjectFeed, connections)
	for c := range feeds {
		writeSnapshot(w, w, publishSnapshot(pulls, 0), renderPublishSnapshot, nil, &feeds[c])
	}
	rounds := [2]dashboard.Snapshot{publishSnapshot(pulls, 1), publishSnapshot(pulls, 0)}
	cache := newBoardCache()

	b.ReportAllocs()
	b.ResetTimer()
	for i := range b.N {
		snap := rounds[i%2]
		snap.Publication = uint64(i + 1)
		render := func(s dashboard.Snapshot) *renderedBoard {
			return cache.render(s, boardView{}, func() dashboardResponse { return renderPublishSnapshot(s).resp })
		}
		for c := range feeds {
			writeSnapshot(w, w, snap, render, nil, &feeds[c])
		}
	}
}
