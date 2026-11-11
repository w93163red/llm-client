package main

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/w93163red/llm-client/apps/shell/internal/supervisor"
)

type shown struct {
	title, message string
	at             time.Time
}

type fakeDialog struct {
	mu    sync.Mutex
	calls []shown
	quits int
}

func (d *fakeDialog) Show(title, message string, quit func()) {
	d.mu.Lock()
	d.calls = append(d.calls, shown{title, message, time.Now()})
	d.mu.Unlock()
	quit()
}

func TestStartFailureShowsTheDialogOnceAfterTheRefusalBoundThenQuits(t *testing.T) {
	sup := supervisor.New(supervisor.Config{
		Argv:          []string{"/bin/sh", "-c", "exit 3"},
		LockRetryMin:  250 * time.Millisecond,
		LockRetryMax:  250 * time.Millisecond,
		LockWaitLimit: time.Second,
	})
	f := &front{cfg: config{dataDir: "/data/mishu"}, sup: sup}
	dialog := &fakeDialog{}
	quit := make(chan struct{})

	started := time.Now()
	sup.Start(context.Background())
	t.Cleanup(sup.Stop)
	go announceStartFailure(f, dialog, func() {
		dialog.mu.Lock()
		dialog.quits++
		dialog.mu.Unlock()
		close(quit)
	})

	select {
	case <-quit:
	case <-time.After(10 * time.Second):
		t.Fatal("the dialog never offered Quit")
	}

	dialog.mu.Lock()
	defer dialog.mu.Unlock()
	if len(dialog.calls) != 1 {
		t.Fatalf("dialog shown %d times, want 1", len(dialog.calls))
	}
	got := dialog.calls[0]
	if got.title != "Mishu could not start" {
		t.Errorf("title = %q", got.title)
	}
	const want = "the server cannot start (another Mishu server still holds the data dir after 1s); quit the other Mishu using /data/mishu and open Mishu again"
	if got.message != want {
		t.Errorf("message = %q\nwant      %q", got.message, want)
	}
	if waited := got.at.Sub(started); waited < time.Second {
		t.Errorf("dialog shown after %s, before the 1s refusal bound", waited)
	}
	if dialog.quits != 1 {
		t.Errorf("quit called %d times, want 1", dialog.quits)
	}
	if f.startupError() == nil {
		t.Error("startupError is nil, so the shell would exit 0")
	}
}
