package main

import (
	"errors"
	"fmt"
	"sync/atomic"
)

const (
	trayShowLabel   = "Show Mishu"
	trayQuitLabel   = "Quit Mishu"
	quitTitle       = "Quit Mishu?"
	quitButtonLabel = "Quit"
	keepButtonLabel = "Keep Running"
)

var errNoServer = errors.New("no server is running")

type menuBuilder interface {
	Item(label string, onClick func())
	Separator()
}

// trayHost keeps the Wails tray out of the logic: SetMenu hands the build function a builder
// so the caller never holds a native menu.
type trayHost interface {
	SetTemplateIcon(icon []byte)
	SetMenu(build func(menuBuilder))
	OnClick(handler func())
}

type trayActions struct {
	show func()
	quit func()
}

// installTray sets a template image, not a plain icon, so macOS tints it for light and dark menu bars.
func installTray(host trayHost, icon []byte, actions trayActions) {
	host.SetTemplateIcon(icon)
	host.SetMenu(func(m menuBuilder) {
		m.Item(trayShowLabel, actions.show)
		m.Separator()
		m.Item(trayQuitLabel, actions.quit)
	})
	host.OnClick(actions.show)
}

type dialogButton struct {
	Label   string
	OnClick func()
	Default bool
	Cancel  bool
}

type question struct {
	Title   string
	Message string
	Buttons []dialogButton
}

type asker interface {
	Ask(q question)
}

func quitQuestion(busy int, quit func()) question {
	noun := "sessions are"
	if busy == 1 {
		noun = "session is"
	}
	return question{
		Title:   quitTitle,
		Message: fmt.Sprintf("%d %s still working. Quitting stops them.", busy, noun),
		Buttons: []dialogButton{
			{Label: quitButtonLabel, OnClick: quit},
			{Label: keepButtonLabel, Default: true, Cancel: true},
		},
	}
}

// quitGate decides whether the app may quit now. A quit that finds running sessions is refused and
// asks first; the Quit button then forces the next quit through.
type quitGate struct {
	busy   func() (int, error)
	dialog asker
	quit   func()
	forced atomic.Bool
}

func (g *quitGate) ShouldQuit() bool {
	if g.forced.Load() {
		return true
	}
	busy, err := g.busy()
	if err != nil || busy == 0 {
		return true
	}
	go g.dialog.Ask(quitQuestion(busy, g.Force))
	return false
}

func (g *quitGate) Force() {
	g.forced.Store(true)
	g.quit()
}
