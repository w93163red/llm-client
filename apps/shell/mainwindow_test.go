package main

import (
	"slices"
	"testing"
)

func newVisibility(calls *[]string) *visibility {
	return &visibility{
		hide:  func() { *calls = append(*calls, "hide") },
		show:  func() { *calls = append(*calls, "show") },
		focus: func() { *calls = append(*calls, "focus") },
	}
}

func TestAPageThatLoadsAfterTheCloseDoesNotBringTheWindowBack(t *testing.T) {
	var calls []string
	v := newVisibility(&calls)

	first := v.PageLoaded()
	v.Hide()
	second := v.PageLoaded()
	third := v.PageLoaded()

	if !first || second || third {
		t.Errorf("PageLoaded = %v, %v, %v, want true, false, false", first, second, third)
	}
	if want := []string{"show", "hide"}; !slices.Equal(calls, want) {
		t.Fatalf("calls = %q, want %q", calls, want)
	}
}

func TestReopenShowsAndFocusesTheWindowAndLaterLoadsKeepItShown(t *testing.T) {
	var calls []string
	v := newVisibility(&calls)

	v.Hide()
	v.Show()
	if !v.PageLoaded() {
		t.Error("PageLoaded = false after a reopen, want true")
	}

	if want := []string{"hide", "show", "focus", "show"}; !slices.Equal(calls, want) {
		t.Fatalf("calls = %q, want %q", calls, want)
	}
}

func TestThePageIsToldTheFullscreenStateItself(t *testing.T) {
	var sent []string
	state := true
	link := fullscreenNotice{run: func(js string) { sent = append(sent, js) }, fullscreen: func() bool { return state }}

	link.TellFullscreen()
	state = false
	link.TellFullscreen()

	want := []string{
		`window.dispatchEvent(new CustomEvent("mishu:window",{detail:{fullscreen:true}}))`,
		`window.dispatchEvent(new CustomEvent("mishu:window",{detail:{fullscreen:false}}))`,
	}
	if !slices.Equal(sent, want) {
		t.Fatalf("scripts = %q, want %q", sent, want)
	}
}
