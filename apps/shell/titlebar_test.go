package main

import (
	"slices"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

type fakeFrameWindow struct {
	current    frame
	afterZoom  []frame
	script     []frame
	fullscreen bool
	calls      []string
	outcomes   []string
}

func (w *fakeFrameWindow) Frame() frame {
	if len(w.script) > 0 {
		next := w.script[0]
		w.script = w.script[1:]
		return next
	}
	return w.current
}

func (w *fakeFrameWindow) Zoom() {
	w.calls = append(w.calls, "zoom")
	w.script = slices.Clone(w.afterZoom)
	w.current = w.afterZoom[len(w.afterZoom)-1]
}

func (w *fakeFrameWindow) Place(f frame) {
	w.calls = append(w.calls, "place")
	w.current = f
}

func (w *fakeFrameWindow) Minimise() { w.calls = append(w.calls, "minimise") }

func (w *fakeFrameWindow) IsFullscreen() bool { return w.fullscreen }

func newTitlebar(win *fakeFrameWindow, preference string) *titlebar {
	return &titlebar{
		win:        win,
		preference: func() string { return preference },
		settle:     settling{stableReads: 3, maxReads: 20},
		done:       func(outcome string) { win.outcomes = append(win.outcomes, outcome) },
	}
}

var (
	userFrame     = frame{753, 189, 1279, 819}
	standardFrame = frame{0, 30, 2786, 1136}
	refitFrame    = frame{0, 30, 2786, 1097}
)

func TestASecondDoubleClickRestoresTheFrameTheUserHad(t *testing.T) {
	win := &fakeFrameWindow{current: userFrame, afterZoom: []frame{standardFrame}}
	bar := newTitlebar(win, "")

	bar.DoubleClick()
	zoomed := win.current
	bar.DoubleClick()

	if zoomed != standardFrame || win.current != userFrame {
		t.Errorf("zoomed to %+v and restored to %+v, want %+v then %+v", zoomed, win.current, standardFrame, userFrame)
	}
	if want := []string{"zoom", "place"}; !slices.Equal(win.calls, want) {
		t.Errorf("calls = %q, want %q", win.calls, want)
	}
	if want := []string{"zoomed", "restored"}; !slices.Equal(win.outcomes, want) {
		t.Errorf("outcomes = %q, want %q", win.outcomes, want)
	}
}

func TestAProgramThatRefitsTheZoomedWindowDoesNotStopTheRestore(t *testing.T) {
	win := &fakeFrameWindow{current: userFrame, afterZoom: []frame{standardFrame, {0, 30, 2786, 1120}, {0, 30, 2786, 1105}, refitFrame}}
	bar := newTitlebar(win, "Maximize")

	bar.DoubleClick()
	bar.DoubleClick()

	if win.current != userFrame {
		t.Errorf("frame after the second double click = %+v, want %+v", win.current, userFrame)
	}
	if want := []string{"zoom", "place"}; !slices.Equal(win.calls, want) {
		t.Errorf("calls = %q, want %q", win.calls, want)
	}
}

func TestAWindowTheUserMovedAfterTheZoomZoomsAgainAndRestoresToTheNewFrame(t *testing.T) {
	win := &fakeFrameWindow{current: userFrame, afterZoom: []frame{standardFrame}}
	bar := newTitlebar(win, "")
	moved := frame{10, 40, 2000, 900}

	bar.DoubleClick()
	win.current = moved
	win.afterZoom = []frame{standardFrame}
	bar.DoubleClick()
	bar.DoubleClick()

	if want := []string{"zoom", "zoom", "place"}; !slices.Equal(win.calls, want) {
		t.Fatalf("calls = %q, want %q", win.calls, want)
	}
	if win.current != moved {
		t.Errorf("frame = %+v, want the moved frame %+v", win.current, moved)
	}
}

func TestAZoomThatChangesNothingLeavesNothingToRestore(t *testing.T) {
	win := &fakeFrameWindow{current: standardFrame, afterZoom: []frame{standardFrame}}
	bar := newTitlebar(win, "")

	bar.DoubleClick()
	bar.DoubleClick()

	if want := []string{"zoom", "zoom"}; !slices.Equal(win.calls, want) {
		t.Errorf("calls = %q, want %q", win.calls, want)
	}
	if want := []string{"unchanged", "unchanged"}; !slices.Equal(win.outcomes, want) {
		t.Errorf("outcomes = %q, want %q", win.outcomes, want)
	}
}

func TestTheSystemSettingDecidesWhatADoubleClickDoes(t *testing.T) {
	cases := []struct {
		preference, outcome string
		calls               []string
	}{
		{"", "zoomed", []string{"zoom"}},
		{"Maximize", "zoomed", []string{"zoom"}},
		{"Fill", "zoomed", []string{"zoom"}},
		{"Minimize", "minimised", []string{"minimise"}},
		{"None", "nothing", nil},
		{"Other", "nothing", nil},
	}
	for _, c := range cases {
		win := &fakeFrameWindow{current: userFrame, afterZoom: []frame{standardFrame}}
		newTitlebar(win, c.preference).DoubleClick()
		if !slices.Equal(win.calls, c.calls) || !slices.Equal(win.outcomes, []string{c.outcome}) {
			t.Errorf("AppleActionOnDoubleClick=%q: calls = %q, outcomes = %q, want %q and %q", c.preference, win.calls, win.outcomes, c.calls, c.outcome)
		}
	}
}

func TestADoubleClickInFullscreenDoesNothing(t *testing.T) {
	win := &fakeFrameWindow{current: userFrame, afterZoom: []frame{standardFrame}, fullscreen: true}

	newTitlebar(win, "").DoubleClick()

	if len(win.calls) != 0 || !slices.Equal(win.outcomes, []string{"fullscreen"}) {
		t.Errorf("calls = %q, outcomes = %q, want none and [fullscreen]", win.calls, win.outcomes)
	}
}

func TestSettlingWaitsForTheFrameToStopChanging(t *testing.T) {
	win := &fakeFrameWindow{current: refitFrame, script: []frame{userFrame, standardFrame, standardFrame, refitFrame, refitFrame, refitFrame}}

	got := settling{stableReads: 3, maxReads: 20}.wait(win.Frame)

	if got != refitFrame || len(win.script) != 0 {
		t.Errorf("settled on %+v with %d reads left, want %+v and 0", got, len(win.script), refitFrame)
	}
}

func TestSettlingGivesUpOnAFrameThatKeepsMoving(t *testing.T) {
	n := 0
	moving := func() frame {
		n++
		return frame{Width: n}
	}

	got := settling{stableReads: 3, maxReads: 5}.wait(moving)

	if got.Width != 5 {
		t.Errorf("settled on width %d, want the fifth read", got.Width)
	}
}

func TestOnlyTheMainFramesDoubleClickMessageReachesTheTitlebar(t *testing.T) {
	var got []string
	route := routeRawMessages(func() { got = append(got, "doubleclick") }, func(_ application.Window, message string, _ *application.OriginInfo) {
		got = append(got, "other:"+message)
	})
	main := &application.OriginInfo{IsMainFrame: true}
	child := &application.OriginInfo{IsMainFrame: false}

	route(nil, titlebarDoubleClickMessage, main)
	route(nil, titlebarDoubleClickMessage, child)
	route(nil, titlebarDoubleClickMessage, nil)
	route(nil, "mishu-verify:{}", main)

	if want := []string{"doubleclick", "other:mishu-verify:{}"}; !slices.Equal(got, want) {
		t.Errorf("got %q, want %q", got, want)
	}
}

func TestDoubleClickBeforeTheWindowExistsIsIgnored(t *testing.T) {
	var outcomes []string
	bar := &titlebar{done: func(outcome string) { outcomes = append(outcomes, outcome) }}

	bar.DoubleClick()

	if len(outcomes) != 0 {
		t.Errorf("outcomes %q before the window existed, want none", outcomes)
	}
	win := &fakeFrameWindow{fullscreen: true}
	bar.attach(win)
	bar.DoubleClick()
	if want := []string{"fullscreen"}; !slices.Equal(outcomes, want) {
		t.Errorf("outcomes %q after attach, want %q", outcomes, want)
	}
}
