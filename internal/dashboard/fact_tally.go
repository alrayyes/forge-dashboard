package dashboard

import (
	"cmp"
	"maps"
	"slices"
	"sync"
	"time"
)

// The comparisons are tallied a second time to be read back. What trust rests
// on lives on the Aggregator and starts over when a settings save replaces it;
// this tally is the Service's, so the report covers the life of the process.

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
}

// FieldDifference is how often one field differed.
type FieldDifference struct {
	Field    string `json:"field"`
	Differed int    `json:"differed"`
}

type factTallyEntry struct {
	agreed, differed int
	fields           map[string]int
}

type factTally struct {
	mu      sync.Mutex
	since   time.Time
	entries map[comparisonKey]factTallyEntry
}

func newFactTally(since time.Time) *factTally { return &factTally{since: since} }

// add counts one comparison. field is only kept for one that differed. A nil
// tally counts nothing, so a zero checkLedger stays ready.
func (t *factTally) add(key comparisonKey, field string, differs bool) {
	if t == nil {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.entries == nil {
		t.entries = map[comparisonKey]factTallyEntry{}
	}
	e := t.entries[key]
	if differs {
		e.differed++
		if e.fields == nil {
			e.fields = map[string]int{}
		}
		e.fields[field]++
	} else {
		e.agreed++
	}
	t.entries[key] = e
}

func (t *factTally) reset(since time.Time) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.since, t.entries = since, nil
}

// report is the tally ordered by forge, kind and field. No list in it is nil.
func (t *factTally) report() FactReport {
	t.mu.Lock()
	defer t.mu.Unlock()
	out := FactReport{Since: t.since, Comparisons: []FactKindCount{}}
	byForgeAndKind := func(a, b comparisonKey) int {
		return cmp.Or(cmp.Compare(a.forge, b.forge), cmp.Compare(a.kind, b.kind))
	}
	for _, key := range slices.SortedFunc(maps.Keys(t.entries), byForgeAndKind) {
		e := t.entries[key]
		fields := []FieldDifference{}
		for _, name := range slices.Sorted(maps.Keys(e.fields)) {
			fields = append(fields, FieldDifference{Field: name, Differed: e.fields[name]})
		}
		out.Comparisons = append(out.Comparisons, FactKindCount{
			Forge: key.forge, Kind: key.kind, Agreed: e.agreed, Differed: e.differed, DifferedFields: fields,
		})
	}

	return out
}

// comparedField names what a comparison set against the read. A kind with no
// name of its own goes by its kind.
func comparedField(c Comparison) string {
	switch c.Fact.Kind {
	case FactPush:
		return "commit"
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
func (a *Aggregator) FactReport() FactReport { return a.tally.report() }

// withFactTally has the Aggregator tally its comparisons into t.
func withFactTally(t *factTally) AggregatorOption {
	return func(a *Aggregator) { a.tally = t }
}

// FactReport is how reads compared with webhook facts since the process
// started. It reads memory only, with or without an Aggregator running.
func (s *Service) FactReport() FactReport { return s.tally.report() }
