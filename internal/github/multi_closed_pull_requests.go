package github

import (
	"context"
	"errors"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// ErrNoClosedPullRequestReader is why a read of closed pull requests failed for
// an installation that has no way to make it.
var ErrNoClosedPullRequestReader = errors.New("cannot read closed pull requests")

// ReadClosedPullRequests implements dashboard.ClosedPullRequestReader, as
// readByInstallation says.
func (m *Multi) ReadClosedPullRequests(ctx context.Context, repos []string, since time.Time) ([]dashboard.ClosedPullRequest, error) {
	return readByInstallation(m, repos, ErrNoClosedPullRequestReader, func(src dashboard.Source, own []string) ([]dashboard.ClosedPullRequest, bool, error) {
		r, ok := src.(dashboard.ClosedPullRequestReader)
		if !ok {
			return nil, false, nil
		}
		pulls, err := r.ReadClosedPullRequests(ctx, own, since)

		return pulls, true, err //nolint:wrapcheck // readByInstallation names the installation
	})
}
