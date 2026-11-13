package main

import "os"

func userDataDir(func(string) string) (string, error) { return os.UserConfigDir() }
