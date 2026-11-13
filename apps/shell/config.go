package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

const minNodeMajor = 24

type bundleConfig struct {
	Node        string `json:"node"`
	ServerEntry string `json:"serverEntry"`
	WebDir      string `json:"webDir"`
	Packaged    bool   `json:"packaged"`
	BundleID    string `json:"bundleId"`
	NPMCLI      string `json:"npmCli"`
}

type config struct {
	dataDir   string
	argv      []string
	serverCwd string
	webDir    string
	serverEnv []string
	headless  bool
}

func loadConfig(env func(string) string, exe string) (config, error) {
	var cfg config
	cfg.headless = env("MISHU_SHELL_HEADLESS") == "1"

	bundled, err := readBundleConfig(exe)
	if err != nil {
		return cfg, err
	}
	if bundled.Packaged {
		cfg, err = packagedConfig(cfg, bundled, env)
	} else {
		cfg, err = devConfig(cfg, bundled, env, exe)
	}
	if err != nil {
		return cfg, err
	}
	cfg.serverEnv = append([]string{"MISHU_DATA_DIR=" + cfg.dataDir}, cfg.serverEnv...)
	return cfg, nil
}

func devConfig(cfg config, bundled bundleConfig, env func(string) string, exe string) (config, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return cfg, err
	}
	cfg.dataDir = firstNonEmpty(env("MISHU_DATA_DIR"), filepath.Join(home, ".mishu"))
	entry := firstNonEmpty(env("MISHU_SERVER_ENTRY"), bundled.ServerEntry, findServerEntry(exe))
	if entry == "" {
		return cfg, errors.New("cannot find apps/server/src/main.ts; set MISHU_SERVER_ENTRY")
	}
	node, err := resolveNode(firstNonEmpty(env("MISHU_NODE"), bundled.Node), env("PATH"))
	if err != nil {
		return cfg, err
	}
	cfg.webDir = bundled.WebDir
	cfg.argv = []string{node, entry}
	cfg.serverCwd = filepath.Dir(filepath.Dir(filepath.Dir(filepath.Dir(entry))))
	return cfg, nil
}

func packagedConfig(cfg config, bundled bundleConfig, env func(string) string) (config, error) {
	if bundled.Node == "" || bundled.ServerEntry == "" || bundled.BundleID == "" {
		return cfg, errors.New("shell.json is marked packaged but lacks node, serverEntry or bundleId")
	}
	support, err := userDataDir(env)
	if err != nil {
		return cfg, err
	}
	cache, err := os.UserCacheDir()
	if err != nil {
		return cfg, err
	}
	cfg.dataDir = firstNonEmpty(env("MISHU_DATA_DIR"), filepath.Join(support, bundled.BundleID))
	cacheDir := filepath.Join(cache, bundled.BundleID)
	if _, err := nodeMajor(bundled.Node); err != nil {
		return cfg, fmt.Errorf("the bundled Node does not run: %w", err)
	}
	cfg.webDir = bundled.WebDir
	cfg.argv = []string{bundled.Node, bundled.ServerEntry}
	cfg.serverCwd = cfg.dataDir
	cfg.serverEnv = []string{
		"MISHU_AGENTS_DIR=" + filepath.Join(cfg.dataDir, "agents"),
		"MISHU_CACHE_DIR=" + cacheDir,
		"MISHU_NPM_CLI=" + bundled.NPMCLI,
	}
	return cfg, nil
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}

// A macOS bundle keeps its files in Contents/Resources beside Contents/MacOS. A Linux install keeps them in resources/ beside the executable.
func resourcesDir(exe string) string {
	dir := filepath.Dir(exe)
	if filepath.Base(dir) == "MacOS" {
		return filepath.Join(filepath.Dir(dir), "Resources")
	}
	return filepath.Join(dir, "resources")
}

func readBundleConfig(exe string) (bundleConfig, error) {
	var out bundleConfig
	resources := resourcesDir(exe)
	path := filepath.Join(resources, "shell.json")
	raw, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return out, nil
	}
	if err != nil {
		return out, err
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return out, fmt.Errorf("%s: %w", path, err)
	}
	out.Node = underResources(resources, out.Node)
	out.ServerEntry = underResources(resources, out.ServerEntry)
	out.WebDir = underResources(resources, out.WebDir)
	out.NPMCLI = underResources(resources, out.NPMCLI)
	return out, nil
}

func underResources(resources, path string) string {
	if path == "" || filepath.IsAbs(path) {
		return path
	}
	return filepath.Join(resources, path)
}

func findServerEntry(exe string) string {
	dir := filepath.Dir(exe)
	for {
		candidate := filepath.Join(dir, "apps", "server", "src", "main.ts")
		if _, err := os.Stat(candidate); err == nil {
			return candidate
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return ""
		}
		dir = parent
	}
}

var nodeVersion = regexp.MustCompile(`^v(\d+)\.`)

// A Finder-launched app gets a minimal PATH, so the usual install locations are searched too.
func resolveNode(configured, pathEnv string) (string, error) {
	var candidates []string
	if configured != "" {
		candidates = append(candidates, configured)
	}
	for _, dir := range filepath.SplitList(pathEnv) {
		candidates = append(candidates, filepath.Join(dir, "node"))
	}
	candidates = append(candidates, "/opt/homebrew/bin/node", "/usr/local/bin/node")

	var problems []string
	for _, candidate := range candidates {
		major, err := nodeMajor(candidate)
		if err != nil {
			continue
		}
		if major >= minNodeMajor {
			return candidate, nil
		}
		problems = append(problems, fmt.Sprintf("%s is v%d", candidate, major))
	}
	if len(problems) > 0 {
		return "", fmt.Errorf("Node %d or newer is required: %s", minNodeMajor, strings.Join(problems, ", "))
	}
	return "", fmt.Errorf("Node %d or newer not found; set MISHU_NODE", minNodeMajor)
}

func nodeMajor(node string) (int, error) {
	out, err := exec.Command(node, "--version").Output()
	if err != nil {
		return 0, err
	}
	match := nodeVersion.FindStringSubmatch(strings.TrimSpace(string(out)))
	if match == nil {
		return 0, fmt.Errorf("%s printed %q, not a Node version", node, out)
	}
	return strconv.Atoi(match[1])
}
