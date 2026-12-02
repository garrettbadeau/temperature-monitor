# Temperature Monitor

> **A quick weekend-style hack, built with [Claude](https://claude.com/claude-code).** I heat my
> home with wood and got curious how energy-efficient the house really is. I also wanted to
> check the indoor temperature and humidity while I'm at work or traveling, without buying an
> expensive smart-thermostat system. So I put this together quickly with Claude: a ~$20 sensor
> on a Particle Photon, a small API, and a web dashboard. It works for me, but it's a hobby
> project, not production software. Expect rough edges, and see [Security notes](#security-notes)
> before exposing it to the internet.

A Particle Photon with a DHT11 sensor that measures temperature and humidity and
sends readings over Wi-Fi to an API, which stores them in Postgres. A static web
app charts the data.

```
Photon + DHT11  --POST /capture-->  API (Express) --> Postgres
                                       ^
                          GET /data    |
                                    Web app (static Next.js)
```

```
temperature-monitor/
  docker-compose.yml   API + web + Postgres
  .env                 all configuration and secrets (not committed)
  embedded/            Photon firmware (Particle / C++)
  api/                 Express + TypeScript API (and its Dockerfile)
  web/                 Next.js static site (charts)
```

## Configuration and secrets

All configuration lives in one top-level `.env` file, which is git-ignored. Copy the
template and fill it in:

```
cp .env.example .env
```

| Variables | Used by |
|-----------|---------|
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_PORT` | `docker-compose.yml`, and the API when run outside Docker |
| `API_PORT`, `CORS_ORIGIN`, `WEB_PORT`, `OUTDOOR_LAT`, `OUTDOOR_LON`, `WOOD_KG_PER_LOAD`, `WOOD_KWH_PER_KG`, `STOVE_EFFICIENCY`, `STEADY_TOLERANCE_C`, `WOOD_PURCHASED_CORDS`, `WOOD_KG_PER_CORD`, `TARGET_INDOOR_F` | the API (and the published port in `docker-compose.yml`) |
| `WIFI_SSID`, `WIFI_PASSWORD`, `API_IP` (plus `API_PORT`) | the firmware, via `embedded/flash.sh` |
| `NEXT_PUBLIC_API_URL` | the web app, baked in at build time |

Quote values that contain spaces, and avoid `$` in values (Docker Compose treats it as
a variable). The Postgres password only takes effect when the database volume is first
created. Changing it later needs `ALTER USER` or a fresh volume.

## Security notes

This is built for a trusted home network:

- **The API has no authentication.** Anyone who can reach it can read data and post
  readings or fire events. Keep it on your LAN or behind a VPN (I use Tailscale, see below). Don't
  port-forward it to the internet.
- `CORS_ORIGIN` defaults to `*`. Restrict it if the API is reachable by anything you don't trust.
- Change `POSTGRES_PASSWORD` from the template value. Postgres is bound to `127.0.0.1` only.
- Wi-Fi credentials are compiled into the firmware binary and sent to Particle's cloud
  build service. Use a network you're comfortable with that for.
- `.env`, `embedded/secrets.h` and `embedded/*.bin` are git-ignored. Never commit them.

## Hardware

| DHT11 pin | Photon pin |
|-----------|------------|
| `+` (VCC) | `3V3`      |
| `-` (GND) | `GND`      |
| `OUT`     | `D2`       |

This assumes a 3-pin DHT11 breakout board, which has the pull-up resistor built in.
A bare 4-pin sensor needs a ~10 kΩ resistor between DATA and 3V3.

The DHT11 reports whole degrees (1 °C) and whole percent humidity, with about ±2 °C
accuracy. Use a DHT22, SHT31 or BME280 if you need more resolution.

## API (`api/`)

Runs in Docker along with Postgres, from the top-level folder:

```
docker compose up -d --build
```

| Service  | Host address            | Notes                                      |
|----------|-------------------------|--------------------------------------------|
| Web app  | `http://localhost:5500` | Static site served by nginx; API address baked in at build time |
| API      | `http://localhost:3500` | Listens on all interfaces so the Photon can reach it |
| Postgres | `127.0.0.1:5435`        | user/password/db: `temperature` / `temperature` / `temperature_monitor` |

The ports are 3500, 5500 and 5435 to avoid clashing with other local services. Change
`API_PORT` and `POSTGRES_PORT` in `.env` if needed. The `readings` table is created
automatically on startup.

### Endpoints

**`POST /capture`** saves a reading.

```json
{ "tempC": 24.5, "humidityPct": 38, "timestamp": "2026-11-06T12:00:00Z" }
```

`timestamp` is optional (ISO-8601) and defaults to the server's current time. It
returns `201` with the saved row, or `400` if a field is missing or invalid
(`humidityPct` must be 0–100).

**`POST /start-fire`** records a fire event at the current server time. The body is
`{ "event": "cold-start" | "stoke" }` (default `stoke`). It returns `201` with
`{ id, event, timestamp }`, or `400` for an unknown event. The Photon's SETUP button
calls it with a `stoke` on each click. `cold-start` is still accepted (older rows use it)
but the firmware no longer sends it.

**`GET /data?start=<ISO>&end=<ISO>`** returns `{ "readings": [...], "starts": [...], "outdoor": [...] }`,
all oldest first and filtered to `start <= timestamp <= end` (`starts` are fire
events, each with an `event`; `outdoor` are outdoor temperature/humidity readings). Both parameters are optional. `readings` holds at most the 10,000 most
recent matching rows. It returns `400` for invalid dates or `start` after `end`.

```
curl "http://localhost:3500/data?start=2026-11-06T00:00:00Z&end=2026-11-07T00:00:00Z"
```

**Outdoor weather:** if `OUTDOOR_LAT` and `OUTDOOR_LON` are set, the API polls
[Open-Meteo](https://open-meteo.com) (free, no API key) every 15 minutes for the current outdoor
temperature and humidity and stores it in `outdoor_readings`. Leave them blank to disable it.

**`GET /heat-loss?windowHours=48&start=<ISO>&end=<ISO>&steadyOnly=1`** estimates the
house's heat-loss coefficient from wood-stove loads. All parameters are optional
(defaults: 48-hour windows over the last 14 days). It returns one rolling window per
hour:

- `degreeHours`: the sum over each hour of `max(0, indoor − outdoor)`, using the hourly
  mean indoor temperature and Open-Meteo's hourly outdoor temperature. There is no fixed
  base temperature, so it floats with how warm the house actually was.
- `woodKwh`: loads × `WOOD_KG_PER_LOAD` × `WOOD_KWH_PER_KG` × `STOVE_EFFICIENCY`. Every
  `cold-start` and `stoke` counts as one load. The defaults are 9 kg, 4.7 kWh/kg and 0.72
  (HHV basis), or 30.5 kWh delivered per load.
- `ua` (kW/°C) = `woodKwh / degreeHours`, and `kwhPerDegreeDay` = 24 × `ua` (kWh per °C-day).
- `steady`: whether the indoor temperature at the end of the window is within
  `STEADY_TOLERANCE_C` of the start. Stored heat only cancels out in steady windows, so use
  `steadyOnly=1` to keep just those.
- `coverage` is the fraction of hours that had both indoor and outdoor data. `ua` is `null`
  below 80%.

Hourly outdoor temperatures are fetched from Open-Meteo every hour. On startup the API
backfills them back to the first indoor reading (up to 92 days).

Caveats: moisture content and stove efficiency dominate the error, the DHT11's ±2 °C offset
shifts absolute values directly, and solar and internal gains make UA look better than it is.
A single window with a few loads is noisy, so prefer 7-day windows for a stable figure.

**`GET /wood-forecast[?cords=5&targetF=70&ua=<kW/°C>]`** estimates when the wood runs out:

1. **UA** is measured over everything logged since the first fire (the same math as
   `/heat-loss`, as one long window). `ua=` overrides it for what-if runs.
2. **Wood left** is `WOOD_PURCHASED_CORDS` minus what the logged loads burned (each load is
   `WOOD_KG_PER_LOAD`). A cord is `WOOD_KG_PER_CORD` kg (default 1,400) at the same delivered
   kWh/kg as above. The cords are assumed to be on hand when logging started.
3. **Weather** is last winter's hourly temperatures for the same calendar hours (fetched
   from Open-Meteo's archive on first use), through June 1. Heat needed per hour is
   `UA × max(0, target − outdoor)` with the target at `TARGET_INDOOR_F` (70 °F).

It returns the run-out date plus an earliest/latest range (UA ±20%), the cords needed for
the whole season, and wood remaining per day. When there isn't enough data (under 24 hours
since the first fire, or under 80% indoor/outdoor overlap), `forecast` is `null` with a
`reason`. `estimate.confidence` is `low` with fewer than 20 loads, under 7 days of data, or a
drifting indoor temperature.

**`GET /health`** returns `{ "ok": true }`.

CORS is open to any origin by default. Set `CORS_ORIGIN` in `.env` to restrict it.

### Local development without Docker for the API

```
docker compose up -d postgres     # from the top-level folder
npm install                       # installs every workspace (api, web, packages/*)
npm run dev -w api                # http://localhost:3500 (reads the top-level .env)
npm test                          # builds the packages, then runs all workspace tests
npm run typecheck                 # builds the packages, then typechecks api, web and packages
```

Shared code lives in `packages/`:
- `openapi/` is the API description, written as YAML under `src/` (`openapi.yaml` plus
  `$ref`'d endpoint, schema and response files). `npm run openapi` bundles
  it with Redocly to `dist/openapi.yaml` and generates TypeScript types with Orval. The API
  validates every request against the bundled spec and serves it at `/openapi.yaml`. Run
  `npm run lint -w packages/openapi` to lint it.
- `db/` is the drizzle schema (`src/schema.ts`), connection helpers and SQL migrations
  (`drizzle/`). The API applies pending migrations at startup. After editing the schema, run
  `npm run generate -w packages/db` and commit the new migration.
- `open-meteo/` validates Open-Meteo responses with zod.

API code is grouped by module (`api/src/<module>/`), with each test next to its source.

## Web app (`web/`)

The web app is an npm workspace that imports its API response types from `packages/openapi`;
`npm run dev`, `build` and `typecheck` regenerate them first, so there is nothing to remember.

A static Next.js export (`output: 'export'`) with temperature and humidity line
charts, a time-range picker (1 hour, 6 hours, 24 hours, 7 days, custom) and a data
table. Rolling ranges refresh every 10 seconds. Below the climate charts, a rolling
heat-loss (UA) chart (24 hour, 48 hour or 7 day windows, last 30 days, steady windows
only) and a wood-supply forecast card show the `/heat-loss` and `/wood-forecast` results.

```
npm install                # top-level folder, once
npm run dev -w web         # http://localhost:5500
npm run build -w web       # static site in web/out, host anywhere
```

In Docker, the web container's nginx proxies `/api/*` to the API, so the UI works from any
address (LAN IP, `pi.local`, Tailscale). Outside Docker, the API address comes from
`NEXT_PUBLIC_API_URL` in the top-level `.env` and is baked in at build time. An environment variable overrides the file:

```
NEXT_PUBLIC_API_URL=http://<api-host>:3500 npm run build -w web
```

### Remote access with Tailscale

When I'm away from home I open the web app over [Tailscale](https://tailscale.com), a
WireGuard-based VPN. The machine running Docker and my phone/laptop are on the same
tailnet, so I just browse to `http://<machine-tailscale-name-or-100.x-ip>:5500`. Nothing
is port-forwarded on my router and nothing is exposed to the public internet. This works
without extra configuration because the web container proxies `/api/*` to the API, so the
page works from whatever address you reach it at. The Photon still posts to the API over
the home Wi-Fi LAN (`API_IP`), so it never touches Tailscale.

## Firmware (`embedded/`)

The sketch is `embedded/temperature-monitor.ino`, built for Device OS **2.0.1**. It
reads the sensor every 60 seconds, prints each reading over USB serial, joins Wi-Fi,
and POSTs the reading to the API. Clicking the SETUP button records a stoke
(`POST /start-fire`) and plays a red LED animation. It stays off the Particle cloud
(`SYSTEM_MODE(SEMI_AUTOMATIC)`), so no device claim is needed.

### Configure

Set these in the top-level `.env`:

- `WIFI_SSID` and `WIFI_PASSWORD` — a **2.4 GHz** WPA/WPA2 network. The Photon can't use 5 GHz, WPA3 or captive-portal networks. Quote values that contain spaces.
- `API_IP` and `API_PORT` — the address of the machine running the API.

The Photon can't read a `.env` file itself, so `flash.sh` turns these values into a
generated, git-ignored `embedded/secrets.h` at build time. The credentials are also baked into
the firmware binary and sent to Particle's cloud build service as part of the build.

The Photon and the API host must be on the same network, and that network must
allow devices to talk to each other. Public Wi-Fi (campuses, cafes, hotels) often blocks
this (client isolation), so a phone hotspot or home network works better. If the
host's IP changes, update `API_IP` in `.env` and reflash.

### Build and flash

Requires the [Particle CLI](https://docs.particle.io/getting-started/developer-tools/cli/)
(`npm install -g particle-cli`), `dfu-util` (`brew install dfu-util`), and a free
Particle account (`particle login`), because the build runs in Particle's cloud.

From the top-level folder:

```
./embedded/flash.sh                # build and flash
./embedded/flash.sh --build-only   # build only (embedded/firmware.bin)
```

The script generates `secrets.h`, compiles for Device OS 2.0.1, puts the Photon in
DFU mode and flashes it. If it can't enter DFU mode, hold SETUP, tap RESET, and
release SETUP when the LED blinks yellow, then run it again.

### Viewing readings

```
particle serial monitor
```

You should see lines like `Temperature: 24.0 C (75.2 F)  Humidity: 38%  Wi-Fi: connected`
and `POST /capture -> HTTP/1.1 201 Created`.

### Troubleshooting

- **Fast blinking green RGB LED:** the Photon is trying to connect to Wi-Fi.
- **`Wi-Fi connection failed`:** check the SSID and password, and that the network is 2.4 GHz.
- **`POST failed: could not connect`:** the API host isn't reachable. Check `API_IP`, that the Docker containers are up, and that both devices are on the same network.
- **`Failed to read from DHT11`:** check the wiring on D2.
- **Compile and device OS must match:** keep `DEVICE_OS` in `flash.sh` equal to the Photon's Device OS version (`particle identify` shows it). A mismatched build leaves the Photon blinking green and not running the app.

## License

[MIT](LICENSE)
