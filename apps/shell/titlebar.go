package main

import (
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
)

const titlebarDoubleClickMessage = "mishu:titlebar:doubleclick"

type frame struct{ X, Y, Width, Height int }

type frameWindow interface {
	Frame() frame
	Zoom()
	Place(frame)
	Minimise()
	IsFullscreen() bool
}

type doubleClickAction int

const (
	doNothing doubleClickAction = iota
	zoomWindow
	minimiseWindow
)

// Values of the System Settings choice AppleActionOnDoubleClick, as Chromium reads them in components/remote_cocoa/app_shim/native_widget_mac_nswindow.mm.
func doubleClickActionFor(preference string) doubleClickAction {
	switch preference {
	case "", "Maximize", "Fill":
		return zoomWindow
	case "Minimize":
		return minimiseWindow
	default:
		return doNothing
	}
}

// A window counts as settled once its frame has been read the same stableReads times in a row.
type settling struct {
	interval    time.Duration
	stableReads int
	maxReads    int
}

var realSettling = settling{interval: 100 * time.Millisecond, stableReads: 6, maxReads: 50}

func (s settling) wait(read func() frame) frame {
	last := read()
	same := 1
	for reads := 1; same < s.stableReads && reads < s.maxReads; reads++ {
		time.Sleep(s.interval)
		now := read()
		if now == last {
			same++
		} else {
			last, same = now, 1
		}
	}
	return last
}

type zoomRecord struct{ user, zoomed frame }

// AppKit's isZoomed is true only while the frame equals the screen's standard frame, so any program that moves a window after a zoom (a taskbar that reserves a strip, through Accessibility) makes it report false and the next zoom: goes to the standard frame again. The bar keeps the user's frame itself and compares the frame the zoom ended on, as Rectangle does with restoreRects and lastRectangleActions.
type titlebar struct {
	win        frameWindow
	preference func() string
	settle     settling
	done       func(outcome string)

	mu   sync.Mutex
	zoom *zoomRecord
}

func (t *titlebar) DoubleClick() {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.done(t.act())
}

func (t *titlebar) act() string {
	if t.win.IsFullscreen() {
		return "fullscreen"
	}
	switch doubleClickActionFor(t.preference()) {
	case zoomWindow:
		return t.toggleZoom()
	case minimiseWindow:
		t.win.Minimise()
		return "minimised"
	}
	return "nothing"
}

func (t *titlebar) toggleZoom() string {
	now := t.win.Frame()
	if t.zoom != nil && t.zoom.zoomed == now {
		user := t.zoom.user
		t.zoom = nil
		t.win.Place(user)
		return "restored"
	}
	t.zoom = nil
	t.win.Zoom()
	after := t.settle.wait(t.win.Frame)
	if after == now {
		return "unchanged"
	}
	t.zoom = &zoomRecord{user: now, zoomed: after}
	return "zoomed"
}

func routeRawMessages(doubleClick func(), other func(application.Window, string, *application.OriginInfo)) func(application.Window, string, *application.OriginInfo) {
	return func(window application.Window, message string, origin *application.OriginInfo) {
		if message == titlebarDoubleClickMessage {
			if origin != nil && origin.IsMainFrame {
				doubleClick()
			}
			return
		}
		if other != nil {
			other(window, message, origin)
		}
	}
}

type wailsFrameWindow struct{ window *application.WebviewWindow }

func (w wailsFrameWindow) Frame() frame {
	b := w.window.Bounds()
	return frame{b.X, b.Y, b.Width, b.Height}
}

func (w wailsFrameWindow) Zoom() { w.window.Zoom() }

// SetBounds sets the position before the size and keeps the bottom edge, so the top edge would move; the size goes first here.
func (w wailsFrameWindow) Place(f frame) {
	w.window.SetSize(f.Width, f.Height)
	w.window.SetPosition(f.X, f.Y)
}

func (w wailsFrameWindow) Minimise() { w.window.Minimise() }

func (w wailsFrameWindow) IsFullscreen() bool { return w.window.IsFullscreen() }
