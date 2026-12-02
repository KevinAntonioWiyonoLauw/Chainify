// Package registry stores participant addresses. Their data remains in their Pods.
package registry

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
)

type Store struct {
	mu   sync.RWMutex
	path string
	urls []string
}

func Load(path string) (*Store, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0750); err != nil {
		return nil, fmt.Errorf("create registry directory: %w", err)
	}
	store := &Store{path: path, urls: []string{}}
	raw, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return store, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read registry: %w", err)
	}
	var urls []string
	if json.Unmarshal(raw, &urls) == nil {
		store.urls = Merge(urls)
	}
	return store, nil
}

func (s *Store) List() []string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return slices.Clone(s.urls)
}

func (s *Store) Add(raw string) (bool, error) {
	normalized, err := Normalize(raw)
	if err != nil {
		return false, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if slices.Contains(s.urls, normalized) {
		return false, nil
	}
	next := append(slices.Clone(s.urls), normalized)
	if err := s.write(next); err != nil {
		return false, err
	}
	s.urls = next
	return true, nil
}

func (s *Store) write(urls []string) error {
	tmp, err := os.CreateTemp(filepath.Dir(s.path), ".registry-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	writeErr := json.NewEncoder(tmp).Encode(urls)
	if writeErr == nil {
		writeErr = tmp.Sync()
	}
	closeErr := tmp.Close()
	if err := errors.Join(writeErr, closeErr); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), s.path)
}

// Normalize removes URL differences that cannot select a different document.
func Normalize(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return "", err
	}
	if (u.Scheme != "https" && u.Scheme != "http") || u.Hostname() == "" || u.User != nil {
		return "", fmt.Errorf("index URL must be an absolute HTTP(S) URL without credentials")
	}
	u.Host = strings.ToLower(u.Host)
	if (u.Scheme == "https" && u.Port() == "443") || (u.Scheme == "http" && u.Port() == "80") {
		u.Host = strings.TrimSuffix(u.Host, ":"+u.Port())
	}
	if u.Path == "" {
		u.Path = "/"
	}
	u.Fragment, u.RawFragment = "", ""
	return u.String(), nil
}

// Merge keeps the operator-configured order and adds new registry entries after it.
func Merge(groups ...[]string) []string {
	merged := []string{}
	seen := map[string]struct{}{}
	for _, group := range groups {
		for _, raw := range group {
			value, err := Normalize(raw)
			if err != nil {
				continue
			}
			if _, ok := seen[value]; ok {
				continue
			}
			seen[value] = struct{}{}
			merged = append(merged, value)
		}
	}
	return merged
}
