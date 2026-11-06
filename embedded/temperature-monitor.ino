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
const unsigned long POST_INTERVAL_MS = 10000;  // how often to send a reading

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

// POST {"tempC":..,"humidityPct":..} to /capture and print the HTTP status line.
bool postReading(float tempC, float humidityPct) {
    TCPClient client;
    if (!client.connect(API_IP, API_PORT)) {
        Serial.printlnf("POST failed: could not connect to %s:%u",
                        API_IP.toString().c_str(), API_PORT);
        return false;
    }

    char body[64];
    snprintf(body, sizeof(body), "{\"tempC\":%.1f,\"humidityPct\":%.0f}", tempC, humidityPct);

    client.printlnf("POST /capture HTTP/1.1");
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
    Serial.printlnf("POST /capture -> %s", status);
    return strstr(status, " 201 ") != nullptr;
}

void setup() {
    Serial.begin(9600);
    delay(3000);  // give the serial monitor time to attach so we see the connect messages
    connectWiFi();
}

void loop() {
    // Retry Wi-Fi if the connection drops.
    if (!WiFi.ready() && !WiFi.connecting()) {
        Serial.println("Wi-Fi lost, reconnecting...");
        WiFi.connect();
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
