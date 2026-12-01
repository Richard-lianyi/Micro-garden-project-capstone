#include <DHT.h>
#include <EEPROM.h>

// Each set bit assigns the corresponding A1-A4 probe to pump 2.
byte pump2Mask = 12;
#include <string.h>

// Verify these pins and relay polarity against your wiring before uploading.
const byte PUMP_PINS[] = {8, 6}, LIGHT_PIN = 7, DHT_PIN = 2, LDR_PIN = A0;
const byte SOIL_PINS[] = {A1, A2, A3, A4};
const byte RELAY_ON = LOW, RELAY_OFF = HIGH;
const byte LIGHT_RELAY_ON = HIGH, LIGHT_RELAY_OFF = LOW;
// IDs match dashboard/plant-profiles.json. Stored preset survives USB disconnects.
byte profile = 0;
const int soilThresholds[] = {550, 460, 480, 510, 550, 480, 580};
const byte lightHours[] = {16, 16, 14, 14, 14, 15, 14};
// Measured about 450 with the LDR covered and 850 in room light.
int covered = 450, uncovered = 850, lightPercent = 40;

bool validCalibration(int low, int high, int percent) {
  return low >= 0 && high <= 1023 && low < high && percent >= 1 && percent <= 95;
}
const unsigned long WATER_MS = 2000, SETTLE_MS = 30000;
const unsigned long DAY_MS = 86400000UL;
bool clockSet = false;
// AUTO light uses an LDR divider whose reading increases with brightness.
const bool ENABLE_AUTO_LIGHT = true;
const byte MAX_BURSTS = 3; // Lock out after repeated dry cycles; inspect before reset.

DHT dht(DHT_PIN, DHT11);
enum LightMode { AUTO, ON, OFF };
LightMode lightMode = AUTO;
bool lightOn = false;
bool pumpOn[2] = {}, settling[2] = {}, waterLocked[2] = {};
byte bursts[2] = {};
byte allDryRules = 0;
byte lastCause[2] = {}; // 1-15: dry probe mask, 16: manual cycle, 0: no cycle yet.
int soil[4] = {0, 0, 0, 0}, lightRaw = 0;
float temperature = NAN, humidity = NAN;
bool dhtValid = false;
unsigned long pumpStarted[2], pumpStopped[2], lastSample, lastDht, dayStarted;
char command[40];
byte commandLength = 0;
bool overflow = false;

void setLight(bool on) {
  lightOn = on;
  digitalWrite(LIGHT_PIN, on ? LIGHT_RELAY_ON : LIGHT_RELAY_OFF);
}

void startWater(byte z, unsigned long now) {
  pumpOn[z] = true;
  pumpStarted[z] = now;
  ++bursts[z];
  digitalWrite(PUMP_PINS[z], RELAY_ON);
}

void handleCommand(unsigned long now) {
  if (strncmp(command, "TIME,", 5) == 0) {
    char *end;
    long minute = strtol(command + 5, &end, 10);
    if (end != command + 5 && *end == '\0' && minute >= 0 && minute < 1440) {
      dayStarted = now - (unsigned long)minute * 60000UL;
      clockSet = true;
    }
    return;
  }
  if (strncmp(command, "PLANT", 5) == 0 && strlen(command) == 6 &&
      command[5] >= '0' && command[5] <= '6') {
    profile = command[5] - '0';
    EEPROM.update(9, 0xD0 | profile);
    if (profile) lightMode = AUTO;
    return;
  }
  if (strlen(command) == 6 && strncmp(command, "RULE", 4) == 0 &&
      (command[4] == '1' || command[4] == '2') && (command[5] == '0' || command[5] == '1')) {
    bitWrite(allDryRules, command[4] - '1', command[5] == '1');
    EEPROM.update(8, 0xB0 | allDryRules);
    return;
  }
  if (strncmp(command, "CAL,", 4) == 0) {
    int low, high, percent;
    char extra;
    if (sscanf(command + 4, "%d,%d,%d%c", &low, &high, &percent, &extra) == 3 && validCalibration(low, high, percent)) {
      EEPROM.update(1, 0);
      EEPROM.put(2, low); EEPROM.put(4, high); EEPROM.put(6, percent);
      EEPROM.update(1, 0xCA);
      covered = low; uncovered = high; lightPercent = percent;
    }
    return;
  }
  if (strncmp(command, "MOVE", 4) == 0 && strlen(command) == 6 &&
      command[4] >= '1' && command[4] <= '4' && (command[5] == '1' || command[5] == '2')) {
    bitWrite(pump2Mask, command[4] - '1', command[5] == '2');
    EEPROM.update(0, 0xA0 | pump2Mask);
    return;
  }
  byte z = strcmp(command, "WATER_NOW_2") == 0 || strcmp(command, "RESET_WATER_LOCK_2") == 0;
  if (strcmp(command, "WATER_NOW") == 0 || strcmp(command, "WATER_NOW_2") == 0) {
    if (waterLocked[z]) Serial.println(F("ERR,WATER_LOCKED"));
    else if (pumpOn[z] || settling[z]) Serial.println(F("ERR,WATER_BUSY"));
    else { lastCause[z] = 16; startWater(z, now); Serial.println(z ? F("ACK,WATER_NOW_2") : F("ACK,WATER_NOW")); }
  } else if (strcmp(command, "LIGHT_ON") == 0) {
    lightMode = ON; setLight(true); Serial.println(F("ACK,LIGHT_ON"));
  } else if (strcmp(command, "LIGHT_OFF") == 0) {
    lightMode = OFF; setLight(false); Serial.println(F("ACK,LIGHT_OFF"));
  } else if (strcmp(command, "LIGHT_AUTO") == 0) {
    if (!ENABLE_AUTO_LIGHT) Serial.println(F("ERR,AUTO_LIGHT_NOT_CONFIGURED"));
    else { lightMode = AUTO; Serial.println(F("ACK,LIGHT_AUTO")); }
  } else if (strcmp(command, "RESET_WATER_LOCK") == 0 || strcmp(command, "RESET_WATER_LOCK_2") == 0) {
    // Only issue after inspecting soil, tubing, reservoir and sensors.
    if (pumpOn[z] || settling[z]) Serial.println(F("ERR,WATER_BUSY"));
    else { bursts[z] = 0; waterLocked[z] = false; Serial.println(z ? F("ACK,RESET_WATER_LOCK_2") : F("ACK,RESET_WATER_LOCK")); }
  } else Serial.println(F("ERR,UNKNOWN_COMMAND"));
}

void readCommands(unsigned long now) {
  // Bound work so continuous incoming data cannot delay pump shutoff.
  for (byte n = 0; n < 40 && Serial.available(); ++n) {
    char c = Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      command[commandLength] = '\0';
      if (overflow) Serial.println(F("ERR,COMMAND_TOO_LONG"));
      else if (commandLength) handleCommand(now);
      commandLength = 0; overflow = false;
    } else if (commandLength < sizeof(command) - 1 && !overflow) {
      command[commandLength++] = c;
    } else overflow = true;
  }
}

void telemetry(unsigned long now) {
  Serial.print(F("DATA,SOIL_RAW="));
  for (byte i = 0; i < 4; ++i) {
    if (i) Serial.print('|');
    Serial.print(soil[i]);
  }
  Serial.print(F(",TEMP_C="));
  if (dhtValid) Serial.print(temperature, 1); else Serial.print(F("null"));
  Serial.print(F(",HUM_PCT="));
  if (dhtValid) Serial.print(humidity, 1); else Serial.print(F("null"));
  Serial.print(F(",LIGHT_RAW=")); Serial.print(lightRaw);

  Serial.print(F(",LIGHT=")); Serial.print(lightOn);
  Serial.print(F(",LIGHT_MODE="));
  Serial.print(lightMode == AUTO ? "AUTO" : lightMode == ON ? "ON" : "OFF");
  Serial.print(F(",AUTO_LIGHT_ENABLED=")); Serial.print(ENABLE_AUTO_LIGHT);
  for (byte z = 0; z < 2; ++z) {
    unsigned long remaining = 0;
    if (pumpOn[z]) remaining = WATER_MS - (now - pumpStarted[z]);
    else if (settling[z]) remaining = SETTLE_MS - (now - pumpStopped[z]);
    Serial.print(z ? F(",PUMP2=") : F(",PUMP=")); Serial.print(pumpOn[z]);
    Serial.print(z ? F(",SETTLING2=") : F(",SETTLING=")); Serial.print(settling[z]);
    Serial.print(z ? F(",WATER_LOCK2=") : F(",WATER_LOCK=")); Serial.print(waterLocked[z]);
    Serial.print(z ? F(",WATER_REMAINING_MS2=") : F(",WATER_REMAINING_MS=")); Serial.print(remaining);
  }
  Serial.print(F(",GROUP=")); Serial.print(profile);
  Serial.print(F(",CLOCK="));
  if (clockSet) Serial.print((now - dayStarted) / 60000UL); else Serial.print(-1);
  Serial.print(F(",RULES=")); Serial.print(allDryRules);
  Serial.print(F(",CAUSE1=")); Serial.print(lastCause[0]);
  Serial.print(F(",CAUSE2=")); Serial.print(lastCause[1]);
  Serial.print(F(",CAL=")); Serial.print(covered); Serial.print('|'); Serial.print(uncovered); Serial.print('|'); Serial.print(lightPercent);
  Serial.print(F(",PUMP2_MASK=")); Serial.println(pump2Mask);
}

void setup() {
  // Set the output latch before enabling outputs for active-low relays.
  for (byte pin : PUMP_PINS) { digitalWrite(pin, RELAY_OFF); pinMode(pin, OUTPUT); }
  digitalWrite(LIGHT_PIN, LIGHT_RELAY_OFF); pinMode(LIGHT_PIN, OUTPUT);
  if (EEPROM.read(1) == 0xCA) {
    int low, high, percent;
    EEPROM.get(2, low); EEPROM.get(4, high); EEPROM.get(6, percent);
    if (validCalibration(low, high, percent)) { covered = low; uncovered = high; lightPercent = percent; }
  }
  byte rules = EEPROM.read(8);
  if ((rules & 0xFC) == 0xB0) allDryRules = rules & 3;
  byte savedProfile = EEPROM.read(9);
  if (savedProfile >= 0xD0 && savedProfile <= 0xD6) profile = savedProfile - 0xD0;
  byte saved = EEPROM.read(0);
  if ((saved & 0xF0) == 0xA0) pump2Mask = saved & 15;
  Serial.begin(9600);
  dht.begin();
  dayStarted = millis();
  lastSample = dayStarted - 1000UL;
  lastDht = dayStarted;
  Serial.println(F("READY,MICRO_GARDEN"));
}

void loop() {
  unsigned long now = millis();
  for (byte z = 0; z < 2; ++z) {
    if (pumpOn[z] && now - pumpStarted[z] >= WATER_MS) {
      digitalWrite(PUMP_PINS[z], RELAY_OFF);
      pumpOn[z] = false; settling[z] = true; pumpStopped[z] = now;
    }
    if (settling[z] && now - pumpStopped[z] >= SETTLE_MS) settling[z] = false;
  }
  readCommands(now);

  if (now - lastDht >= 2000UL && !pumpOn[0] && !pumpOn[1]) {
    lastDht = now;
    humidity = dht.readHumidity(); temperature = dht.readTemperature();
    dhtValid = !isnan(humidity) && !isnan(temperature);
  }
  if (now - dayStarted >= DAY_MS) dayStarted += DAY_MS;
  if (now - lastSample >= 1000UL) {
    lastSample = now;
    for (byte i = 0; i < 4; ++i) {
      soil[i] = analogRead(SOIL_PINS[i]);
    }
    lightRaw = analogRead(LDR_PIN);
    for (byte z = 0; z < 2; ++z) {
      byte assigned = z ? pump2Mask : (15 ^ pump2Mask);
      byte dryMask = 0;
      for (byte i = 0; i < 4; ++i) {
        if (bitRead(assigned, i) && soil[i] > soilThresholds[profile]) bitSet(dryMask, i);
      }
      bool dry = dryMask != 0 && (!bitRead(allDryRules, z) || dryMask == assigned);
      if (!dry && !pumpOn[z] && !settling[z] && !waterLocked[z]) bursts[z] = 0;
      if (dry && !pumpOn[z] && !settling[z] && !waterLocked[z]) {
        lastCause[z] = dryMask;
        if (bursts[z] >= MAX_BURSTS) waterLocked[z] = true;
        else startWater(z, now);
        Serial.print(waterLocked[z] ? F("EVENT,LOCK,") : F("EVENT,WATER,"));
        Serial.print(z + 1); Serial.print(','); Serial.print(dryMask);
        Serial.print(','); Serial.println(soilThresholds[profile]);
      }
    }
    if (lightMode == AUTO) {
      bool wasOn = lightOn;
      long brightness = 100L * (lightRaw - covered);
      int span = uncovered - covered;
      unsigned int minute = (now - dayStarted) / 60000UL;
      unsigned int halfWindow = 30U * lightHours[profile];
      if (!ENABLE_AUTO_LIGHT || !clockSet || minute < 720U - halfWindow || minute >= 720U + halfWindow) setLight(false);
      else if (brightness <= (long)lightPercent * span) setLight(true);
      else if (brightness >= (long)(lightPercent + 5) * span) setLight(false);
      if (wasOn != lightOn) Serial.println(lightOn ? F("EVENT,LIGHT,ON") : F("EVENT,LIGHT,OFF"));
    }
    telemetry(now);
  }
}
