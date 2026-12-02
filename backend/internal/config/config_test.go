package config

import "testing"

func TestLoadPublicHostPolicy(t *testing.T) {
	tests := []struct {
		name    string
		value   string
		want    bool
		wantErr bool
	}{
		{name: "default", want: true},
		{name: "explicitly enabled", value: "true", want: true},
		{name: "strict allowlist", value: "false"},
		{name: "invalid setting", value: "disabled", wantErr: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Setenv("WEBID_ALLOW_ANY_PUBLIC_HOST", tt.value)
			cfg, err := Load()
			if (err != nil) != tt.wantErr {
				t.Fatalf("Load() error = %v, want error = %v", err, tt.wantErr)
			}
			if !tt.wantErr && cfg.AllowAnyPublicHost != tt.want {
				t.Errorf("AllowAnyPublicHost = %v, want %v", cfg.AllowAnyPublicHost, tt.want)
			}
		})
	}
}
