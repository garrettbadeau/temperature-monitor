// Read a DHT11 temperature/humidity sensor on D2, print readings over USB serial,
// keep the Photon on Wi-Fi, and POST readings to the temperature-monitor API.
// Wiring: DHT11 + -> 3V3, - -> GND, OUT -> D2.

#include "PietteTech_DHT.h"
#include "secrets.h"  // generated from .env by flash.sh (not committed)

// ---- Wi-Fi settings (from .env) ----
const char* WIFI_SSID     = SECRET_WIFI_SSID;
const char* WIFI_PASSWORD = SECRET_WIFI_PASSWORD;
const unsigned long WIFI_TIMEOUT_MS = 30000;  // how long to wait for a connection

// ---- API settings: the machine running `docker compose up` in /api (from .env) ----
const IPAddress API_IP(SECRET_API_IP);
const uint16_t  API_PORT = SECRET_API_PORT;

#define DHT_PIN  D2
#define DHT_TYPE DHT11

const unsigned long SAMPLE_INTERVAL_MS = 60000;  // read the sensor and POST a reading this often
const unsigned long RETRY_INTERVAL_MS  = 5000;   // after a failed sensor read, try again this soon

void dht_wrapper();  // must be declared before the sensor object
PietteTech_DHT dht(DHT_PIN, DHT_TYPE, dht_wrapper);

// Join Wi-Fi only; don't connect to the Particle cloud (no account needed).
SYSTEM_MODE(SEMI_AUTOMATIC);
// Run networking on its own thread so a failed Wi-Fi connect can't block the sketch.
SYSTEM_THREAD(ENABLED);

void dht_wrapper() {
    dht.isrCallback();
}

bool connectWiFi() {
    Serial.printlnf("Connecting to Wi-Fi network \"%s\"...", WIFI_SSID);
    WiFi.on();
    WiFi.clearCredentials();  // forget previously saved networks so we only join WIFI_SSID
    WiFi.setCredentials(WIFI_SSID, WIFI_PASSWORD, WPA2);
    WiFi.connect();

    unsigned long start = millis();
    while (!WiFi.ready() && millis() - start < WIFI_TIMEOUT_MS) {
        delay(250);
    }

    if (WiFi.ready()) {
        Serial.printlnf("Wi-Fi connected: SSID=%s  IP=%s  RSSI=%d dBm",
                        WiFi.SSID(), WiFi.localIP().toString().c_str(), (int)WiFi.RSSI().getStrengthValue());
        return true;
    }
    Serial.println("Wi-Fi connection failed (check SSID/password, 2.4 GHz network)");
    return false;
}

// POST a JSON body to `path` and print the HTTP status line. True if the API answered 201.
bool postJson(const char* path, const char* body) {
    TCPClient client;
    if (!client.connect(API_IP, API_PORT)) {
        Serial.printlnf("POST failed: could not connect to %s:%u",
                        API_IP.toString().c_str(), API_PORT);
        return false;
    }

    client.printlnf("POST %s HTTP/1.1", path);
    client.printlnf("Host: %s:%u", API_IP.toString().c_str(), API_PORT);
    client.println("Content-Type: application/json");
    client.printlnf("Content-Length: %u", (unsigned)strlen(body));
    client.println("Connection: close");
    client.println();
    client.print(body);

    // Read just the status line (e.g. "HTTP/1.1 201 Created").
    char status[64];
    size_t n = 0;
    unsigned long start = millis();
    while (millis() - start < 5000 && n < sizeof(status) - 1) {
        if (client.available()) {
            char c = client.read();
            if (c == '\r' || c == '\n') break;
            status[n++] = c;
        } else if (!client.connected()) {
            break;
        } else {
            delay(10);
        }
    }
    status[n] = '\0';
    client.stop();

    if (n == 0) {
        Serial.println("POST failed: no response from API");
        return false;
    }
    Serial.printlnf("POST %s -> %s", path, status);
    return strstr(status, " 201 ") != nullptr;
}

// Record a stoke on the API (the server timestamps it).
bool postStoke() {
    return postJson("/start-fire", "{\"event\":\"stoke\"}");
}

bool postReading(float tempC, float humidityPct) {
    char body[64];
    snprintf(body, sizeof(body), "{\"tempC\":%.1f,\"humidityPct\":%.0f}", tempC, humidityPct);
    return postJson("/capture", body);
}

// Clicking the Photon's SETUP button records a stoke. The handler only sets a flag;
// the HTTP POST happens in loop().
volatile bool stokeRequested = false;

void onButtonClick(system_event_t event, int clicks) {
    stokeRequested = true;
}

// We own the RGB LED: solid green normally, then a timed, non-blocking sequence for
// button feedback. Red = stoke delivered to the API; amber = stoke NOT delivered.
void ledGreen() { RGB.color(0, 255, 0); }
void ledOff()   { RGB.color(0, 0, 0); }

const unsigned long LED_BLINK_MS = 100;   // each on/off half-period of the quick blinks
const unsigned long LED_HOLD_MS  = 3000;  // solid color after the blinks
const int           LED_BLINKS   = 3;

struct LedSequence {
    bool active = false;
    uint8_t r = 0, g = 0, b = 0;
    int step = 0;                 // 0..2*LED_BLINKS-1: blink on/off; 2*LED_BLINKS: hold
    unsigned long stepStarted = 0;
} led;

void ledShowStep() {
    bool on = led.step >= 2 * LED_BLINKS || led.step % 2 == 0;
    if (on) RGB.color(led.r, led.g, led.b);
    else ledOff();
}

// Blink the color LED_BLINKS times, hold it for LED_HOLD_MS, then back to green.
void ledStartSequence(uint8_t r, uint8_t g, uint8_t b) {
    led.active = true;
    led.r = r; led.g = g; led.b = b;
    led.step = 0;
    led.stepStarted = millis();
    ledShowStep();
}

// Call every loop(); advances the sequence without blocking.
void ledUpdate() {
    if (!led.active) return;
    unsigned long duration = led.step >= 2 * LED_BLINKS ? LED_HOLD_MS : LED_BLINK_MS;
    if (millis() - led.stepStarted < duration) return;  // rollover-safe
    led.step++;
    if (led.step > 2 * LED_BLINKS) {
        led.active = false;
        ledGreen();
        return;
    }
    led.stepStarted = millis();
    ledShowStep();
}

// Handle a pending SETUP-button click: try to report the stoke, then show whether it
// was delivered (red) or not (amber).
void handleStokeButton() {
    if (!stokeRequested) return;
    stokeRequested = false;

    bool delivered = false;
    if (WiFi.ready()) {
        Serial.println("Button clicked: reporting stoke");
        delivered = postStoke();
        if (!delivered) Serial.println("Stoke POST failed; stoke not recorded");
    } else {
        Serial.println("Button clicked but Wi-Fi is down; stoke not sent");
    }

    if (delivered) ledStartSequence(255, 0, 0);
    else ledStartSequence(255, 120, 0);
}

// ---- Sampling schedule ----
// lastAttempt is when we last tried to read the sensor; sampleDelayMs is how long to
// wait after that attempt before trying again (full interval on success, short on failure).
unsigned long lastAttempt = 0;
unsigned long sampleDelayMs = 0;  // 0 so the first sample happens right away at boot

bool sampleDue() {
    return millis() - lastAttempt >= sampleDelayMs;  // unsigned: safe across millis() rollover
}

// Read the sensor, print it, and POST it if Wi-Fi is up. Returns true if the read succeeded.
bool readAndReportSample() {
    int result = dht.acquireAndWait(1000);
    if (result != DHTLIB_OK) {
        Serial.printlnf("Failed to read from DHT11 (error %d)", result);
        return false;
    }

    float tempC    = dht.getCelsius();
    float humidity = dht.getHumidity();
    Serial.printlnf("Temperature: %.1f C (%.1f F)  Humidity: %.0f%%  Wi-Fi: %s",
                    tempC, dht.getFahrenheit(), humidity,
                    WiFi.ready() ? "connected" : "disconnected");

    if (WiFi.ready()) {
        postReading(tempC, humidity);
    }
    return true;
}

void sampleIfDue() {
    if (!sampleDue()) return;
    lastAttempt = millis();
    sampleDelayMs = readAndReportSample() ? SAMPLE_INTERVAL_MS : RETRY_INTERVAL_MS;
}

void setup() {
    RGB.control(true);
    ledGreen();
    System.on(button_click, onButtonClick);
    Serial.begin(9600);
    delay(3000);  // give the serial monitor time to attach so we see the connect messages
    WiFi.setListenTimeout(1);  // if listening mode is ever entered, leave it after 1s
    connectWiFi();
}

void loop() {
    // Never stay in listening mode (the Photon-XXXX access point). The system enters it
    // when SETUP is held 3s+ or if a connect attempt fails.
    if (WiFi.listening()) WiFi.listen(false);

    // Retry Wi-Fi if the connection drops.
    if (!WiFi.ready() && !WiFi.connecting()) {
        Serial.println("Wi-Fi lost, reconnecting...");
        WiFi.connect();
    }

    handleStokeButton();
    ledUpdate();
    sampleIfDue();
}
