# Temperature Monitor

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
| `API_PORT`, `CORS_ORIGIN`, `WEB_PORT`, `OUTDOOR_LAT`, `OUTDOOR_LON` | the API (and the published port in `docker-compose.yml`) |
| `WIFI_SSID`, `WIFI_PASSWORD`, `API_IP` (plus `API_PORT`) | the firmware, via `embedded/flash.sh` |
| `NEXT_PUBLIC_API_URL` | the web app, baked in at build time |

Quote values that contain spaces, and avoid `$` in values (Docker Compose treats it as
a variable). The Postgres password only takes effect when the database volume is first
created. Changing it later needs `ALTER USER` or a fresh volume.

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
calls it: a short press is a `stoke`, holding it 5 seconds is a `cold-start`.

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

**`GET /health`** returns `{ "ok": true }`.

CORS is open to any origin by default. Set `CORS_ORIGIN` in `.env` to restrict it.

### Local development without Docker for the API

```
docker compose up -d postgres     # from the top-level folder
cd api
npm install
npm run dev                       # http://localhost:3500 (reads the top-level .env)
```

## Web app (`web/`)

A static Next.js export (`output: 'export'`) with temperature and humidity line
charts, a time-range picker (1 hour, 6 hours, 24 hours, 7 days, custom) and a data
table. Rolling ranges refresh every 10 seconds.

```
cd web
npm install
npm run dev          # http://localhost:5500
npm run build        # static site in web/out, host anywhere
```

In Docker, the web container's nginx proxies `/api/*` to the API, so the UI works from any
address (LAN IP, `pi.local`, Tailscale). Outside Docker, the API address comes from
`NEXT_PUBLIC_API_URL` in the top-level `.env` and is baked in at build time. An environment variable overrides the file:

```
NEXT_PUBLIC_API_URL=http://<api-host>:3500 npm run build
```

## Firmware (`embedded/`)

The sketch is `embedded/temperature-monitor.ino`, built for Device OS **2.0.1**. It
reads the sensor every 2 seconds, prints readings over USB serial, joins Wi-Fi,
and POSTs a reading to the API every 10 seconds. It stays off the Particle cloud
(`SYSTEM_MODE(SEMI_AUTOMATIC)`), so no device claim is needed.

### Configure

Set these in the top-level `.env`:

- `WIFI_SSID` and `WIFI_PASSWORD` — a **2.4 GHz** WPA/WPA2 network. The Photon can't use 5 GHz, WPA3 or captive-portal networks. Quote values that contain spaces.
- `API_IP` and `API_PORT` — the address of the machine running the API.

The Photon can't read a `.env` file itself, so `flash.sh` turns these values into a
generated, git-ignored `embedded/secrets.h` at build time. The credentials are also baked into
the firmware binary and sent to Particle's cloud build service as part of the build.

The Photon and the API host must be on the same network, and that network must
allow devices to talk to each other. Public Wi-Fi such as Dartmouth Public blocks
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
