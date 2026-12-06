# Fronius Solar.web for Gladys Assistant

An external integration for [Gladys Assistant](https://gladysassistant.com)
that follows **Fronius PV systems through the Solar.web cloud**, with the
official **Solar.web Query API** (SWQAPI): solar production, house
consumption, grid import and export, battery level and flows, production of the
day, month and year, self-consumption, and the error messages Solar.web logs.

> **Developed without the hardware: feedback welcome.** It was written from the
> Solar.web Query API documentation (manual and Swagger) and tested against a
> fake server faithful to it, but not with a real Query API access yet.

**Prefer the local integration when you can.** If the inverter is on the same
network as Gladys, the [Fronius integration](https://github.com/guim31/gladys-fronius)
reads its local Solar API: free, every 15 seconds, more detailed. This one is
for PV systems Gladys cannot reach locally.

## What you get

- One device per PV system followed, with only the features it measures (Smart
  Meter: house and grid; battery: level and flows).
- A dashboard widget per PV system (flows, today, chart of the day, status).
- Scene triggers: PV system offline, new error message, grid export above a
  threshold.
- A **Test the connection** action that lists the PV systems of the key.

## Requirements

- Gladys 5.1.0 or later, with Internet access.
- A **Solar.web Query API access**: a paid Fronius service for business
  partners, billed per data point
  ([fronius.com/en/solarweb-query-api](https://www.fronius.com/en/solarweb-query-api)).
- An API key (AccessKeyId and AccessKeyValue) created in the Solar.web user
  settings. Error messages need supervisor rights on the PV system.

## Installation

In Gladys: **Integrations → Install from GitHub**, then enter
`https://github.com/guim31/gladys-solarweb`. Fill in the key in the
configuration, then add the PV systems from the **Discovery** tab.

The user documentation, in four languages, is in [`docs/`](docs/en.md).

## Quotas and limits

- The power flow is read every 5 to 60 minutes (one data point per PV system
  and read); energies and messages once an hour; the list of systems once a
  day. On HTTP 429 every request pauses for the delay Solar.web gives.
- Only the PV systems added to Gladys are read.
- Read-only: the Query API drives nothing.
- One device per PV system, no detail per inverter, meter or battery.

## Development

```bash
npm ci
npm run format:check && npm run lint && npm test
npx -y github:GladysAssistant/integration-store --skip-image-check .
```

The tests run against the SDK's fake Gladys and a fake Solar.web API
(`test/helpers/fakeSolarweb.js`) that follows the documentation: key headers,
401 on a wrong key, 403, 404, 400 on a bad parameter, 429 with
`x-rate-limit-reset`. The fixtures are the documentation's own examples.
`SOLARWEB_API_URL` points the container at another API root (tests only).

## Credits

- Fronius, for the public Solar.web Query API documentation and Swagger.
- [drc38/Fronius_solarweb](https://github.com/drc38/Fronius_solarweb) (Home
  Assistant) and [drc38/python-fronius-web](https://github.com/drc38/python-fronius-web)
  (MIT), read for the endpoints and the answer shapes.
- Cover: the Fronius logo from
  [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Fronius-logo.png)
  (public domain as a simple logo; a trademark of Fronius International GmbH).
- [guim31/gladys-fronius](https://github.com/guim31/gladys-fronius), whose
  device names and widget this integration shares.

## License

Apache-2.0, see [LICENSE](LICENSE).

Not affiliated with Fronius International GmbH. Fronius and Solar.web are
trademarks of their owners.
