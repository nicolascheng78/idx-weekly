# IDX Weekly

A static migration of the Skyline design. Open the latest and earlier archived Indonesian market briefings, use the watchlist and valuation tools, and keep personal edits on this browser.

GitHub Pages serves this repository's root. The website needs no account, ChatGPT, server API, or live quote feed. A GitHub Actions workflow collects official KSEI cash-dividend notices and United Tractors issuer filings every Friday at 19:37 WIB (12:37 UTC), validates the entries, and publishes them to Pages without manual review. Each source is checked independently. If one source is inaccessible, another can still publish verified notices. If all sources fail or none has a notice in the date range, the existing archive remains intact. Published market data are historical snapshots from the original preview, not current market information. Personal holdings are empty on a fresh load; any entries added are stored only in the browser and are not sent to a server.

To review locally, run `python3 -m http.server 8000` from this directory. Run the Update and deploy IDX Weekly workflow manually with refresh enabled to update outside the weekly schedule. Disable the workflow to pause automation. Auth and cloud sync are not enabled.
