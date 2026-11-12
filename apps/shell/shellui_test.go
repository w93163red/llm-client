package main

import (
	"bytes"
	"errors"
	"image"
	"image/png"
	"os"
	"slices"
	"testing"
	"time"
)

type fakeMenu struct {
	rows    []string
	onClick map[string]func()
}

func (m *fakeMenu) Item(label string, onClick func()) {
	m.rows = append(m.rows, label)
	if m.onClick == nil {
		m.onClick = map[string]func(){}
	}
	m.onClick[label] = onClick
}

func (m *fakeMenu) Separator() { m.rows = append(m.rows, "---") }

type fakeTray struct {
	templateIcon []byte
	menu         *fakeMenu
	click        func()
}

func (t *fakeTray) SetTemplateIcon(icon []byte) { t.templateIcon = icon }

func (t *fakeTray) SetMenu(build func(menuBuilder)) {
	t.menu = &fakeMenu{}
	build(t.menu)
}

func (t *fakeTray) OnClick(handler func()) { t.click = handler }

func TestTrayHasTheTemplateIconAndAShowSeparatorQuitMenu(t *testing.T) {
	var calls []string
	tray := &fakeTray{}
	installTray(tray, []byte("icon"), trayActions{
		show: func() { calls = append(calls, "show") },
		quit: func() { calls = append(calls, "quit") },
	})

	if string(tray.templateIcon) != "icon" {
		t.Errorf("template icon = %q", tray.templateIcon)
	}
	if want := []string{"Show Mishu", "---", "Quit Mishu"}; !slices.Equal(tray.menu.rows, want) {
		t.Fatalf("menu = %q, want %q", tray.menu.rows, want)
	}
	tray.menu.onClick["Show Mishu"]()
	tray.click()
	tray.menu.onClick["Quit Mishu"]()
	if want := []string{"show", "show", "quit"}; !slices.Equal(calls, want) {
		t.Errorf("actions = %q, want %q", calls, want)
	}
}

func TestTrayIconIsABlackOnTransparentTemplateImage(t *testing.T) {
	img, err := png.Decode(bytes.NewReader(trayIcon))
	if err != nil {
		t.Fatal(err)
	}
	if b := img.Bounds(); b.Dx() != 44 || b.Dy() != 44 {
		t.Fatalf("tray icon is %dx%d, want 44x44 (22 pt at 2x)", b.Dx(), b.Dy())
	}
	inked := 0
	for y := 0; y < 44; y++ {
		for x := 0; x < 44; x++ {
			r, g, b, a := img.At(x, y).RGBA()
			if r != 0 || g != 0 || b != 0 {
				t.Fatalf("pixel %d,%d is not black: %d %d %d %d", x, y, r, g, b, a)
			}
			if a > 0 {
				inked++
			}
		}
	}
	if inked < 100 || inked > 44*44/2 {
		t.Errorf("%d of %d pixels are inked; a glyph covers a fraction of the canvas", inked, 44*44)
	}
}

func TestTrayIconAtOneTimesMatchesTheTwoTimesPixelSize(t *testing.T) {
	raw, err := os.ReadFile("assets/tray-template.png")
	if err != nil {
		t.Fatal(err)
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Width != 22 || cfg.Height != 22 {
		t.Errorf("1x tray icon is %dx%d, want 22x22", cfg.Width, cfg.Height)
	}
}

type fakeAsker struct {
	asked chan question
}

func (a *fakeAsker) Ask(q question) { a.asked <- q }

func newGate(busy int, err error) (*quitGate, *fakeAsker, *int) {
	quits := 0
	asker := &fakeAsker{asked: make(chan question, 1)}
	return &quitGate{
		busy:   func() (int, error) { return busy, err },
		dialog: asker,
		quit:   func() { quits++ },
	}, asker, &quits
}

func receive(t *testing.T, a *fakeAsker) question {
	t.Helper()
	select {
	case q := <-a.asked:
		return q
	case <-time.After(2 * time.Second):
		t.Fatal("the dialog was never asked")
		return question{}
	}
}

func TestQuitWithRunningSessionsAsksWithTheCountAndExactText(t *testing.T) {
	for _, tc := range []struct {
		busy    int
		message string
	}{
		{1, "1 session is still working. Quitting stops them."},
		{3, "3 sessions are still working. Quitting stops them."},
	} {
		gate, asker, _ := newGate(tc.busy, nil)
		if gate.ShouldQuit() {
			t.Fatalf("%d busy: quit was allowed without asking", tc.busy)
		}
		q := receive(t, asker)
		if q.Title != "Quit Mishu?" || q.Message != tc.message {
			t.Errorf("%d busy: dialog = %q / %q", tc.busy, q.Title, q.Message)
		}
		if len(q.Buttons) != 2 {
			t.Fatalf("%d busy: %d buttons", tc.busy, len(q.Buttons))
		}
		quitButton, keepButton := q.Buttons[0], q.Buttons[1]
		if quitButton.Label != "Quit" || quitButton.Default || quitButton.Cancel {
			t.Errorf("quit button = %+v", quitButton)
		}
		if keepButton.Label != "Keep Running" || !keepButton.Default || !keepButton.Cancel || keepButton.OnClick != nil {
			t.Errorf("keep button = %+v", keepButton)
		}
	}
}

func TestQuitButtonQuitsAndKeepRunningDoesNothing(t *testing.T) {
	gate, asker, quits := newGate(2, nil)
	gate.ShouldQuit()
	q := receive(t, asker)
	if *quits != 0 || gate.ShouldQuit() {
		t.Fatal("the app quit before a button was pressed")
	}
	receive(t, asker)

	q.Buttons[0].OnClick()
	if *quits != 1 {
		t.Errorf("quit ran %d times after the Quit button, want 1", *quits)
	}
	if !gate.ShouldQuit() {
		t.Error("the quit that follows the Quit button was refused again")
	}
}

func TestQuitIsAllowedWhenNothingIsRunningOrTheServerIsGone(t *testing.T) {
	for name, tc := range map[string]struct {
		busy int
		err  error
	}{
		"no busy session":    {0, nil},
		"server unreachable": {0, errNoServer},
		"server error":       {5, errors.New("503")},
	} {
		gate, asker, _ := newGate(tc.busy, tc.err)
		if !gate.ShouldQuit() {
			t.Errorf("%s: quit was refused", name)
		}
		select {
		case q := <-asker.asked:
			t.Errorf("%s: asked %q", name, q.Message)
		default:
		}
	}
}
