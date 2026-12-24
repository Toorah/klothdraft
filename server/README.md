# Pairing server

Passes one short encrypted note between a tablet and a computer while they link. One file, no packages, no database, nothing on disk. Run one copy only, because notes are in memory.

| Variable | Default | |
| --- | --- | --- |
| `PORT` | `8787` | |
| `HOST` | all | `127.0.0.1` when a web server on the same machine is in front |
| `APP_ORIGIN` | `https://toorah.github.io` | Address of the app without a path. Other sites are refused. |

The app is served over HTTPS, so browsers only call this server over HTTPS too. Put it behind something that adds that.

**Node:** `HOST=127.0.0.1 node pairing.mjs`

**Docker:** `docker build -t pairing . && docker run -d --restart unless-stopped -p 127.0.0.1:8787:8787 pairing`

**Caddy** (gets the certificate by itself):

```
pair.example.com {
	reverse_proxy 127.0.0.1:8787
}
```

**nginx** (inside a `server` block that has a certificate):

```
location / {
	proxy_pass http://127.0.0.1:8787;
}
```

**Render:** a web service with the root directory `server` and the start command `node pairing.mjs`. Render sets `PORT` and adds HTTPS.

Then set `VITE_PAIRING_URL` in `.env` to the address, ending in a slash, and deploy the app. That one line also allows the address in the content rule of `index.html`. `GET /` answers `ok` while the server runs.

It runs on Render now, on the free plan with automatic deploys off: after a change to `pairing.mjs`, deploy it there by hand.
