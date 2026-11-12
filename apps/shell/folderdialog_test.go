package main

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/w93163red/llm-client/apps/shell/internal/proxy"
)

type fakeFolderDialog struct {
	got    []folderRequest
	answer string
	chosen bool
	err    error
}

func (d *fakeFolderDialog) ChooseFolder(r folderRequest) (string, bool, error) {
	d.got = append(d.got, r)
	return d.answer, d.chosen, d.err
}

func TestFolderPickerAsksForADirectoryPanelWithTheExactTextAndReturnsTheChoice(t *testing.T) {
	dir := t.TempDir()
	dialog := &fakeFolderDialog{answer: "/Users/someone/project", chosen: true}

	got, chosen, err := folderPicker(dialog)(dir)
	if err != nil || !chosen || got != "/Users/someone/project" {
		t.Fatalf("got %q, %v, %v", got, chosen, err)
	}
	want := folderRequest{Title: "Choose a folder", Message: "Mishu runs the agent in this folder.", Button: "Choose", Start: dir}
	if len(dialog.got) != 1 || dialog.got[0] != want {
		t.Fatalf("dialog asked %+v, want %+v", dialog.got, want)
	}
}

func TestFolderPickerOpensWhereMacOSLeftOffUnlessTheStartIsAnExistingAbsoluteFolder(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "file.txt")
	if err := os.WriteFile(file, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(dir, "work"), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Chdir(dir)
	for name, start := range map[string]string{
		"empty":    "",
		"relative": "work",
		"missing":  filepath.Join(dir, "missing"),
		"a file":   file,
	} {
		dialog := &fakeFolderDialog{}
		if _, _, err := folderPicker(dialog)(start); err != nil {
			t.Fatal(err)
		}
		if dialog.got[0].Start != "" {
			t.Errorf("%s: start = %q, want empty", name, dialog.got[0].Start)
		}
	}
}

func TestFolderPickerPassesACancelAndAFailureThrough(t *testing.T) {
	cancelled := &fakeFolderDialog{}
	if got, chosen, err := folderPicker(cancelled)(""); got != "" || chosen || err != nil {
		t.Errorf("cancel: %q, %v, %v", got, chosen, err)
	}
	broken := &fakeFolderDialog{err: errors.New("no window")}
	if _, _, err := folderPicker(broken)(""); err == nil || err.Error() != "no window" {
		t.Errorf("failure: %v", err)
	}
}

func TestLateFolderPickerSaysNoChooserUntilTheWindowSetsOne(t *testing.T) {
	var late lateFolderPicker
	if _, _, err := late.pick("/x"); !errors.Is(err, proxy.ErrNoPicker) {
		t.Fatalf("before set: %v", err)
	}
	late.set(func(start string) (string, bool, error) { return start + "/chosen", true, nil })
	if got, chosen, err := late.pick("/x"); got != "/x/chosen" || !chosen || err != nil {
		t.Fatalf("after set: %q, %v, %v", got, chosen, err)
	}
}
