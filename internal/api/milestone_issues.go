package api

import (
	"cmp"
	"context"
	"errors"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// milestoneIssuesKind is the kind one page of a milestone's issues is kept as.
const milestoneIssuesKind = "milestone-issues"

// Relations of a pull request to an issue, as the milestone issues reply names
// them. The overview row's own relation for a reference is "refs".
const (
	linkCloses     = "closes"
	linkReferences = "references"
	linkMentions   = "mentions"
)

// milestoneIssuesResponse is components.schemas.MilestoneIssues.
type milestoneIssuesResponse struct {
	dashboard.DetailsFreshness
	Repo      string                    `json:"repo"`
	Milestone dashboard.MilestoneHeader `json:"milestone"`
	OpenCount int                       `json:"openCount"`
	// ClosedCount is nil while Complete is false: the board holds no closed issue.
	ClosedCount  *int                         `json:"closedCount"`
	Complete     bool                         `json:"complete"`
	Items        []milestoneIssueView         `json:"items"`
	PullRequests map[string]linkedPullRequest `json:"pullRequests"`
	NextCursor   *string                      `json:"nextCursor"`
	MoreURL      *string                      `json:"moreUrl"`
}

// milestoneIssueView is components.schemas.MilestoneIssue: an issue as the
// overview draws it, with its pull requests as one list of links.
type milestoneIssueView struct {
	dashboard.MilestoneIssue
	AuthorIsMe *bool `json:"authorIsMe,omitempty"`
	// LastCommentIsMe is the board issue's own fact (see issueView).
	LastCommentIsMe *bool                      `json:"lastCommentIsMe,omitempty"`
	Housekeeping    bool                       `json:"housekeeping"`
	ShippedIn       []dashboard.ShippedRelease `json:"shippedIn"`
	AuthorURL       string                     `json:"authorUrl"`
	Linked          []milestoneIssueLink       `json:"linked"`
}

// milestoneIssueLink is components.schemas.MilestoneIssueLink.
type milestoneIssueLink struct {
	Key      string `json:"key"`
	Relation string `json:"relation"`
}

// handleMilestoneIssues serves one page of one milestone's issues, open and
// closed, for the milestone dialog. A GET that reads the forge on demand, once
// per open dialog, and never feeds the snapshot: a closed issue is not board
// data. The forge's read is kept, and the pull requests that link to each issue
// are joined from the snapshot on every answer, so a kept read never holds an
// old CI status.
func handleMilestoneIssues(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		req, serr := parseMilestoneIssues(r.PathValue("forge"), r.PathValue("owner")+"/"+r.PathValue("repo"), r.PathValue("number"), r.URL.Query())
		if serr != nil {
			serr.write(w, r)

			return
		}
		read, serr := readMilestoneIssuesFor(r.Context(), deps, req, cachedOnly(r))
		if board, ok := boardAnswer(r, deps, req, serr); ok {
			writeJSON(w, http.StatusOK, board)

			return
		}
		if serr != nil {
			serr.write(w, r)

			return
		}
		writeJSON(w, http.StatusOK, joinMilestoneIssues(r.Context(), deps, req.state, read))
	}
}

// readMilestoneIssuesFor is one page of a milestone's issues, read from the
// forge or, where cached, from the last read kept.
func readMilestoneIssuesFor(ctx context.Context, deps Deps, req milestoneIssuesRequest, cached bool) (dashboard.MilestoneIssuesRead, *statusError) {
	var none dashboard.MilestoneIssuesRead
	src, _, serr := lookupForgeSource(ctx, deps, req.forge)
	if serr != nil {
		return none, serr
	}
	reader, serr := capabilityFor[dashboard.MilestoneIssueReader](src, req.forge, "doesn't support reading a milestone's issues")
	if serr != nil {
		return none, serr
	}

	ref := settings.DetailsRef{
		Forge: req.forge, Kind: milestoneIssuesKind, Repo: req.fullName,
		ID: strconv.Itoa(req.number) + ":" + string(req.state) + ":" + strconv.Itoa(req.limit) + ":" + req.cursor,
	}
	var ended dashboard.MilestoneIssuesRead
	read, serr := readDetails(ctx, deps, ref, cached, milestoneIssuesFreshness, func() (dashboard.MilestoneIssuesRead, *statusError) {
		page, perr := readMilestonePage(ctx, deps, src, reader, req)
		if errors.Is(perr, errPastTheLast) {
			ended = page
		}

		return page, perr
	})
	if errors.Is(serr, errPastTheLast) {
		// The list ended where the client was: an empty last page. Nothing
		// is saved, since a cursor nobody was given is not a read worth keeping.
		ended.NextCursor, ended.MoreURL = nil, nil
		ended.ReadAt = time.Now().UTC().Format(time.RFC3339)

		return ended, nil
	}

	return read, serr
}

// readMilestonePage asks the forge for one page and says what an answer to the
// request is.
func readMilestonePage(ctx context.Context, deps Deps, src dashboard.Source, reader dashboard.MilestoneIssueReader, req milestoneIssuesRequest) (dashboard.MilestoneIssuesRead, *statusError) {
	read, err := reader.GetMilestoneIssues(ctx, req.owner, req.name, req.number, req.state, req.cursor, req.limit)
	if err != nil {
		if errors.Is(err, dashboard.ErrInvalidCursor) {
			return read, &statusError{status: http.StatusBadRequest, message: badCursor}
		}
		warnReadFailed("milestone issues fetch failed", src, req.owner, req.name, "forge", req.forge, "repo", req.fullName, "number", req.number, "error", err)

		return read, forgeReadErrorFor(ctx, deps, src, req.owner, req.name, err)
	}
	if req.cursor != "" && len(read.Items) == 0 {
		return read, errPastTheLast
	}

	return read, nil
}

// errPastTheLast marks a page past the last issue, from a cursor that issues
// closing moved off the end (or that nobody was given). It isn't a failure: the
// handler answers it with an empty last page, and readDetails doesn't save it.
var errPastTheLast = &statusError{status: http.StatusOK, message: "no issues past this cursor"}

// milestoneIssuesRequest is a request's path and query, checked.
type milestoneIssuesRequest struct {
	forge, fullName, owner, name string
	number, limit                int
	state                        dashboard.MilestoneIssueState
	cursor                       string
}

func parseMilestoneIssues(forge, fullName, number string, query url.Values) (milestoneIssuesRequest, *statusError) {
	bad := func(message string) (milestoneIssuesRequest, *statusError) {
		return milestoneIssuesRequest{}, &statusError{status: http.StatusBadRequest, message: message}
	}
	req := milestoneIssuesRequest{forge: forge, fullName: fullName}
	var ok bool
	var err error
	if req.number, err = strconv.Atoi(number); err != nil || req.number < 1 {
		return bad("number must be a positive integer")
	}
	if req.owner, req.name, ok = splitFullName(req.fullName); !ok {
		return bad(`the repository must be "owner/repo"`)
	}
	if req.limit, ok = milestonePageSize(query.Get("limit")); !ok {
		return bad("limit must be an integer from 1 to " + strconv.Itoa(dashboard.MaxMilestoneIssues))
	}
	if req.state, ok = dashboard.ParseMilestoneIssueState(query.Get("state")); !ok {
		return bad("state must be open, closed or all")
	}
	if req.cursor, ok = cursorForState(query.Get("cursor"), req.state); !ok {
		return bad(badCursor)
	}

	return req, nil
}

// milestonePageSize reads limit: 30 when absent, otherwise 1 to the cap.
func milestonePageSize(raw string) (int, bool) {
	if raw == "" {
		return dashboard.DefaultMilestoneIssues, true
	}
	n, err := strconv.Atoi(raw)

	return n, err == nil && n >= 1 && n <= dashboard.MaxMilestoneIssues
}

func milestoneIssuesFreshness(d *dashboard.MilestoneIssuesRead) *dashboard.DetailsFreshness {
	return &d.DetailsFreshness
}

// joinMilestoneIssues adds each item's linked pull requests, from the open ones
// the snapshot holds, with no forge call.
func joinMilestoneIssues(ctx context.Context, deps Deps, state dashboard.MilestoneIssueState, read dashboard.MilestoneIssuesRead) milestoneIssuesResponse {
	warmUpAggregator(ctx, deps)
	deps.Service.WaitFirstRefresh(ctx, deps.firstLoadWait())
	snap := deps.Service.Get()
	board := loadBoardSettings(ctx, deps)

	visible := make([]dashboard.PullRequest, 0, len(snap.PullRequests))
	for _, pr := range snap.PullRequests {
		if !board.ignored[settings.WebhookDeliveryKey(string(pr.Forge), pr.Repo)].PRs {
			visible = append(visible, pr)
		}
	}
	closing := dashboard.PullRequestsClosing(visible)
	referencing := dashboard.PullRequestsReferencing(visible)
	mentioning := dashboard.PullRequestsMentioning(visible)

	cited := map[string]dashboard.PullRequest{}
	items := make([]milestoneIssueView, 0, len(read.Items))
	for _, item := range read.Items {
		links := linksFor(item.Issue, closing, referencing, mentioning, cited)
		item.AuthorIsBot = dashboard.IsBotAuthor(item.Author, item.AuthorIsBot, board.renovateAuthors)
		items = append(items, milestoneIssueView{
			MilestoneIssue:  item,
			AuthorIsMe:      authorIsMe(item.Author, board.logins[item.Forge]),
			LastCommentIsMe: authorIsMe(item.LastCommentBy, board.logins[item.Forge]),
			Housekeeping:    dashboard.IsHousekeepingIssue(item.Issue),
			AuthorURL:       dashboard.ProfileURL(item.Forge, dashboard.WebBase(item.URL, item.Repo), item.Author),
			Linked:          links,
			ShippedIn:       board.shipped.For(item.Forge, item.Repo, item.Number),
		})
	}

	pulls := make(map[string]linkedPullRequest, len(cited))
	for key, pr := range cited {
		pulls[key] = board.pullRequestPills([]dashboard.PullRequest{pr})[0]
	}

	return milestoneIssuesResponse{
		DetailsFreshness: read.DetailsFreshness,
		Repo:             read.Repo,
		Milestone:        read.Milestone,
		OpenCount:        read.OpenCount,
		ClosedCount:      &read.ClosedCount,
		Complete:         true,
		Items:            items,
		PullRequests:     pulls,
		NextCursor:       stateCursor(read.NextCursor, state),
		MoreURL:          read.MoreURL,
	}
}

// linksFor lists the open pull requests tied to an issue, one link each under
// the strongest relation, and records them in cited.
func linksFor(issue dashboard.Issue, closing, referencing, mentioning dashboard.ClosingIndex, cited map[string]dashboard.PullRequest) []milestoneIssueLink {
	links := []milestoneIssueLink{}
	seen := map[string]bool{}
	for _, group := range []struct {
		relation string
		prs      []dashboard.PullRequest
	}{
		{linkCloses, closing.For(issue)},
		{linkReferences, referencing.For(issue)},
		{linkMentions, mentioning.For(issue)},
	} {
		for _, pr := range group.prs {
			key := dashboard.PullRequestFeedKey(pr.Forge, pr.Repo, pr.Number)
			if seen[key] {
				continue
			}
			seen[key] = true
			cited[key] = pr
			links = append(links, milestoneIssueLink{Key: key, Relation: group.relation})
		}
	}
	slices.SortStableFunc(links, func(a, b milestoneIssueLink) int { return cmp.Compare(a.Key, b.Key) })

	return links
}

const badCursor = "cursor isn't one this milestone gave for this state"

// cursorForState reads a cursor off the query: "<state>:<the forge's cursor>".
// A cursor only works with the state it came from, so one for another state,
// or one with no state, is not valid. Empty asks for the first page.
func cursorForState(raw string, state dashboard.MilestoneIssueState) (string, bool) {
	if raw == "" {
		return "", true
	}

	return strings.CutPrefix(raw, string(state)+":")
}

// stateCursor is the cursor a reader gave, marked with the state it is for.
func stateCursor(next *string, state dashboard.MilestoneIssueState) *string {
	if next == nil {
		return nil
	}
	marked := string(state) + ":" + *next

	return &marked
}
