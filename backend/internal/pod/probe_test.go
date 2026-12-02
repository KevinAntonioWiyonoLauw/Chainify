package pod

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/chainify/backend/internal/identity"
)

type failingTransport struct{ err error }

func (f failingTransport) RoundTrip(*http.Request) (*http.Response, error) { return nil, f.err }

func TestProbeDistinguishesTransportErrors(t *testing.T) {
	for _, tt := range []struct {
		err  error
		want string
	}{
		{x509.UnknownAuthorityError{}, "otoritas"},
		{tls.RecordHeaderError{}, "dibaca sebagai TLS"},
		{context.DeadlineExceeded, "batas waktu"},
		{errors.New("connection refused"), "Koneksi HTTP"},
	} {
		prober := NewProber(identity.NewGuard([]string{"pod.example"}), time.Second)
		prober.client.Transport = failingTransport{tt.err}
		result, err := prober.Check(context.Background(), "https://pod.example/")
		if err != nil || result.Reachable || result.Reason != "unreachable" || !strings.Contains(result.Detail, tt.want) {
			t.Fatalf("probe detail = %+v, %v; want %q", result, err, tt.want)
		}
	}
}
