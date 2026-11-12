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

func writeFakeNode(t *testing.T, path, version string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("#!/bin/sh\necho "+version+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
}

func packagedBundle(t *testing.T, nodeVersion string) string {
	t.Helper()
	exe := bundleExe(t, `{"packaged":true,"bundleId":"app.mishu.shell","node":"runtime/node/bin/node","serverEntry":"server/main.mjs","webDir":"web","npmCli":"runtime/node/lib/node_modules/npm/bin/npm-cli.js"}`)
	writeFakeNode(t, filepath.Join(filepath.Dir(filepath.Dir(exe)), "Resources", "runtime", "node", "bin", "node"), nodeVersion)
	return exe
}

func TestPackagedBundleResolvesEverythingFromItsOwnResourcesAndKeepsDataInApplicationSupport(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	exe := packagedBundle(t, "v24.22.3")
	resources := filepath.Join(filepath.Dir(filepath.Dir(exe)), "Resources")

	cfg, err := loadConfig(func(name string) string {
		if name == "PATH" {
			return "/nonexistent"
		}
		return ""
	}, exe)
	if err != nil {
		t.Fatal(err)
	}
	wantData := filepath.Join(home, "Library", "Application Support", "app.mishu.shell")
	if cfg.dataDir != wantData {
		t.Fatalf("dataDir %q, want %q", cfg.dataDir, wantData)
	}
	wantArgv := []string{filepath.Join(resources, "runtime", "node", "bin", "node"), filepath.Join(resources, "server", "main.mjs")}
	if strings.Join(cfg.argv, " ") != strings.Join(wantArgv, " ") {
		t.Fatalf("argv %v, want %v", cfg.argv, wantArgv)
	}
	if cfg.webDir != filepath.Join(resources, "web") || cfg.serverCwd != wantData {
		t.Fatalf("webDir %q serverCwd %q", cfg.webDir, cfg.serverCwd)
	}
	env := strings.Join(cfg.serverEnv, "\n")
	for _, want := range []string{
		"MISHU_DATA_DIR=" + wantData,
		"MISHU_AGENTS_DIR=" + filepath.Join(wantData, "agents"),
		"MISHU_CACHE_DIR=" + filepath.Join(home, "Library", "Caches", "app.mishu.shell"),
		"MISHU_NPM_CLI=" + filepath.Join(resources, "runtime", "node", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
	} {
		if !strings.Contains(env, want) {
			t.Errorf("server env lacks %s:\n%s", want, env)
		}
	}
}

func TestPackagedBundleIgnoresNodeAndServerOverridesAndNeverFallsBackToPath(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	exe := packagedBundle(t, "v20.0.0")
	pathNode := filepath.Join(t.TempDir(), "node")
	writeFakeNode(t, pathNode, "v25.0.0")

	_, err := loadConfig(func(name string) string {
		return map[string]string{"PATH": filepath.Dir(pathNode), "MISHU_NODE": pathNode, "MISHU_SERVER_ENTRY": "/elsewhere/main.ts"}[name]
	}, exe)
	if err != nil {
		t.Fatalf("a bundled Node that runs is accepted whatever its version: %v", err)
	}

	broken := packagedBundle(t, "not a version")
	_, err = loadConfig(func(name string) string { return map[string]string{"PATH": filepath.Dir(pathNode)}[name] }, broken)
	if err == nil || !strings.Contains(err.Error(), "bundled Node") {
		t.Fatalf("got %v, want an error about the bundled Node although PATH has a good one", err)
	}
}

func TestPackagedBundleHonoursMishuDataDirButDevBuildKeepsDotMishu(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	exe := packagedBundle(t, "v24.0.0")
	cfg, err := loadConfig(func(name string) string { return map[string]string{"MISHU_DATA_DIR": "/scratch/data"}[name] }, exe)
	if err != nil || cfg.dataDir != "/scratch/data" {
		t.Fatalf("got %q, %v", cfg.dataDir, err)
	}

	dev := bundleExe(t, `{"node":"`+filepath.Join(filepath.Dir(filepath.Dir(exe)), "Resources", "runtime", "node", "bin", "node")+`","serverEntry":"/r/apps/server/src/main.ts","webDir":"/r/apps/web/dist"}`)
	cfg, err = loadConfig(func(string) string { return "" }, dev)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.dataDir != filepath.Join(home, ".mishu") || strings.Join(cfg.serverEnv, " ") != "MISHU_DATA_DIR="+filepath.Join(home, ".mishu") {
		t.Fatalf("dev build: dataDir %q env %v", cfg.dataDir, cfg.serverEnv)
	}
}

func TestServerEnvLetsTheShellsValuesWinButKeepsAnInheritedWebDirOverride(t *testing.T) {
	got := serverEnv(config{webDir: "/bundle/web", serverEnv: []string{"MISHU_DATA_DIR=/d"}}, []string{"MISHU_WEB_DIR=/dev/dist", "MISHU_DATA_DIR=/stale", "HOME=/h"})
	want := []string{"MISHU_WEB_DIR=/bundle/web", "MISHU_LOGIN_ENV=1", "MISHU_SHELL=1", "MISHU_WEB_DIR=/dev/dist", "MISHU_DATA_DIR=/stale", "HOME=/h", "MISHU_DATA_DIR=/d"}
	if strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestServerEnvAsksForTheLoginShellEnvironmentUnlessTheLauncherSaidOtherwise(t *testing.T) {
	last := func(env []string) string {
		value := ""
		for _, entry := range env {
			if strings.HasPrefix(entry, "MISHU_LOGIN_ENV=") {
				value = entry
			}
		}
		return value
	}
	if got := last(serverEnv(config{}, []string{"HOME=/h"})); got != "MISHU_LOGIN_ENV=1" {
		t.Fatalf("default: %q", got)
	}
	if got := last(serverEnv(config{}, []string{"MISHU_LOGIN_ENV=0"})); got != "MISHU_LOGIN_ENV=0" {
		t.Fatalf("launcher opt-out: %q", got)
	}
}
