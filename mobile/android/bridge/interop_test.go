package libtailscale

// Only exercised by tests/pair-lab.sh. The temporary HTTP listener and this
// child process share a disposable network namespace. No phone or site
// credentials are imported into the lab.
import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"strconv"
	"testing"
	"time"
)

func TestMobileDirectoryAPI(t *testing.T) {
	port, err := strconv.Atoi(os.Getenv("ISLET_MOBILE_TEST_PORT"))
	if err != nil || port < 1024 || port > 65535 {
		t.Skip("isolated controller lab only")
	}
	const host = "net.lab.test"
	addr := "http://127.0.0.1:" + strconv.Itoa(port) + "/_islet/devices/"
	client := http.Client{Timeout: 12 * time.Second, Transport: &http.Transport{}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	challenge := func(size int) string {
		v := make([]byte, size)
		if _, err := rand.Read(v); err != nil {
			t.Fatal(err)
		}
		return hex.EncodeToString(v)
	}
	send := func(method, route string, b []byte) []byte {
		req, err := http.NewRequest(method, addr+route, bytes.NewReader(b))
		if err != nil {
			t.Fatal(err)
		}
		if method == "POST" {
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("X-Islet-Client", "android")
		}
		resp, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		raw, err := io.ReadAll(io.LimitReader(resp.Body, 131073))
		if err != nil || len(raw) > 131072 || resp.StatusCode != 200 {
			t.Fatalf("mobile API returned %d", resp.StatusCode)
		}
		return raw
	}
	nonce := challenge(32)
	site := send("GET", "discovery?nonce="+nonce, nil)
	pin, err := VerifySite(string(site), host, nonce, "")
	if err != nil || pin != os.Getenv("ISLET_MOBILE_TEST_PIN") {
		t.Fatal("site verification failed")
	}
	seed, err := PairSeed()
	if err != nil {
		t.Fatal(err)
	}
	in, out := json.NewDecoder(os.Stdin), json.NewEncoder(os.Stdout)
	var ticket, number string
	// Mirror Join.java's fields and keep the seed private to this process.
	for {
		var q struct{ Op, Number, Code, AuthID, ID string }
		if err := in.Decode(&q); err == io.EOF {
			return
		} else if err != nil {
			t.Fatal(err)
		}
		cmd := map[string]any{"op": q.Op, "time": time.Now().UnixMilli(), "nonce": challenge(24), "origin": "https://" + host}
		body := map[string]any{"action": q.Op}
		switch q.Op {
		case "reserve":
			body["code"], body["number"] = q.Code, q.Number
			cmd["number"], cmd["directory"] = q.Number, "catalog-v1"
		case "attach", "poll":
			cmd["ticket"], body["ticket"], body["number"] = ticket, ticket, number
			if q.Op == "attach" {
				cmd["authId"], cmd["retry"], cmd["name"], cmd["os"] = q.AuthID, true, "lab-new", "android"
			}
		case "directory":
			cmd["id"], cmd["scope"] = q.ID, "catalog-v1"
		default:
			t.Fatal("unknown lab action")
		}
		payload, err := json.Marshal(cmd)
		if err != nil {
			t.Fatal(err)
		}
		proof, err := PairProof(seed, string(payload))
		if err != nil {
			t.Fatal(err)
		}
		body["proof"] = json.RawMessage(proof)
		b, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		raw := send("POST", "pair", b)
		var response struct {
			Ok             bool
			Ticket, Number string
		}
		if err := json.Unmarshal(raw, &response); err != nil || !response.Ok {
			t.Fatal("not accepted")
		}
		if q.Op == "reserve" {
			ticket, number = response.Ticket, response.Number
		}
		if err := out.Encode(json.RawMessage(raw)); err != nil {
			t.Fatal(err)
		}
	}
}
