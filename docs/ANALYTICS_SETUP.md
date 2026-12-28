# Analytics setup

The QR Tools app uses the default QR GA4 measurement ID on non-development hosts; a build-time `VITE_GA_MEASUREMENT_ID` can override it.

## Production

- The QR stream `15882561026` uses measurement ID `G-2S8WCS3WBQ`. Google upgraded its tag to the existing container `GTM-WFZ3C238`, whose Google Analytics tag targets that measurement ID at Initialization - All Pages. The app loads the published `gtm.js` container for the default QR destination; it queues `gtag` commands but does not independently call `config` for this container (to avoid duplicate page views). The previous `gtag/js?id=G-2S8WCS3WBQ` endpoint returned HTTP 404 in both PC and cloud checks on 2026-12-28. [Current Google installation guide](https://developers.google.com/tag-platform/gtagjs).
- An optional `VITE_GTM_CONTAINER_ID` overrides the container. Use only a valid, published GTM container with the intended GA4 destination; never reuse a container for an unrelated property. A different `VITE_GA_MEASUREMENT_ID` without a GTM override retains the existing legacy gtag behavior. Do not use `G-774V8J1SPG` for QR Tools â€” it belongs to stream `5858842636` (VietSofts).
- Keep the legacy `vietsofts.thangdc.com` page on `G-774V8J1SPG`; that is correct for stream `5858842636`.
- Prior audit noted possible cross-stream mapping from `G-774V8J1SPG`. Verify current destination mapping and report hostname before attributing visits. Do not change the other tag without separate authorization.
- Analytics is disabled automatically on `localhost`, `127.0.0.1` and `*.local` to keep development hits out of production reports.

## Conversion tracking

- `pro_payment_confirmed` remains as a diagnostic custom event.
- `purchase` is sent with `transaction_id`, `value`, `currency: 'VND'` and one line item after a paid-order browser activation succeeds. An offline or failed browser activation may leave a paid order without this Analytics event.
- In GA4 Admin, mark `purchase` as a key event if conversion reporting is required. `totalRevenue` comes from `value`/`currency`.
- Validate with an isolated, uniquely tagged QA campaign and verify `gtm.js` 200, GA collect 2xx for `page_view`, `landing_cta_opened` and `checkin_started` in the intended stream. Exclude QA traffic from reporting. Real SePay payment or license activation tests require separate authorization; do not create orders to test analytics.

## Verification query

- Check `hostName = qr.thangdc.com` and `streamId = 15882561026` before reading any QR report.
- Filter to the QR hostname and exclude QA campaigns; no development host sessions. Compare GA4 purchase events with read-only paid-order aggregates; database/payment records are authoritative and GA4 can undercount browser activation failures.
