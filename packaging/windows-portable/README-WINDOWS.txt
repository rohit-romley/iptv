IPTV Proxy Portable (Windows)
=============================

This package runs the IPTV proxy server locally and opens the UI in your browser.

Quick start
-----------
1. Unzip the package.
2. Double-click Start-IPTV-Proxy.bat
3. Your browser opens to http://127.0.0.1:3000

Stop server
-----------
- Double-click Stop-IPTV-Proxy.bat

Notes
-----
- This build is local-only (HOST=127.0.0.1).
- Logs are written to logs/server.log
- Runtime PID is stored in run/server.pid
- If startup fails, open logs/server.log

Security
--------
This package includes baked provider credentials in config/app.env.
Treat the zip file as sensitive and do not share it publicly.

Troubleshooting
---------------
- If port 3000 is already in use, stop the conflicting process or set PORT in config/app.env.
- If browser does not open, manually go to http://127.0.0.1:3000
- If subtitles fail, verify OPENSUBTITLES_API_KEY is present in config/app.env
