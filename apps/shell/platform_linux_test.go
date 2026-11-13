package main

import (
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func isolateHome(t *testing.T, home string) {
	t.Helper()
	t.Setenv("HOME", home)
	t.Setenv("XDG_DATA_HOME", "")
	t.Setenv("XDG_CACHE_HOME", "")
	t.Setenv("XDG_CONFIG_HOME", "")
}

func packagedDirs(home string) (data, cache string) {
	return filepath.Join(home, ".local", "share", "app.mishu.shell"), filepath.Join(home, ".cache", "app.mishu.shell")
}

func TestLinuxDataDirFollowsXDGDataHomeWhenItIsAbsolute(t *testing.T) {
	home := t.TempDir()
	isolateHome(t, home)
	exe := packagedBundle(t, "v24.0.0")

	for name, tc := range map[string]struct{ xdg, want string }{
		"absolute": {"/srv/xdg-data", "/srv/xdg-data/app.mishu.shell"},
		"relative": {"data", filepath.Join(home, ".local", "share", "app.mishu.shell")},
		"unset":    {"", filepath.Join(home, ".local", "share", "app.mishu.shell")},
	} {
		cfg, err := loadConfig(func(key string) string { return map[string]string{"XDG_DATA_HOME": tc.xdg}[key] }, exe)
		if err != nil || cfg.dataDir != tc.want {
			t.Errorf("%s: dataDir %q, %v, want %q", name, cfg.dataDir, err, tc.want)
		}
	}
}

func TestLinuxInstallKeepsItsFilesInResourcesBesideTheExecutable(t *testing.T) {
	root := t.TempDir()
	shellJSON := `{"packaged":true,"bundleId":"app.mishu.shell","node":"runtime/node/bin/node","serverEntry":"server/main.mjs","webDir":"web","npmCli":"runtime/node/lib/node_modules/npm/bin/npm-cli.js"}`
	if err := os.MkdirAll(filepath.Join(root, "resources"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "resources", "shell.json"), []byte(shellJSON), 0o644); err != nil {
		t.Fatal(err)
	}
	writeFakeNode(t, filepath.Join(root, "resources", "runtime", "node", "bin", "node"), "v24.22.3")
	isolateHome(t, t.TempDir())

	cfg, err := loadConfig(func(string) string { return "" }, filepath.Join(root, "mishu"))
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{filepath.Join(root, "resources", "runtime", "node", "bin", "node"), filepath.Join(root, "resources", "server", "main.mjs")}; strings.Join(cfg.argv, " ") != strings.Join(want, " ") {
		t.Fatalf("argv %v, want %v", cfg.argv, want)
	}
	if cfg.webDir != filepath.Join(root, "resources", "web") {
		t.Fatalf("webDir %q", cfg.webDir)
	}
}

func TestLinuxWindowIsIdentifiedByTheDesktopFileID(t *testing.T) {
	var options application.Options
	platformOptions(&options)
	if options.Linux.ApplicationID != "app.mishu.shell" || options.Linux.ProgramName != "app.mishu.shell" {
		t.Fatalf("ApplicationID %q ProgramName %q, want app.mishu.shell for both", options.Linux.ApplicationID, options.Linux.ProgramName)
	}
	if len(options.Icon) < 8 || string(options.Icon[1:4]) != "PNG" {
		t.Fatalf("Icon is not a PNG: %q", options.Icon[:min(8, len(options.Icon))])
	}
}

func TestTheVerifyQuitSignalIsNotTheOneWebKitTakesForItsGarbageCollector(t *testing.T) {
	if verifyQuitSignal == syscall.SIGUSR1 {
		t.Fatal("SIGUSR1 crashes the shell on Linux: WebKit's JavaScript engine owns it")
	}
}

func TestAQuitStuckBehindADialogEndsTheShellAfterTheDelay(t *testing.T) {
	old := quitWatchdogDelay
	quitWatchdogDelay = 20 * time.Millisecond
	defer func() { quitWatchdogDelay = old }()

	exited := make(chan struct{})
	armQuitWatchdog(func() { close(exited) })
	select {
	case <-exited:
	case <-time.After(5 * time.Second):
		t.Fatal("the watchdog never ended the shell")
	}
}
