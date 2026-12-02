package registry

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestRegistryDeduplicatesAndSurvivesReload(t *testing.T) {
	path := filepath.Join(t.TempDir(), "data", "registry.json")
	store, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	want := "https://seller.example/index.jsonld"
	if added, err := store.Add(want); !added || err != nil {
		t.Fatalf("first Add = %v, %v", added, err)
	}
	if added, err := store.Add(" https://SELLER.example:443/index.jsonld#item "); added || err != nil {
		t.Fatalf("duplicate Add = %v, %v", added, err)
	}
	store.List()[0] = "changed by caller"
	reloaded, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	for _, current := range []*Store{store, reloaded} {
		if got := current.List(); !slices.Equal(got, []string{want}) {
			t.Fatalf("List = %v, want %s", got, want)
		}
	}
}

func TestRegistryStartsEmptyWithMissingOrCorruptFile(t *testing.T) {
	for _, data := range []string{"", "{corrupt"} {
		path := filepath.Join(t.TempDir(), "registry.json")
		if data != "" {
			if err := os.WriteFile(path, []byte(data), 0600); err != nil {
				t.Fatal(err)
			}
		}
		store, err := Load(path)
		if err != nil || len(store.List()) != 0 {
			t.Fatalf("Load(%q) = %v, %v", data, store, err)
		}
	}
}
