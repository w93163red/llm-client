package main

import (
	"fmt"
	"sync"
)

// Wails shows a window on every finished navigation unless the options it copied at creation said Hidden, so the window is created hidden and only visibility shows it.
type visibility struct {
	hide  func()
	show  func()
	focus func()

	mu     sync.Mutex
	closed bool
}

func (v *visibility) Hide() {
	v.mu.Lock()
	defer v.mu.Unlock()
	v.closed = true
	v.hide()
}

func (v *visibility) Show() {
	v.mu.Lock()
	defer v.mu.Unlock()
	v.closed = false
	v.show()
	v.focus()
}

func (v *visibility) PageLoaded() bool {
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.closed {
		return false
	}
	v.show()
	return true
}

// The page cannot tell native full screen from a large window, so the shell tells it.
type pageLink struct {
	run        func(js string)
	fullscreen func() bool
}

func (p pageLink) Sync() {
	p.run(fmt.Sprintf(`window.dispatchEvent(new CustomEvent("mishu:window",{detail:{fullscreen:%t}}))`, p.fullscreen()))
}
