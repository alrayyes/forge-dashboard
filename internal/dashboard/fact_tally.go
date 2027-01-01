package dashboard

import (
	"cmp"
	"context"
	"log/slog"
	"maps"
	"slices"
	"sync"
	"time"
)

// Comparisons are counted per forge and kind of fact. The one count is both
// what trust rests on and what the owner reads back. It belongs to a
// connection: it is kept under the credential label across restarts and
// settings saves, and another connection starts from zero.

// FactReport is how reads compared with webhook facts since Since.
type FactReport struct {
	Since time.Time `json:"since"`
	// Comparisons has no entry for a forge and kind never compared.
	Comparisons []FactKindCount `json:"comparisons"`
}

// FactKindCount is how often a read agreed with one forge's facts of one kind,
// and how often it differed.
type FactKindCount struct {
	Forge          Forge             `json:"forge"`
	Kind           FactKind          `json:"kind"`
	Agreed         int               `json:"agreed"`
	Differed       int               `json:"differed"`
	DifferedFields []FieldDifference `json:"differedFields"`
	// PullRequestHeads and PullRequestBases are, of a push, the comparisons
	// with a pull request's head and with its base commit, which are what trust
	// rests on. Nil for another kind, and until one was made.
	PullRequestHeads *FactComparisonCount `json:"pullRequestHeads,omitempty"`
	PullRequestBases *FactComparisonCount `json:"pullRequestBases,omitempty"`
}

// FieldDifference is how often one field differed.
type FieldDifference struct {
	Field    string `json:"field"`
	Differed int    `json:"differed"`
}

// FactCount is the saved record of one kind of one connection's facts.
type FactCount struct {
	Kind FactKind
	// Rule is how the kind was compared when counted (comparisonRevisions).
	Rule             int
	Agreed, Differed int
	// Fields is how often each field differed.
	Fields map[string]int
	// Since is when counting began.
	Since time.Time
}

// FactCountStore keeps the counts across restarts, keyed by forge, credential
// label and kind. The label holds no secret.
type FactCountStore interface {
	LoadFactCounts(ctx context.Context, forge Forge, credential string) ([]FactCount, error)
	SaveFactCount(ctx context.Context, forge Forge, credential string, count FactCount) error
}

// comparisonRevisions is raised for a kind in the release that changes how it
// is compared, so counts made the old way are not used. A kind not listed is at
// 0. Raising FactPush, FactReview or FactComment covers their subsets too.
var comparisonRevisions = map[FactKind]int{}

// forgeComparisonRevisions is the same for a change to how one forge's facts of
// a kind are compared, which leaves the other forge's counts standing.
var forgeComparisonRevisions = map[comparisonKey]int{
	// A run started again is no longer a difference (#8233).
	{ForgeForgejo, FactCheck}: 1,
	// The read's newest comment was the oldest one (#8233).
	{ForgeForgejo, FactComment}: 1,
	// A newer push is taken back, and a read at the commit before the push
	// is no longer a difference (#8317, #8581). Then several newer pushes are
	// taken back too (#8824).
	{ForgeForgejo, FactPush}: 2,
	// Several newer pushes are taken back too (#8824).
	{ForgeGitHub, FactPush}: 1,
	// A rerun whose attempt wasn't said counted as a difference (#9242).
	{ForgeGitHub, FactCheck}: 1,
}

type comparisonKey struct {
	forge Forge
	kind  FactKind
}

// comparisonLog holds the counts. The zero value counts in memory only.
type comparisonLog struct {
	mu     sync.Mutex
	counts map[comparisonKey]FactComparisonCount
	fields map[comparisonKey]map[string]int
	since  map[comparisonKey]time.Time
	// connections is the credential label of each forge being counted.
	connections map[Forge]string
	// unread holds the forges whose saved counts could not be loaded. Nothing
	// is saved for them, so a recorded difference is not overwritten, and none
	// of them is trusted, since that difference can't be seen.
	unread    map[Forge]bool
	started   time.Time
	store     FactCountStore
	revisions map[FactKind]int
	// dirty is the newest count of each record not yet saved.
	dirty map[savedKey]FactCount
	// saving keeps writes in the order of the counts they carry. It is taken
	// before mu, never after.
	saving sync.Mutex
}

type savedKey struct {
	comparisonKey

	credential string
}

func newComparisonLog(started time.Time, store FactCountStore) *comparisonLog {
	return &comparisonLog{started: started, store: store, revisions: comparisonRevisions}
}

func (l *comparisonLog) rule(key comparisonKey) int {
	of := func(kind FactKind) int {
		return l.revisions[kind] + forgeComparisonRevisions[comparisonKey{key.forge, kind}]
	}
	switch key.kind {
	case factPushHead, factPushBase:
		return of(key.kind) + of(FactPush)
	case factReviewVerdict, factRequestedChanges:
		return of(key.kind) + of(FactReview)
	case factIssueComment:
		return of(key.kind) + of(FactComment)
	default:
		return of(key.kind)
	}
}

// use makes connections the ones counted. A forge whose credential is the same
// keeps its counts; any other drops them and loads what its own was saved with.
func (l *comparisonLog) use(ctx context.Context, connections map[Forge]string) {
	l.mu.Lock()
	defer l.mu.Unlock()

	kept := func(forge Forge) bool {
		now, ok := connections[forge]
		before, had := l.connections[forge]

		return ok && had && now == before && !l.unread[forge]
	}
	maps.DeleteFunc(l.counts, func(k comparisonKey, _ FactComparisonCount) bool { return !kept(k.forge) })
	maps.DeleteFunc(l.fields, func(k comparisonKey, _ map[string]int) bool { return !kept(k.forge) })
	maps.DeleteFunc(l.since, func(k comparisonKey, _ time.Time) bool { return !kept(k.forge) })

	unread := map[Forge]bool{}
	for forge, credential := range connections {
		if kept(forge) || l.store == nil || credential == "" {
			continue
		}
		saved, err := l.store.LoadFactCounts(ctx, forge, credential)
		if err != nil {
			slog.Warn("saved fact comparisons unreadable, counting in memory only", "forge", forge, "error", err)
			unread[forge] = true

			continue
		}
		for _, c := range saved {
			if c.Rule == l.rule(comparisonKey{forge, c.Kind}) {
				l.putLocked(comparisonKey{forge, c.Kind}, c)
			}
		}
	}
	l.connections, l.unread = maps.Clone(connections), unread
}

func (l *comparisonLog) putLocked(key comparisonKey, c FactCount) {
	if l.counts == nil {
		l.counts = map[comparisonKey]FactComparisonCount{}
	}
	if l.fields == nil {
		l.fields = map[comparisonKey]map[string]int{}
	}
	if l.since == nil {
		l.since = map[comparisonKey]time.Time{}
	}
	l.counts[key] = FactComparisonCount{Agreed: c.Agreed, Differed: c.Differed}
	l.fields[key] = c.Fields
	l.since[key] = c.Since
}

// add counts one comparison made by reading with credential. A read made with a
// connection since replaced counts for nothing. field is only kept for one that
// differed. It writes nothing, so callers may hold their own locks; they call
// flush once those are released.
func (l *comparisonLog) add(credential string, key comparisonKey, field string, differs bool) {
	l.mu.Lock()
	defer l.mu.Unlock()

	if l.connections[key.forge] != credential {
		return
	}
	n := l.counts[key]
	c := FactCount{
		Kind: key.kind, Rule: l.rule(key), Agreed: n.Agreed, Differed: n.Differed,
		Fields: maps.Clone(l.fields[key]), Since: l.since[key],
	}
	if c.Since.IsZero() {
		c.Since = l.started
	}
	switch {
	case !differs:
		c.Agreed++
	case field == "":
		c.Differed++
	default:
		c.Differed++
		if c.Fields == nil {
			c.Fields = map[string]int{}
		}
		c.Fields[field]++
	}
	l.putLocked(key, c)

	if l.store == nil || credential == "" || l.unread[key.forge] {
		return
	}
	if l.dirty == nil {
		l.dirty = map[savedKey]FactCount{}
	}
	l.dirty[savedKey{key, credential}] = c
}

// retract takes back one count add made: a difference, with the field it was
// kept under. A comparison that agreed was never taken back, and a count never
// falls below nothing. Like add, it writes nothing until flush.
func (l *comparisonLog) retract(credential string, key comparisonKey, field string, differed bool) {
	l.mu.Lock()
	defer l.mu.Unlock()

	if !differed || l.connections[key.forge] != credential || l.counts[key].Differed == 0 {
		return
	}
	n := l.counts[key]
	c := FactCount{
		Kind: key.kind, Rule: l.rule(key), Agreed: n.Agreed, Differed: n.Differed - 1,
		Fields: maps.Clone(l.fields[key]), Since: l.since[key],
	}
	if field != "" && c.Fields[field] > 0 {
		c.Fields[field]--
		if c.Fields[field] == 0 {
			delete(c.Fields, field)
		}
	}
	l.putLocked(key, c)

	if l.store == nil || credential == "" || l.unread[key.forge] {
		return
	}
	if l.dirty == nil {
		l.dirty = map[savedKey]FactCount{}
	}
	l.dirty[savedKey{key, credential}] = c
}

// flush saves what add counted.
func (l *comparisonLog) flush() {
	l.saving.Lock()
	defer l.saving.Unlock()

	l.mu.Lock()
	dirty := l.dirty
	l.dirty = nil
	l.mu.Unlock()

	for key, c := range dirty {
		if err := l.store.SaveFactCount(context.Background(), key.forge, key.credential, c); err != nil {
			slog.Warn("could not save a fact comparison", "forge", key.forge, "kind", key.kind, "error", err)
		}
	}
}

// remove calls remove, which deletes what is saved for forge, with no save
// running. Once it succeeds the forge's counts are dropped and nothing more is
// counted for it until use names a connection again.
func (l *comparisonLog) remove(forge Forge, remove func() error) error {
	l.saving.Lock()
	defer l.saving.Unlock()

	if err := remove(); err != nil {
		return err
	}

	l.mu.Lock()
	defer l.mu.Unlock()

	delete(l.connections, forge)
	delete(l.unread, forge)
	maps.DeleteFunc(l.counts, func(k comparisonKey, _ FactComparisonCount) bool { return k.forge == forge })
	maps.DeleteFunc(l.fields, func(k comparisonKey, _ map[string]int) bool { return k.forge == forge })
	maps.DeleteFunc(l.since, func(k comparisonKey, _ time.Time) bool { return k.forge == forge })
	maps.DeleteFunc(l.dirty, func(k savedKey, _ FactCount) bool { return k.forge == forge })

	return nil
}

func (l *comparisonLog) count(forge Forge, kind FactKind) FactComparisonCount {
	l.mu.Lock()
	defer l.mu.Unlock()

	return l.counts[comparisonKey{forge, kind}]
}

// report is the counts ordered by forge, kind and field. The subsets only trust
// uses are no kinds of their own: those of a push are on its row. No list in it
// is nil.
func (l *comparisonLog) report() FactReport {
	l.mu.Lock()
	defer l.mu.Unlock()

	out := FactReport{Since: l.started, Comparisons: []FactKindCount{}}
	byForgeAndKind := func(a, b comparisonKey) int {
		return cmp.Or(cmp.Compare(a.forge, b.forge), cmp.Compare(a.kind, b.kind))
	}
	for _, key := range slices.SortedFunc(maps.Keys(l.counts), byForgeAndKind) {
		if key.kind == factPushHead || key.kind == factPushBase || key.kind == factReviewVerdict || key.kind == factRequestedChanges {
			continue
		}
		if at := l.since[key]; !at.IsZero() && at.Before(out.Since) {
			out.Since = at
		}
		fields := []FieldDifference{}
		for _, name := range slices.Sorted(maps.Keys(l.fields[key])) {
			fields = append(fields, FieldDifference{Field: name, Differed: l.fields[key][name]})
		}
		n := l.counts[key]
		row := FactKindCount{Forge: key.forge, Kind: key.kind, Agreed: n.Agreed, Differed: n.Differed, DifferedFields: fields}
		if key.kind == FactPush {
			row.PullRequestHeads = l.subsetLocked(comparisonKey{key.forge, factPushHead})
			row.PullRequestBases = l.subsetLocked(comparisonKey{key.forge, factPushBase})
		}
		out.Comparisons = append(out.Comparisons, row)
	}

	return out
}

// subsetLocked is the count of key, nil when nothing was counted under it.
func (l *comparisonLog) subsetLocked(key comparisonKey) *FactComparisonCount {
	n, ok := l.counts[key]
	if !ok {
		return nil
	}

	return &n
}

// comparedField names what a comparison set against the read. A kind with no
// name of its own goes by its kind.
func comparedField(c Comparison) string {
	if c.Field != "" {
		return c.Field
	}
	switch c.Fact.Kind {
	case FactPush:
		return pushField(c)
	case FactRelease, FactReleaseRemoved:
		return "release"
	case FactAdvisory:
		return "severity"
	case FactBranchRule:
		return "upToDate"
	case FactVisibility:
		return "visibility"
	case FactPullRequestLabels, FactIssueLabels:
		return "labels"
	case FactPullRequestTitle, FactIssueTitle:
		return "title"
	case FactPullRequestClosed, FactPullRequestMerged, FactPullRequestReopened, FactIssueClosed, FactIssueReopened:
		return "state"
	case FactReview, FactComment:
		return conversationField(c)
	default:
		return string(c.Fact.Kind)
	}
}

// pushField names the row a push was set against, and the cause when one is
// known: a read still at the commit before the push is behind it, and one at a
// tip further back holds an earlier one.
func pushField(c Comparison) string {
	field := "head commit"
	switch {
	case c.Row == ItemMainBranch:
		field = "main commit"
	case c.Base:
		field = "base commit"
	}
	switch {
	case c.Behind:
		field += " behind"
	case c.Earlier:
		field += " earlier"
	}

	return field
}

// conversationField is comparedField for a review or a comment.
func conversationField(c Comparison) string {
	switch {
	case c.Fact.byVerdict():
		return "verdict"
	case c.Row == ItemIssueRow:
		return "updatedAt"
	default:
		return "lastCommentAt"
	}
}

// FactReport is how reads compared with webhook facts since counting began.
func (a *Aggregator) FactReport() FactReport { return a.comparisons.report() }

// withComparisonLog has the Aggregator count its comparisons into l.
func withComparisonLog(l *comparisonLog) AggregatorOption {
	return func(a *Aggregator) { a.comparisons = l }
}

// connections is the credential label of each source's forge.
func (a *Aggregator) connections() map[Forge]string {
	out := map[Forge]string{}
	for _, src := range a.sources {
		out[src.Forge()] = a.credentialFor(src.Forge())
	}

	return out
}

// SetFactCountStore keeps the fact comparisons in store across restarts. Call
// once, before the first Ensure.
func (s *Service) SetFactCountStore(store FactCountStore) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.facts = newComparisonLog(s.now(), store)
}

// RemoveFactCounts calls remove, which deletes what is saved for forge, so
// that a comparison still being made can't save a count again.
func (s *Service) RemoveFactCounts(forge Forge, remove func() error) error {
	s.mu.Lock()
	facts := s.facts
	s.mu.Unlock()

	return facts.remove(forge, remove)
}

// FactReport is how reads compared with the webhook facts of the connections in
// use. It reads memory only, with or without an Aggregator running.
func (s *Service) FactReport() FactReport {
	s.mu.Lock()
	facts := s.facts
	s.mu.Unlock()

	return facts.report()
}
