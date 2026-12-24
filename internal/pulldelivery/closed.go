// Package pulldelivery reads the parts of a pull request webhook delivery that
// GitHub and Forgejo word the same way.
package pulldelivery

import (
	"encoding/json"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

type delivery struct {
	PullRequest struct {
		Number  int    `json:"number"`
		Title   string `json:"title"`
		HTMLURL string `json:"html_url"`
		User    struct {
			Login     string `json:"login"`
			AvatarURL string `json:"avatar_url"`
		} `json:"user"`
		Labels []struct {
			Name  string `json:"name"`
			Color string `json:"color"`
		} `json:"labels"`
		CreatedAt time.Time  `json:"created_at"`
		ClosedAt  time.Time  `json:"closed_at"`
		MergedAt  *time.Time `json:"merged_at"`
	} `json:"pull_request"`
}

// Closed is the pull request a "closed" delivery carries, nil when the delivery
// says too little to list it: the next poll reads it then.
func Closed(forge dashboard.Forge, repo string, body []byte) *dashboard.ClosedPullRequest {
	var d delivery
	if err := json.Unmarshal(body, &d); err != nil {
		return nil
	}
	p := d.PullRequest
	if p.Number <= 0 || p.Title == "" || p.User.Login == "" || p.CreatedAt.IsZero() || p.ClosedAt.IsZero() {
		return nil
	}
	labels := make([]dashboard.Label, 0, len(p.Labels))
	for _, l := range p.Labels {
		labels = append(labels, dashboard.Label{Name: l.Name, Color: l.Color})
	}

	return &dashboard.ClosedPullRequest{
		Forge: forge, Repo: repo, Number: p.Number, Title: p.Title, URL: p.HTMLURL,
		Author: p.User.Login, AuthorAvatarURL: p.User.AvatarURL, Labels: labels,
		CreatedAt: p.CreatedAt, ClosedAt: p.ClosedAt, MergedAt: p.MergedAt,
	}
}
