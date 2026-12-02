# nginx reverse proxy for parkai.immensecode.ai

`parkai.conf` serves the built frontend and proxies `/api/` and `/snapshots/` to the API on
127.0.0.1:9000, and `/stream/` and `/ws` to the camera/AI service on 127.0.0.1:9001. It
covers ISO 27001 A.8.20, A.8.24 and A.8.15.

## Install

1. Build the frontend (`cd frontend && npm run build`) and copy `frontend/dist/` to the
   `root` path in the config.
2. Replace every `<<PLACEHOLDER>>` (web root, ACME webroot, certificate paths). Obtain the
   certificate with `certbot certonly --webroot -w /var/www/letsencrypt -d parkai.immensecode.ai`.
3. Copy the file to `/etc/nginx/conf.d/parkai.conf`. It has to be included inside `http {}`,
   because it defines `log_format`, `limit_req_zone`, `map` and `upstream`.
4. Run `nginx -t && systemctl reload nginx`.
5. Check the result: <https://www.ssllabs.com/ssltest/> should give A or A+. Then run
   `curl -sI https://parkai.immensecode.ai/` and confirm the HSTS, CSP, X-Frame-Options and
   Referrer-Policy headers. `curl -I .../docs` should return 404.

On nginx older than 1.25.1, replace `http2 on;` with `listen 443 ssl http2;`.

## Notes

- **Logs leave out query strings.** The `parkai_noquery` format logs `$uri` only, and it
  leaves out the Referer, because media URLs carry a token in `?mt=`. Keep this format on
  every `access_log`. The error log can still contain the full request line, so restrict
  access to it.
- **Uvicorn access logs.** Uvicorn's own access log (`run_server.py`,
  `run_camera_ai_server.py`, with the default `access_log=True`) records full paths
  *including* `?mt=` tokens. Disable it (`access_log=False`) or filter it, since nginx now
  provides the access log.
- **Forwarded headers.** `X-Forwarded-For` is set to `$remote_addr`, overwriting any value
  the client sent, because nginx is the edge proxy. Bind the backends to 127.0.0.1 only, so
  nobody can reach them directly and spoof these headers.
- **Content-Security-Policy.** The CSP header must match the `<meta>` CSP that
  `frontend/vite.config.js` injects into production builds. The header adds
  `frame-ancestors 'none'`. If you change one, change the other.
- **Auth rate limit.** `/api/v1/auth/` is limited to 10 requests per minute per IP, with a
  burst of 10. Requests over the limit get HTTP 429.
- **OCSP stapling.** Stapling is enabled, but Let's Encrypt certificates no longer include
  an OCSP URL. nginx logs a warning about this, and the warning is harmless.
- **Not validated.** nginx was not available where this config was written, so `nginx -t`
  has not been run against it. Run it before you deploy.
