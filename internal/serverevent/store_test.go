package serverevent_test

import (
	"context"
	"database/sql"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	_ "modernc.org/sqlite"
)

var t0 = time.Date(2026, 12, 11, 12, 0, 0, 0, time.UTC)

func newStore(t *testing.T, limits serverevent.Limits, clock func() time.Time) *serverevent.Store {
	t.Helper()

	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "events.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })

	s, err := serverevent.NewStore(db, limits, clock)
	require.NoError(t, err)
	require.NoError(t, s.Init(context.Background()))

	return s
}

func defaults() serverevent.Limits { return serverevent.DefaultLimits() }

func at(offset time.Duration, sev serverevent.Severity) serverevent.Event {
	return serverevent.Event{At: t0.Add(offset), Type: serverevent.TypeRequest, Severity: sev, Subject: "GET /api/v1/dashboard", Status: 200}
}

func TestRead_ReturnsOnlyTheRangeAtOrAboveTheSeverity_NewestLast(t *testing.T) {
	t.Parallel()
	s := newStore(t, defaults(), func() time.Time { return t0.Add(time.Hour) })
	ctx := context.Background()
	for _, e := range []serverevent.Event{
		at(-3*time.Hour, serverevent.SeverityWarn), // before the range
		at(-20*time.Minute, serverevent.SeverityInfo),
		at(-10*time.Minute, serverevent.SeverityError),
		at(-5*time.Minute, serverevent.SeverityWarn),
	} {
		require.NoError(t, s.Record(ctx, e))
	}

	page, err := s.Read(ctx, serverevent.Query{Since: t0.Add(-time.Hour), Until: t0, MinSeverity: serverevent.SeverityWarn})

	require.NoError(t, err)
	require.Len(t, page.Events, 2)
	assert.Equal(t, serverevent.SeverityError, page.Events[0].Severity)
	assert.Equal(t, serverevent.SeverityWarn, page.Events[1].Severity)
	assert.False(t, page.Cut)
}

func TestRead_FiltersByType(t *testing.T) {
	t.Parallel()
	s := newStore(t, defaults(), func() time.Time { return t0 })
	ctx := context.Background()
	require.NoError(t, s.Record(ctx, at(-time.Minute, serverevent.SeverityInfo)))
	require.NoError(t, s.Record(ctx, serverevent.Event{At: t0.Add(-time.Minute), Type: serverevent.TypeStream, Subject: "stream", Code: "client_gone"}))

	page, err := s.Read(ctx, serverevent.Query{Type: serverevent.TypeStream})

	require.NoError(t, err)
	require.Len(t, page.Events, 1)
	assert.Equal(t, "client_gone", page.Events[0].Code)
}

func TestRead_NoRangeOrOverTheCap_ReturnsTheNewestWindowAndSaysItWasCut(t *testing.T) {
	t.Parallel()
	limits := defaults()
	limits.MaxRead = 3
	s := newStore(t, limits, func() time.Time { return t0 })
	ctx := context.Background()
	for i := range 5 {
		require.NoError(t, s.Record(ctx, serverevent.Event{At: t0.Add(time.Duration(-5+i) * time.Minute), Type: serverevent.TypeRequest, Status: 200 + i}))
	}

	page, err := s.Read(ctx, serverevent.Query{Limit: 100})

	require.NoError(t, err)
	require.Len(t, page.Events, 3)
	assert.True(t, page.Cut)
	assert.Equal(t, []int{202, 203, 204}, []int{page.Events[0].Status, page.Events[1].Status, page.Events[2].Status})
}

func TestRead_ARangeOlderThanTheOldestKeptEventIsCutAndNamesTheEarliest(t *testing.T) {
	t.Parallel()
	s := newStore(t, defaults(), func() time.Time { return t0 })
	ctx := context.Background()
	require.NoError(t, s.Record(ctx, at(-time.Hour, serverevent.SeverityInfo)))

	page, err := s.Read(ctx, serverevent.Query{Since: t0.Add(-48 * time.Hour)})

	require.NoError(t, err)
	assert.True(t, page.Cut)
	assert.Equal(t, t0.Add(-time.Hour), page.Earliest)
}

func TestRecord_PrunesPastRetentionThenTheOldestRowsPastTheRowLimit(t *testing.T) {
	t.Parallel()
	limits := defaults()
	limits.Retention = 7 * 24 * time.Hour
	limits.MaxRows = 3
	now := t0
	s := newStore(t, limits, func() time.Time { return now })
	ctx := context.Background()
	for _, e := range []serverevent.Event{
		{At: t0.Add(-8 * 24 * time.Hour), Type: serverevent.TypeRequest, Status: 1}, // past retention
		{At: t0.Add(-6 * 24 * time.Hour), Type: serverevent.TypeRequest, Status: 2},
		{At: t0.Add(-5 * 24 * time.Hour), Type: serverevent.TypeRequest, Status: 3},
		{At: t0.Add(-4 * 24 * time.Hour), Type: serverevent.TypeRequest, Status: 4},
		{At: t0.Add(-3 * 24 * time.Hour), Type: serverevent.TypeRequest, Status: 5},
	} {
		require.NoError(t, s.Record(ctx, e))
	}

	require.NoError(t, s.Prune(ctx))
	page, err := s.Read(ctx, serverevent.Query{})

	require.NoError(t, err)
	var statuses []int
	for _, e := range page.Events {
		statuses = append(statuses, e.Status)
	}
	assert.Equal(t, []int{3, 4, 5}, statuses)
}

func TestRecord_PrunesAtMostOnceAMinute(t *testing.T) {
	t.Parallel()
	limits := defaults()
	limits.MaxRows = 1
	now := t0
	s := newStore(t, limits, func() time.Time { return now })
	ctx := context.Background()

	for i := range 3 {
		require.NoError(t, s.Record(ctx, serverevent.Event{At: t0, Type: serverevent.TypeRequest, Status: i}))
	}
	page, err := s.Read(ctx, serverevent.Query{})
	require.NoError(t, err)
	assert.Len(t, page.Events, 3, "the first write pruned; the next two within the minute did not")

	now = now.Add(61 * time.Second)
	require.NoError(t, s.Record(ctx, serverevent.Event{At: t0, Type: serverevent.TypeRequest, Status: 9}))
	page, err = s.Read(ctx, serverevent.Query{})
	require.NoError(t, err)
	assert.Len(t, page.Events, 1)
}

func TestLimits_ARetentionOrRowCountOverTheCeilingIsRejected(t *testing.T) {
	t.Parallel()

	require.NoError(t, serverevent.DefaultLimits().Validate())

	long := serverevent.DefaultLimits()
	long.Retention = serverevent.MaxRetention + time.Hour
	require.ErrorIs(t, long.Validate(), serverevent.ErrLimit)

	many := serverevent.DefaultLimits()
	many.MaxRows = serverevent.MaxRowsCeiling + 1
	require.ErrorIs(t, many.Validate(), serverevent.ErrLimit)
}

func TestRecord_KeepsOnlyTheFieldsItNames_AndBoundsTheirLength(t *testing.T) {
	t.Parallel()
	s := newStore(t, defaults(), func() time.Time { return t0 })
	ctx := context.Background()
	long := make([]byte, 5000)
	for i := range long {
		long[i] = 'a'
	}

	require.NoError(t, s.Record(ctx, serverevent.Event{At: t0, Type: serverevent.TypeRequest, Subject: string(long)}))
	page, err := s.Read(ctx, serverevent.Query{})

	require.NoError(t, err)
	assert.LessOrEqual(t, len(page.Events[0].Subject), serverevent.MaxFieldLength)
}

func TestNewStore_RejectsLimitsOutOfRange(t *testing.T) {
	t.Parallel()
	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "events.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })

	for name, mutate := range map[string]func(*serverevent.Limits){
		"zero read cap":  func(l *serverevent.Limits) { l.MaxRead = 0 },
		"negative rows":  func(l *serverevent.Limits) { l.MaxRows = -1 },
		"zero retention": func(l *serverevent.Limits) { l.Retention = 0 },
	} {
		l := defaults()
		mutate(&l)
		_, err := serverevent.NewStore(db, l, nil)
		require.ErrorIs(t, err, serverevent.ErrLimit, name)
	}
}

func TestRecord_ClipsMultibyteAndInvalidUTF8Safely(t *testing.T) {
	t.Parallel()
	s := newStore(t, defaults(), func() time.Time { return t0 })
	ctx := context.Background()
	e := at(0, serverevent.SeverityInfo)
	e.Subject = strings.Repeat("é", 150)        // 300 bytes, cut inside a rune
	e.Actor = "\xff" + strings.Repeat("a", 300) // invalid byte first
	require.NoError(t, s.Record(ctx, e))

	page, err := s.Read(ctx, serverevent.Query{})

	require.NoError(t, err)
	require.Len(t, page.Events, 1)
	assert.Equal(t, strings.Repeat("é", 100), page.Events[0].Subject)
	assert.NotEmpty(t, page.Events[0].Actor)
	assert.LessOrEqual(t, len(page.Events[0].Actor), serverevent.MaxFieldLength)
}

func TestRecord_RefusesAnUnknownType(t *testing.T) {
	t.Parallel()
	s := newStore(t, defaults(), func() time.Time { return t0 })
	e := at(0, serverevent.SeverityInfo)
	e.Type = "user said: hello"

	require.ErrorIs(t, s.Record(context.Background(), e), serverevent.ErrType)
}

func TestRecord_AZeroTimeMeansNow(t *testing.T) {
	t.Parallel()
	s := newStore(t, defaults(), func() time.Time { return t0 })
	ctx := context.Background()
	e := at(0, serverevent.SeverityInfo)
	e.At = time.Time{}
	require.NoError(t, s.Record(ctx, e))

	page, err := s.Read(ctx, serverevent.Query{})

	require.NoError(t, err)
	require.Len(t, page.Events, 1)
	assert.True(t, page.Events[0].At.Equal(t0))
}

func TestRead_UntilExcludesLaterEvents_AndALimitBelowTheCapCuts(t *testing.T) {
	t.Parallel()
	s := newStore(t, defaults(), func() time.Time { return t0.Add(time.Hour) })
	ctx := context.Background()
	for _, d := range []time.Duration{-3 * time.Minute, -2 * time.Minute, -time.Minute, time.Minute} {
		require.NoError(t, s.Record(ctx, at(d, serverevent.SeverityInfo)))
	}

	page, err := s.Read(ctx, serverevent.Query{Until: t0, Limit: 3})
	require.NoError(t, err)
	assert.Len(t, page.Events, 3)
	assert.False(t, page.Cut, "exactly the limit matched")

	page, err = s.Read(ctx, serverevent.Query{Until: t0, Limit: 2})
	require.NoError(t, err)
	assert.Len(t, page.Events, 2)
	assert.True(t, page.Cut)
}

func TestRead_LeavesOutEventsPastRetentionEvenBeforeAPruneRuns(t *testing.T) {
	t.Parallel()
	now := t0
	s := newStore(t, defaults(), func() time.Time { return now })
	ctx := context.Background()
	require.NoError(t, s.Record(ctx, at(0, serverevent.SeverityInfo)))
	now = t0.Add(serverevent.DefaultRetention + time.Second)

	page, err := s.Read(ctx, serverevent.Query{})

	require.NoError(t, err)
	assert.Empty(t, page.Events)
	assert.True(t, page.Earliest.IsZero())
}

func forgeCall(attrs map[string]string) serverevent.Event {
	return serverevent.Event{At: t0, Type: serverevent.TypeForgeCall, Subject: "refresh", Attrs: attrs}
}

func readOne(t *testing.T, s *serverevent.Store) serverevent.Event {
	t.Helper()

	page, err := s.Read(context.Background(), serverevent.Query{})
	require.NoError(t, err)
	require.Len(t, page.Events, 1)

	return page.Events[0]
}

func TestRecord_KeepsTheNamedAttributesOfAnEvent(t *testing.T) {
	t.Parallel()
	s := newStore(t, defaults(), func() time.Time { return t0 })

	require.NoError(t, s.Record(context.Background(), forgeCall(map[string]string{"forge": "github", "errorKind": "upstream"})))

	assert.Equal(t, map[string]string{"forge": "github", "errorKind": "upstream"}, readOne(t, s).Attrs)
}

func TestRecord_ClipsAnAttributeKey(t *testing.T) {
	t.Parallel()
	s := newStore(t, defaults(), func() time.Time { return t0 })
	long := strings.Repeat("a", 5000)

	require.NoError(t, s.Record(context.Background(), forgeCall(map[string]string{long: "v"})))

	assert.Equal(t, map[string]string{long[:serverevent.MaxFieldLength]: "v"}, readOne(t, s).Attrs)
}

func TestRecord_ClipsAnAttributeValue(t *testing.T) {
	t.Parallel()
	s := newStore(t, defaults(), func() time.Time { return t0 })
	long := strings.Repeat("a", 5000)

	require.NoError(t, s.Record(context.Background(), forgeCall(map[string]string{"k": long})))

	assert.Equal(t, map[string]string{"k": long[:serverevent.MaxFieldLength]}, readOne(t, s).Attrs)
}

func TestRecord_KeepsAtMostMaxAttributes(t *testing.T) {
	t.Parallel()
	s := newStore(t, defaults(), func() time.Time { return t0 })
	attrs := map[string]string{}
	for i := range serverevent.MaxAttrs * 2 {
		attrs[strings.Repeat("k", i+1)] = "v"
	}

	require.NoError(t, s.Record(context.Background(), forgeCall(attrs)))

	assert.Len(t, readOne(t, s).Attrs, serverevent.MaxAttrs)
}

func TestRecord_AnEventWithNoAttributesReadsBackWithNone(t *testing.T) {
	t.Parallel()
	s := newStore(t, defaults(), func() time.Time { return t0 })

	require.NoError(t, s.Record(context.Background(), forgeCall(nil)))

	assert.Empty(t, readOne(t, s).Attrs)
}

func TestInit_AddsTheAttributesColumnToATableAnEarlierVersionMade(t *testing.T) {
	t.Parallel()
	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "events.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	_, err = db.Exec(`CREATE TABLE server_events (
		id INTEGER PRIMARY KEY AUTOINCREMENT, at_ms INTEGER NOT NULL, type TEXT NOT NULL,
		severity INTEGER NOT NULL, subject TEXT NOT NULL, method TEXT NOT NULL,
		status INTEGER NOT NULL, duration_ms INTEGER NOT NULL, code TEXT NOT NULL, actor TEXT NOT NULL)`)
	require.NoError(t, err)
	_, err = db.Exec(`INSERT INTO server_events (at_ms, type, severity, subject, method, status, duration_ms, code, actor)
		VALUES (?, 'request', 0, 'GET /x', 'GET', 200, 1, '', '')`, t0.UnixMilli())
	require.NoError(t, err)
	s, err := serverevent.NewStore(db, defaults(), func() time.Time { return t0 })
	require.NoError(t, err)

	require.NoError(t, s.Init(context.Background()))
	require.NoError(t, s.Record(context.Background(), forgeCall(map[string]string{"forge": "github"})))

	page, err := s.Read(context.Background(), serverevent.Query{})
	require.NoError(t, err)
	assert.Len(t, page.Events, 2)
}

func TestStore_KeepsSystemAndDegradedEvents(t *testing.T) {
	t.Parallel()

	s := newStore(t, serverevent.DefaultLimits(), nil)

	for _, typ := range []serverevent.Type{serverevent.TypeSystem, serverevent.TypeDegraded} {
		require.NoError(t, s.Record(context.Background(), serverevent.Event{At: t0, Type: typ}), typ)
	}
}
