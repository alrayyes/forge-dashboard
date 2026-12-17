// Command sdkspec writes the OpenAPI document the SDKs are generated from:
// api/openapi.yaml without the operations marked x-sdk-excluded.
package main

import (
	"fmt"
	"os"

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
	full, err := os.ReadFile(in)
	if err != nil {
		return fmt.Errorf("read %s: %w", in, err)
	}
	filtered, err := sdkspec.Filter(full)
	if err != nil {
		return err
	}

	return os.WriteFile(out, filtered, 0o644)
}
