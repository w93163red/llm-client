package main

import (
	"fmt"
	"sync"
)

// visibility owns whether the main window is on screen. The window is created hidden because Wails shows a window on
// every finished navigation unless the options it copied at creation said Hidden, so a page that finished loading
// after the user closed the window brought it back.
type visibility struct {
	hide  func()
	show  func()
	focus func()

	mu     sync.Mutex
	closed bool
}

// Hide is the close button: the window goes away and stays away until Show.
func (v *visibility) Hide() {
	v.mu.Lock()
	defer v.mu.Unlock()
	v.closed = true
	v.hide()
}

// Show is a reopen, a Dock click or the tray: the user asked for the window.
func (v *visibility) Show() {
	v.mu.Lock()
	defer v.mu.Unlock()
	v.closed = false
	v.show()
	v.focus()
}

// PageLoaded shows the window once its first page has loaded, and on later loads unless the user closed it. It
// reports whether it showed the window.
func (v *visibility) PageLoaded() bool {
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.closed {
		return false
	}
	v.show()
	return true
}

// pageLink tells the page about window state it cannot see itself. The page cannot tell native full screen from a
// large window, and its traffic light padding must go while the lights are hidden.
type pageLink struct {
	run        func(js string)
	fullscreen func() bool
}

func (p pageLink) Sync() {
	p.run(fmt.Sprintf(`window.dispatchEvent(new CustomEvent("mishu:window",{detail:{fullscreen:%t}}))`, p.fullscreen()))
}
