// XIAO ESP32S3. Keep the axis bridge physically disconnected from the winder.
#include <Arduino.h>
#include "geometry.h"
#include "winding_plan.h"

constexpr int spindleStep = D0, spindleDir = D1, guideStep = D3, guideDir = D4;
constexpr int enableN = D8, stopLoop = D5, indexSwitch = D10;
enum Mode { idle, running, layerPause, finished };
Mode mode = idle;
int steps = 0, rotations = 0, target = 0;
bool rawClosed = false, stableClosed = false;
uint32_t changedMs = 0, lastStepUs = 0;

void release(const char *reason) {
  digitalWrite(enableN, HIGH);
  mode = idle;
  Serial.printf("%s | shaft pulses %d | set start positions before next run\n", reason, rotations);
}
void pulse(int pin) {
  digitalWrite(pin, HIGH);
  delayMicroseconds(3);
  digitalWrite(pin, LOW);
}
void setup() {
  // Latch HIGH before the pin becomes an output, so the drivers never see a LOW pulse.
  pinMode(enableN, INPUT_PULLUP); digitalWrite(enableN, HIGH); pinMode(enableN, OUTPUT);
  for (int pin : {spindleStep, spindleDir, guideStep, guideDir}) {
    pinMode(pin, OUTPUT); digitalWrite(pin, LOW);
  }
  pinMode(stopLoop, INPUT_PULLUP); pinMode(indexSwitch, INPUT_PULLUP);
  rawClosed = stableClosed = !digitalRead(indexSwitch);
  Serial.begin(115200);
}
void loop() {
  const uint32_t nowMs = millis();
  const bool closed = !digitalRead(indexSwitch);
  if (closed != rawClosed) { rawClosed = closed; changedMs = nowMs; }
  if (rawClosed != stableClosed && nowMs - changedMs >= 8) {
    stableClosed = rawClosed;
    if (stableClosed && mode == running) ++rotations;
    else if (stableClosed && mode == layerPause) release("Spindle moved while paused");
  }
  const bool stopOpen = digitalRead(stopLoop);
  if (stopOpen && mode != idle) release("Stop loop open");
  if (Serial.available()) {
    const char cmd = Serial.read();
    if (cmd == '!') { release("Released"); return; }
    if (cmd == '?') Serial.printf("mode=%d index=%d stopOpen=%d pulses=%d target=%d\n",
        int(mode), int(stableClosed), int(stopOpen), rotations, target);
    if (!stopOpen && mode == idle && (cmd == 't' || cmd == 'g')) {
      if (closed || stableClosed) { Serial.println("Set index open at start mark"); return; }
      target = cmd == 't' ? 2 * turnsPerLayer : windingTurns;
      rotations = steps = 0;
      digitalWrite(enableN, LOW); mode = running; lastStepUs = micros();
      Serial.printf("Started %d turns\n", target);
    } else if (!stopOpen && mode == layerPause && cmd == 'n') {
      mode = running; lastStepUs = micros();
    }
  }
  if (mode != running || uint32_t(micros() - lastStepUs) < 25000) return;
  lastStepUs = micros();  // 12 rpm. A late loop slows both axes together.
  const int before = guidePosition(steps);
  const int after = guidePosition(steps + 1);
  digitalWrite(guideDir, after > before ? HIGH : LOW);
  delayMicroseconds(3);
  pulse(spindleStep);
  if (before != after) pulse(guideStep);
  ++steps;
  if (steps % stepsPerTurn != 0) return;
  if (rotations != steps / stepsPerTurn) { release("Index count mismatch"); return; }
  if (rotations == target) {
    mode = finished;
    Serial.printf("Done: %d turns. Secure tail, then ! to release\n", rotations);
  } else if (rotations % turnsPerLayer == 0) {
    mode = layerPause;
    Serial.printf("%d turns. Inspect layer; n continues, ! releases\n", rotations);
  }
}
