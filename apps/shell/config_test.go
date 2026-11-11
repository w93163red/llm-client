package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func bundleExe(t *testing.T, shellJSON string) string {
	t.Helper()
	contents := filepath.Join(t.TempDir(), "Mishu.app", "Contents")
	if err := os.MkdirAll(filepath.Join(contents, "MacOS"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(contents, "Resources"), 0o755); err != nil {
		t.Fatal(err)
	}
	if shellJSON != "" {
		if err := os.WriteFile(filepath.Join(contents, "Resources", "shell.json"), []byte(shellJSON), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return filepath.Join(contents, "MacOS", "Mishu")
}

func TestReadBundleConfigReadsTheBundledPaths(t *testing.T) {
	got, err := readBundleConfig(bundleExe(t, `{"node":"/n/node","serverEntry":"/r/apps/server/src/main.ts","webDir":"/r/apps/web/dist"}`))
	if err != nil {
		t.Fatal(err)
	}
	want := bundleConfig{Node: "/n/node", ServerEntry: "/r/apps/server/src/main.ts", WebDir: "/r/apps/web/dist"}
	if got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestReadBundleConfigReportsMalformedJSON(t *testing.T) {
	exe := bundleExe(t, `{"node": `)
	_, err := readBundleConfig(exe)
	if err == nil || !strings.Contains(err.Error(), "shell.json") {
		t.Fatalf("got %v, want an error naming shell.json", err)
	}
}

func TestReadBundleConfigAcceptsAMissingFileAndANonBundle(t *testing.T) {
	for name, exe := range map[string]string{"no shell.json": bundleExe(t, ""), "not a bundle": "/usr/local/bin/mishu"} {
		got, err := readBundleConfig(exe)
		if err != nil || got != (bundleConfig{}) {
			t.Fatalf("%s: got %+v, %v, want the zero config and no error", name, got, err)
		}
	}
}
