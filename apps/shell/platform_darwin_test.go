package main

import (
	"bytes"
	"image/png"
	"path/filepath"
	"testing"
)

func isolateHome(t *testing.T, home string) { t.Setenv("HOME", home) }

func packagedDirs(home string) (data, cache string) {
	return filepath.Join(home, "Library", "Application Support", "app.mishu.shell"), filepath.Join(home, "Library", "Caches", "app.mishu.shell")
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
