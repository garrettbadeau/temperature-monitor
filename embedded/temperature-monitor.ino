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
const unsigned long POST_INTERVAL_MS = 60000;  // how often to send a reading

#define DHT_PIN  D2
#define DHT_TYPE DHT11

const unsigned long READ_INTERVAL_MS = 2000;  // DHT11 can be read at most ~1Hz

void dht_wrapper();  // must be declared before the sensor object
PietteTech_DHT dht(DHT_PIN, DHT_TYPE, dht_wrapper);
unsigned long lastRead = 0;
unsigned long lastPost = 0;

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

// Record a fire event ("stoke" or "cold-start") on the API.
bool postFireEvent(const char* event) {
    char body[48];
    snprintf(body, sizeof(body), "{\"event\":\"%s\"}", event);
    return postJson("/start-fire", body);
}

bool postReading(float tempC, float humidityPct) {
    char body[64];
    snprintf(body, sizeof(body), "{\"tempC\":%.1f,\"humidityPct\":%.0f}", tempC, humidityPct);
    return postJson("/capture", body);
}

// The Photon's SETUP button marks a fire event: a short press is a "stoke", holding
// it for COLD_START_HOLD_MS or more is a "cold-start". The handler only records the
// press; the HTTP POST happens in loop(). The server timestamps the event.
const unsigned long COLD_START_HOLD_MS = 5000;
volatile bool fireRequested = false;
volatile bool fireIsColdStart = false;
bool holdIndicated = false;  // LED already turned purple to say "release now for a cold start"

void onButtonStatus(system_event_t event, int duration) {
    if (duration == 0) return;  // press; the release event carries the hold time
    fireIsColdStart = (unsigned long)duration >= COLD_START_HOLD_MS;
    fireRequested = true;
}

// We own the RGB LED: solid green normally, red animation on a fire start.
void ledGreen() { RGB.color(0, 255, 0); }
void ledRed()   { RGB.color(255, 0, 0); }
void ledPurple() { RGB.color(160, 0, 255); }

// Stoke: blink red 3 times quickly, stay red 3 seconds. Cold start: blink purple
// 5 times, stay purple 5 seconds. Then back to green.
void fireLedAnimation(bool coldStart) {
    int blinks = coldStart ? 5 : 3;
    unsigned long holdMs = coldStart ? 5000 : 3000;
    for (int i = 0; i < blinks; i++) {
        coldStart ? ledPurple() : ledRed();
        delay(100);
        RGB.color(0, 0, 0);
        delay(100);
    }
    coldStart ? ledPurple() : ledRed();
    delay(holdMs);
    ledGreen();
}

void setup() {
    RGB.control(true);
    ledGreen();
    System.on(button_status, onButtonStatus);
    Serial.begin(9600);
    delay(3000);  // give the serial monitor time to attach so we see the connect messages
    WiFi.setListenTimeout(1);  // if listening mode is ever entered, leave it after 1s
    connectWiFi();
}

void loop() {
    // Never stay in listening mode (the Photon-XXXX access point). The system enters it
    // when SETUP is held 3s+ (our cold-start gesture) or if a connect attempt fails.
    if (WiFi.listening()) WiFi.listen(false);

    // Retry Wi-Fi if the connection drops.
    if (!WiFi.ready() && !WiFi.connecting()) {
        Serial.println("Wi-Fi lost, reconnecting...");
        WiFi.connect();
    }

    // While SETUP is held, turn the LED purple once the cold-start threshold is reached.
    unsigned long held = System.buttonPushed();
    if (held >= COLD_START_HOLD_MS && !holdIndicated) {
        holdIndicated = true;
        ledPurple();
    }

    if (fireRequested && held > 0) {
        // The system also emits a button_status event ~3s into a hold (when it enters
        // listening mode) while the button is still down. That's not a release: ignore it.
        fireRequested = false;
    }

    if (fireRequested) {
        fireRequested = false;
        bool coldStart = fireIsColdStart || holdIndicated;
        holdIndicated = false;
        const char* event = coldStart ? "cold-start" : "stoke";

        // Holding SETUP for 3s+ puts the Photon in listening mode, which drops Wi-Fi.
        // Leave it and give Wi-Fi a few seconds to come back before posting.
        if (WiFi.listening()) WiFi.listen(false);
        unsigned long waitStart = millis();
        while (!WiFi.ready() && millis() - waitStart < 10000) {
            if (!WiFi.connecting() && !WiFi.listening()) WiFi.connect();
            delay(100);
        }

        if (WiFi.ready()) {
            Serial.printlnf("Button pressed: reporting %s", event);
            postFireEvent(event);
        } else {
            Serial.printlnf("Button pressed but Wi-Fi is down; %s not sent", event);
        }
        fireLedAnimation(coldStart);
    }

    if (millis() - lastRead < READ_INTERVAL_MS) return;
    lastRead = millis();

    int result = dht.acquireAndWait(1000);
    if (result != DHTLIB_OK) {
        Serial.printlnf("Failed to read from DHT11 (error %d)", result);
        return;
    }

    float tempC    = dht.getCelsius();
    float humidity = dht.getHumidity();
    Serial.printlnf("Temperature: %.1f C (%.1f F)  Humidity: %.0f%%  Wi-Fi: %s",
                    tempC, dht.getFahrenheit(), humidity,
                    WiFi.ready() ? "connected" : "disconnected");

    if (WiFi.ready() && (lastPost == 0 || millis() - lastPost >= POST_INTERVAL_MS)) {
        lastPost = millis();
        postReading(tempC, humidity);
    }
}
