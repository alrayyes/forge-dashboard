package github

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	ghsdk "github.com/google/go-github/v75/github"
)

const (
	// heavyMemory is how long a smaller batch size, or a repo that could not be
	// read on its own, is remembered before it is tried again.
	heavyMemory = time.Hour

	// splitBudget is how long after it began a repository read that met a
	// refusal may still send a query. A refresh is given up after three minutes
	// (the Aggregator's fetch deadline) and everything it read is then thrown
	// away, so this leaves room for one last query of up to 30 seconds and for
	// the reads that follow.
	splitBudget = 90 * time.Second
)

// heavyRepos is what a Client learned about queries GitHub would not run.
type heavyRepos struct {
	// now stands in for time.Now; only the package's own tests set it.
	now func() time.Time

	mu     sync.Mutex
	size   int
	sizeAt time.Time
	repos  map[string]unreadRepo
}

type unreadRepo struct {
	at  time.Time
	err error
}

func (h *heavyRepos) clock() time.Time {
	if h.now != nil {
		return h.now()
	}

	return time.Now()
}

func (h *heavyRepos) batchSize() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.size == 0 || h.clock().Sub(h.sizeAt) >= heavyMemory {
		return appRepoBatchSize
	}

	return h.size
}

func (h *heavyRepos) shrink(size int) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.size, h.sizeAt = size, h.clock()
}

// sort splits candidates into those to batch, those to try on their own
// because they could not be read a while ago, and those left out for now.
func (h *heavyRepos) sort(candidates []*ghsdk.Repository) (batched, alone []*ghsdk.Repository, leftOut []graphqlRepo) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, r := range candidates {
		known, ok := h.repos[fullNameOf(r)]
		switch {
		case !ok:
			batched = append(batched, r)
		case h.clock().Sub(known.at) >= heavyMemory:
			alone = append(alone, r)
		default:
			leftOut = append(leftOut, refusedRepo(r, known.err))
		}
	}

	return batched, alone, leftOut
}

func (h *heavyRepos) remember(failed map[string]error, read []string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, name := range read {
		delete(h.repos, name)
	}
	if h.repos == nil {
		h.repos = make(map[string]unreadRepo)
	}
	for name, err := range failed {
		h.repos[name] = unreadRepo{at: h.clock(), err: err}
	}
}

func fullNameOf(r *ghsdk.Repository) string {
	return r.GetOwner().GetLogin() + "/" + r.GetName()
}

// repoRead is one pass over the candidate repos.
type repoRead struct {
	client    *Client
	since     *time.Time
	started   time.Time
	repos     []graphqlRepo
	rateLimit *dashboard.RateLimit
	// refusal is the first query that was too heavy to answer, nil while
	// none was.
	refusal error
	// failed holds the repos that could not be read even on their own.
	failed map[string]error
	read   []string
	// many is whether a query that times out can be narrowed to some of the
	// repos this pass reads, or is one already known to be slow.
	many bool
}

// splitting is what happened to the one batch being read.
type splitting struct {
	largestRead    int
	smallestFailed int
	isolated       bool
}

func (c *Client) fetchRepoBatchesUntagged(ctx context.Context, candidates []*ghsdk.Repository, since *time.Time) ([]graphqlRepo, *dashboard.RateLimit, error) {
	r := &repoRead{client: c, since: since, started: c.heavy.clock(), failed: map[string]error{}}
	batched, alone, leftOut := c.heavy.sort(candidates)
	r.many = len(batched) > 1 || len(alone) > 0

	for start := 0; start < len(batched); {
		end := min(start+c.heavy.batchSize(), len(batched))
		if err := r.batch(ctx, batched[start:end]); err != nil {
			return nil, r.rateLimit, err
		}
		start = end
	}
	// Last, so that trying one again can't cost the others their turn.
	for _, repo := range alone {
		if err := r.batch(ctx, []*ghsdk.Repository{repo}); err != nil {
			return nil, r.rateLimit, err
		}
	}

	// With nothing read at all the trouble may not be the repos', so none is
	// blamed for it.
	if len(r.read) > 0 {
		c.heavy.remember(r.failed, r.read)
	}

	return append(r.repos, leftOut...), r.rateLimit, nil
}

// batch reads one batch and remembers the size it took, when it had to be
// split and no single repo explains why.
func (r *repoRead) batch(ctx context.Context, batch []*ghsdk.Repository) error {
	var s splitting
	if err := r.split(ctx, batch, &s); err != nil {
		return err
	}
	if s.smallestFailed > 0 && !s.isolated {
		size := s.largestRead
		if size == 0 {
			size = max(s.smallestFailed/2, 1)
		}
		r.client.heavy.shrink(size)
	}

	return nil
}

// split reads batch. One GitHub refuses as too heavy, or does not answer in
// time, is read again as two halves, down to a single repo. A repo that fails
// even then, or that there is no time left for, comes back marked, with
// nothing but its identity (#6364). A refused reply can carry partial data,
// which is not used.
func (r *repoRead) split(ctx context.Context, batch []*ghsdk.Repository, s *splitting) error {
	if r.refusal != nil && r.outOfTime(ctx) {
		r.mark(batch, r.refusal)

		return nil
	}

	repos, err := r.query(ctx, batch)
	switch {
	case err == nil:
		s.largestRead = max(s.largestRead, len(batch))
		r.repos = append(r.repos, repos...)
		for _, repo := range batch {
			r.read = append(r.read, fullNameOf(repo))
		}

		return nil
	case !r.tooMuch(ctx, err):
		return err
	}

	if r.refusal == nil {
		r.refusal = err
	}
	if len(batch) == 1 {
		slog.Warn("github could not read one repository on its own", "repo", fullNameOf(batch[0]), "error", err)
		s.isolated = true
		r.failed[fullNameOf(batch[0])] = err
		r.mark(batch, err)

		return nil
	}
	slog.Warn("github refused a repository batch as too heavy, reading it in halves", "repositories", len(batch), "error", err)
	if s.smallestFailed == 0 || len(batch) < s.smallestFailed {
		s.smallestFailed = len(batch)
	}
	middle := len(batch) / 2
	if err := r.split(ctx, batch[:middle], s); err != nil {
		return err
	}

	return r.split(ctx, batch[middle:], s)
}

// tooMuch reports whether a smaller query may pass where this one failed.
func (r *repoRead) tooMuch(ctx context.Context, err error) bool {
	apiErr, ok := errors.AsType[*apiError](err)
	if !ok || ctx.Err() != nil {
		return false
	}

	return apiErr.tooHeavy || (r.many && apiErr.fault == dashboard.FaultTimeout)
}

func (r *repoRead) outOfTime(ctx context.Context) bool {
	now := r.client.heavy.clock()
	if deadline, ok := ctx.Deadline(); ok && deadline.Sub(now) < splitBudget/2 {
		return true
	}

	return now.Sub(r.started) >= splitBudget
}

func (r *repoRead) mark(batch []*ghsdk.Repository, err error) {
	for _, repo := range batch {
		r.repos = append(r.repos, refusedRepo(repo, err))
	}
}

// query asks for batch once, or again after a failure a second try can cure.
// With other repos to read, a timeout is not one: the same query would take as
// long again.
func (r *repoRead) query(ctx context.Context, batch []*ghsdk.Repository) ([]graphqlRepo, error) {
	query, vars := buildAppRepoQuery(batch)
	vars["since"] = sinceVariable(r.since)

	retry := transientFailure
	if r.many {
		retry = func(err error) bool {
			apiErr, ok := errors.AsType[*apiError](err)

			return transientFailure(err) && ok && apiErr.fault != dashboard.FaultTimeout
		}
	}

	var raw json.RawMessage
	reply := graphqlReply{into: &raw}
	if _, err := r.client.graphqlRetrying(ctx, query, vars, nil, &reply, retry); err != nil {
		return nil, err
	}
	repos, rateLimit, err := decodeAppRepoBatch(raw, batch)
	if err != nil {
		reply.warn(ctx, err)

		return nil, err
	}
	if rateLimit != nil {
		r.rateLimit = rateLimit
		slog.Info("github graphql rate limit", "cost", rateLimit.Cost, "remaining", rateLimit.Remaining, "limit", rateLimit.Limit)
	}

	return repos, nil
}

// refusedRepo stands for a repo that could not be read: it stays tracked, and
// its rows are the ones from the last read of it.
func refusedRepo(r *ghsdk.Repository, err error) graphqlRepo {
	repo := graphqlRepo{Name: r.GetName(), URL: r.GetHTMLURL(), Visibility: r.GetVisibility(), ViewerPermission: "WRITE", refused: err}
	repo.Owner.Login = r.GetOwner().GetLogin()
	repo.Stars, repo.Forks = r.GetStargazersCount(), r.GetForksCount()

	return repo
}

// withoutRefused splits the repos that were read from those refused, and
// returns the first refusal.
func withoutRefused(repos []graphqlRepo) (read []graphqlRepo, refused []string, refusal error) {
	read = make([]graphqlRepo, 0, len(repos))
	for _, r := range repos {
		if r.refused == nil {
			read = append(read, r)

			continue
		}
		refused = append(refused, r.Owner.Login+"/"+r.Name)
		if refusal == nil {
			refusal = r.refused
		}
	}

	return read, refused, refusal
}
