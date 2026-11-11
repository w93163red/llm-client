// Package lock holds the single-instance lock of the shell.
package lock

import (
	"errors"
	"fmt"
	"os"
	"strconv"
	"syscall"
)

var ErrHeld = errors.New("another Mishu shell holds the lock")

type Lock struct {
	file *os.File
}

// Acquire takes an exclusive flock on path. The kernel drops the lock when
// the process dies, so a crashed shell never leaves a stale lock behind.
func Acquire(path string) (*Lock, error) {
	file, err := os.OpenFile(path, os.O_RDWR|os.O_CREATE, 0o600)
	if err != nil {
		return nil, fmt.Errorf("open lock file: %w", err)
	}
	if err := syscall.Flock(int(file.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		_ = file.Close()
		if errors.Is(err, syscall.EWOULDBLOCK) {
			return nil, ErrHeld
		}
		return nil, fmt.Errorf("flock %s: %w", path, err)
	}
	if err := file.Truncate(0); err == nil {
		_, _ = file.WriteAt([]byte(strconv.Itoa(os.Getpid())+"\n"), 0)
	}
	return &Lock{file: file}, nil
}

func (l *Lock) Release() error {
	return l.file.Close()
}
