# Web Analytics without prior consent: assessment

Date: 2026-12-20. Required by the AEPD guide on audience measurement (January 2024), section III.C.2.
This is an engineering assessment, not legal advice.

## Sources

- AEPD: <https://www.aepd.es/guias/guia-cookies-analiticas-externas.pdf>
- Cloudflare beacon: <https://developers.cloudflare.com/speed/observatory/rum-beacon/>
- Cloudflare DPA v6.4: <https://www.cloudflare.com/cloudflare-customer-dpa/>
- Cloudflare privacy policy (2025-11-04): <https://www.cloudflare.com/privacypolicy/>
- EDPB Guidelines 2/2023 on the technical scope of art. 5(3) ePrivacy

## Conditions

| AEPD condition | Status |
| --- | --- |
| Purpose limited to audience measurement, anonymous statistics | Met: page views, referrer, device, browser, country, load timings |
| No matching with other data, no cross-site tracking | Met per Cloudflare's documentation; the site sends it nothing else |
| Users informed | Met: privacy page, three languages |
| Cookie life up to 13 months | Not applicable: no cookies or storage used by the beacon |
| Retention up to 25 months | Met: six months of access |
| Processor contract under GDPR art. 28, transfers safeguarded | Met: DPA incorporated in the Self-Serve Subscription Agreement |
| No reuse of the data | Partly: see below |

Opt-out is offered under GDPR art. 21 (legitimate interest), although the guide does not require it.

## Residual risks

1. The DPA limits processing to providing the services, but has no explicit "no reuse" sentence. The
   privacy policy lets Cloudflare aggregate end-user data as controller and does not say whether that
   covers beacon data.
2. The AEPD guide speaks of cookies "or similar technologies". The EDPB reads art. 5(3) broadly
   enough to include a script that sends data, so the exemption is what the default relies on.
3. The beacon also reports a browser memory metric, which is not in the AEPD list of measurements.

If certainty is required, ask a privacy adviser about these three points. The conservative
alternative is loading the beacon only after consent.

## Browser storage and third-party loads, 2026-12-21

Method: code (`website/consent.js`, `website/_headers`, every page's `<script>` tags) and
`curl -D -` on `/`, `/privacy.html` and a `?utm_source=` URL (no cookie in any response). A clean-profile
browser check of the same list is recorded after deploy, in the compliance report.

| Item | Provider | Purpose | Duration | Class | Can identify a person or device |
| --- | --- | --- | --- | --- | --- |
| localStorage `jobshell.analytics` = `off` | Jobshell | remember the statistics opt-out | until turned back on | strictly necessary | no |
| localStorage `jobshell.analytics.probe` | Jobshell | check that the opt-out can be saved | written and removed at once, every load | strictly necessary | no |
| Web Analytics script and report request | Cloudflare (processor) | aggregate visits and performance | six months of access | audience measurement, not strictly necessary | page address with query, referrer, per-view random id, IP in transit (Cloudflare says it is discarded) |
| `NEL` and `Report-To` response headers (`success_fraction` 0, `max_age` 604800) | Cloudflare (hosting default) | the browser may report a failed load | browser remembers the endpoint 7 days | hosting diagnostics | page address and IP in transit, only on failure |

State by state:
- Before a choice, the script loads (opt-out model) and the probe is written then removed.
- After opting out: key `off`, the page reloads, the script is not loaded again.
- After opting back in: key removed, script loads.
- Return visit: the saved opt-out holds. If storage is blocked, the script never loads.
- The site stores no IP address, full URL, referrer or analytics identifier. The first touch (migration
  0007) keeps only the referring host, the landing path without query, and utm and ref labels, and
  lives in page memory until a form is sent.

Banner: with this inventory a consent banner is not required if the audience-measurement exemption
holds, and adding one would be optional. It becomes necessary if the exemption does not apply to this
script, because the script loads before any choice. That question is for the Spanish adviser (risks 1
to 3 above and risk 4 below).

4. The `NEL` reporting headers come from the Cloudflare zone, not from this repository. They are
   disclosed in the notice. Whether to switch them off in the zone is a hosting decision.
