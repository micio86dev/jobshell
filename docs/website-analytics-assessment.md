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
