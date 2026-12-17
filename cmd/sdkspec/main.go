// Command sdkspec writes the OpenAPI document the SDKs are generated from:
// api/openapi.yaml without the operations marked x-sdk-excluded.
package main

import (
	"fmt"
	"os"
	"path/filepath"

	"github.com/alrayyes/forge-dashboard/internal/sdkspec"
)

func main() {
	if len(os.Args) != 3 {
		fmt.Fprintln(os.Stderr, "usage: sdkspec <full-spec> <sdk-spec>")
		os.Exit(2)
	}
	if err := run(os.Args[1], os.Args[2]); err != nil {
		fmt.Fprintln(os.Stderr, "sdkspec:", err)
		os.Exit(1)
	}
}

func run(in, out string) error {
	full, err := os.ReadFile(filepath.Clean(in)) //nolint:gosec // a developer tool: the paths are its own arguments
	if err != nil {
		return fmt.Errorf("read %s: %w", in, err)
	}
	filtered, err := sdkspec.Filter(full)
	if err != nil {
		return fmt.Errorf("filter %s: %w", in, err)
	}

	if err := os.WriteFile(filepath.Clean(out), filtered, 0o600); err != nil { //nolint:gosec // a developer tool: the paths are its own arguments
		return fmt.Errorf("write %s: %w", out, err)
	}

	return nil
}
