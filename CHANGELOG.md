# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [1.0.0] - 2026-12-06

### Added

- Fronius PV systems through the Solar.web Query API (cloud): one device per
  PV system with solar production, house consumption, grid import and export
  (Smart Meter), battery level, charging and discharging (battery), production
  of the day, month and year, self-consumption of the day and the last error
  message.
- Configuration: access key (AccessKeyId, AccessKeyValue), PV systems
  followed (all by default), refresh interval from 5 to 60 minutes, export
  threshold, language of the names.
- Scene triggers: PV system offline, new error message, grid export above the
  threshold.
- "Solar.web" dashboard widget, one PV system per instance, with a chart of the
  day and a status list that can be hidden.
- "Test the connection" action, listing the PV systems of the key.
- Billed data points kept low: energies and messages read once an hour, only
  the PV systems added to Gladys read, a pause on HTTP 429.

[Unreleased]: https://github.com/guim31/gladys-solarweb/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/guim31/gladys-solarweb/releases/tag/v1.0.0
