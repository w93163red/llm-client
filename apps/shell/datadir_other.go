//go:build !darwin

package main

import (
	"os"
	"path/filepath"
)

// The XDG base directory spec: a relative XDG_DATA_HOME is invalid and ignored.
func userDataDir(env func(string) string) (string, error) {
	if dir := env("XDG_DATA_HOME"); filepath.IsAbs(dir) {
		return dir, nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".local", "share"), nil
}
