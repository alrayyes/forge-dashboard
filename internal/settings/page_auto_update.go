package settings

import (
	"context"
	"fmt"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// pageAutoUpdateSchema keeps the pages whose auto-update setting is on: a row
// is on, no row is off.
const pageAutoUpdateSchema = `
	CREATE TABLE IF NOT EXISTS page_auto_update (
		page TEXT PRIMARY KEY CHECK (page IN ('pullRequests', 'bots'))
	);
`

// SetPageAutoUpdate turns one page's setting on or off. It changes no
// repository's or pull request's own choice.
func (s *Store) SetPageAutoUpdate(ctx context.Context, page dashboard.Page, enabled bool) error {
	query := "DELETE FROM page_auto_update WHERE page = ?"
	if enabled {
		query = "INSERT INTO page_auto_update (page) VALUES (?) ON CONFLICT (page) DO NOTHING"
	}
	if _, err := s.db.ExecContext(ctx, query, page); err != nil {
		return fmt.Errorf("settings: set the page auto-update: %w", err)
	}

	return nil
}

// PageAutoUpdate is the page settings as they stand, with the repositories
// whose pull requests are ignored.
func (s *Store) PageAutoUpdate(ctx context.Context) (dashboard.PageAutoUpdate, error) {
	var page dashboard.PageAutoUpdate
	err := s.db.QueryRowContext(ctx, `
		SELECT EXISTS (SELECT 1 FROM page_auto_update WHERE page = ?),
		       EXISTS (SELECT 1 FROM page_auto_update WHERE page = ?)`,
		dashboard.PagePullRequests, dashboard.PageBots).Scan(&page.PullRequests, &page.Bots)
	if err != nil {
		return dashboard.PageAutoUpdate{}, fmt.Errorf("settings: read the page auto-update: %w", err)
	}
	// With both pages off the ignored repositories decide nothing.
	if !page.On() {
		return page, nil
	}
	ignored, err := s.IgnoredRepos(ctx)
	if err != nil {
		return dashboard.PageAutoUpdate{}, err
	}
	page.Ignored = map[string]bool{}
	for key, scope := range ignored {
		if scope.PRs {
			page.Ignored[key] = true
		}
	}

	return page, nil
}
