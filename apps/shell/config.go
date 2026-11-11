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
}

type config struct {
	dataDir   string
	argv      []string
	serverCwd string
	webDir    string
	headless  bool
}

func loadConfig(env func(string) string, exe string) (config, error) {
	var cfg config
	home, err := os.UserHomeDir()
	if err != nil {
		return cfg, err
	}
	cfg.dataDir = env("MISHU_DATA_DIR")
	if cfg.dataDir == "" {
		cfg.dataDir = filepath.Join(home, ".mishu")
	}
	cfg.headless = env("MISHU_SHELL_HEADLESS") == "1"

	bundled, err := readBundleConfig(exe)
	if err != nil {
		return cfg, err
	}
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

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}

func readBundleConfig(exe string) (bundleConfig, error) {
	var out bundleConfig
	macos := filepath.Dir(exe)
	if filepath.Base(macos) != "MacOS" {
		return out, nil
	}
	path := filepath.Join(filepath.Dir(macos), "Resources", "shell.json")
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
	return out, nil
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
		out, err := exec.Command(candidate, "--version").Output()
		if err != nil {
			continue
		}
		version := strings.TrimSpace(string(out))
		match := nodeVersion.FindStringSubmatch(version)
		if match == nil {
			continue
		}
		if major, _ := strconv.Atoi(match[1]); major >= minNodeMajor {
			return candidate, nil
		}
		problems = append(problems, candidate+" is "+version)
	}
	if len(problems) > 0 {
		return "", fmt.Errorf("Node %d or newer is required: %s", minNodeMajor, strings.Join(problems, ", "))
	}
	return "", fmt.Errorf("Node %d or newer not found; set MISHU_NODE", minNodeMajor)
}
