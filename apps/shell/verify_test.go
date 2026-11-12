package main

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestPokeRunsTheCommandNamedInTheFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), verifyCommandFile)
	var ran []string
	poke := pokeFromFile(path, map[string]func(){
		"fullscreen": func() { ran = append(ran, "fullscreen") },
		"report":     func() { ran = append(ran, "report") },
	})

	poke()
	for _, content := range []string{"report\n", "fullscreen", "unknown\n", ""} {
		if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
		poke()
	}

	if want := []string{"report", "fullscreen"}; !slices.Equal(ran, want) {
		t.Fatalf("ran = %q, want %q", ran, want)
	}
}

func TestVerifyHooksAreOffUnlessTheEnvironmentAsksForThem(t *testing.T) {
	env := func(value string) func(string) string {
		return func(name string) string {
			if name != "MISHU_VERIFY_HOOKS" {
				t.Errorf("read %q", name)
			}
			return value
		}
	}
	for value, want := range map[string]bool{"": false, "0": false, "true": false, "1": true} {
		if got := verifyHooksOn(env(value)); got != want {
			t.Errorf("MISHU_VERIFY_HOOKS=%q: on = %v, want %v", value, got, want)
		}
	}
}

func TestTheGestureIsADragInFullscreenAndADoubleClickOtherwise(t *testing.T) {
	if gestureScript(true) != verifyDragScript || gestureScript(false) != verifyDoubleClickScript {
		t.Error("gestureScript picked the wrong script")
	}
}
