package httpapi

import (
	"net/http"
	"net/url"

	"github.com/chainify/backend/internal/registry"
)

func (s *Server) discoveryDirectory() []string {
	if s.registry == nil {
		return registry.Merge(s.cfg.DiscoveryParticipants)
	}
	return registry.Merge(s.cfg.DiscoveryParticipants, s.registry.List())
}

func (s *Server) handleRegistry(w http.ResponseWriter, r *http.Request) {
	participants := []string{}
	if s.registry != nil {
		participants = s.registry.List()
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"participants": participants,
		"count":        len(participants),
	})
}

func (s *Server) handleRegisterParticipant(w http.ResponseWriter, r *http.Request) {
	if s.registry == nil || s.listings == nil {
		writeError(w, r, s.logger, http.StatusServiceUnavailable, "registry_unavailable",
			"Daftar peserta tidak tersedia di node ini.", "")
		return
	}
	body, err := decodeJSON[struct {
		IndexURL string `json:"indexUrl"`
	}](r, 8<<10)
	if err != nil {
		writeError(w, r, s.logger, http.StatusBadRequest, "bad_request",
			"Kirim objek JSON dengan alamat indexUrl.", "")
		return
	}
	indexURL, err := registry.Normalize(body.IndexURL)
	if err != nil {
		writeError(w, r, s.logger, http.StatusBadRequest, "invalid_index_url",
			"Gunakan URL indeks HTTP(S) yang lengkap, tanpa kredensial.", "")
		return
	}
	// Fetch performs the URL guard before making its one document request.
	index, err := s.listings.Fetch(r.Context(), indexURL)
	if err != nil {
		s.writeListingError(w, r, err)
		return
	}
	owner, err := url.Parse(index.WebID)
	if err != nil || owner.Hostname() == "" || owner.User != nil ||
		(owner.Scheme != "https" && owner.Scheme != "http") {
		writeError(w, r, s.logger, http.StatusBadRequest, "invalid_index",
			"Indeks publik harus menyatakan WebID pemilik yang valid.", "")
		return
	}
	added, err := s.registry.Add(indexURL)
	if err != nil {
		s.logger.Error("persist participant registry", "error", err)
		writeError(w, r, s.logger, http.StatusInternalServerError, "registry_write_failed",
			"Alamat indeks belum bisa disimpan.", "")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"registered":     true,
		"indexUrl":       indexURL,
		"displayName":    index.Name,
		"alreadyPresent": !added,
	})
}
