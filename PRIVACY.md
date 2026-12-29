# DarkLens privacy notice

This notice covers the DarkLens 0.2.1 Chrome extension and the reference backend in this repository.

## What happens during a scan

DarkLens reads visible page text, prices, checkbox states, layout and timer information on the tab you choose. It uses these details to explain offers and compare prices. The extension does not submit your order.

- **Verify locally** runs on your device without uploading the scan.
- **Review a checkout** captures the visible tab locally. DarkLens covers detected private regions before displaying the preview. The capture can contain personal details. Automatic masking may miss names, addresses or other text. Keep optional masks enabled and choose local verification if you are unsure.
- **Send a checkout check** sends the masked image and extracted page details, including visible text, to your configured backend. The reference backend can send the image and page details to Google Gemini for wording and visual analysis. This can happen even when the backend runs on your computer. Provider retention depends on the backend operator's API account.
- **Send a countdown check** shares timing, price and scan metadata, including previous observations when available. This check omits screenshots and page controls. Backend checkout comparisons send updated bill lines and associated controls without a new screenshot.

## Storage and controls

DarkLens keeps up to 40 recent page records in local extension storage for comparisons. Records include scan identifiers, timestamps, prices, totals and timer state. Keys include the site and path and may include a short hash of query parameters. A path can itself contain personal details. The history excludes screenshots and full control text. Removing the extension clears local extension storage.

Chrome sync storage holds the configured backend address, which can sync across devices. Any optional access token is stored in device-local extension storage (`chrome.storage.local`) and is not synced across devices (legacy synced tokens are migrated automatically on load). Remote backend URLs must use `https://` (`http://` is restricted to localhost / `127.0.0.1`). Reset settings in Options before removing the extension. Connection tests contact the configured backend and include the token if entered. Use only a backend you trust.

The reference backend has no scan database. It logs request and performance metadata and uses client IP addresses for rate limiting. Hosting providers and custom backend operators control their own logs and retention. Exported reports are under your control and can contain page text or images. Review them before sharing and delete unwanted copies yourself.

For privacy concerns, [contact the maintainer privately](https://github.com/dheerajdullur/Dark-Lens/security/advisories/new). Do not post personal data or checkout captures in public issues.
