package main

import (
	"log/slog"
	"strings"
)

// warnIgnoredEnv logs msg with those of names that are set. It logs names only:
// the values may be secrets.
func warnIgnoredEnv(getenv func(string) string, names []string, msg string) {
	var set []string

	for _, name := range names {
		if getenv(name) != "" {
			set = append(set, name)
		}
	}

	if len(set) > 0 {
		slog.Warn(msg, "ignored", strings.Join(set, ", "))
	}
}
