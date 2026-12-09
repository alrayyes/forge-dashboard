package dashboard

import "time"

func checkFact(mod func(*CheckFact)) CheckFact {
	f := CheckFact{
		Forge: ForgeGitHub, Repo: "o/r", Commit: "abc1234", Source: "workflow", Name: "test",
		RunID: 9, Attempt: 1, Status: CheckStatusQueued,
	}
	if mod != nil {
		mod(&f)
	}

	return f
}

var t0 = time.Date(2026, 12, 4, 10, 0, 0, 0, time.UTC)
