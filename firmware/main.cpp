// XIAO ESP32-S3 bench controller, 12 V bus and 150 LPI quadrature scale.
#include <Arduino.h>
#include <math.h>
#include "geometry.h"
#include "encoder_scale.h"

constexpr int phase[] = {1, 2, 4}, enablePin = 7, encA = 5, encB = 6;
constexpr float k = TWO_PI / electricalPeriodMm;
// 3 V peak per phase: about 0.47 A and 4.3 N cold on the reference coils.
constexpr float bus = 12, maxAmplitude = 3.0f;
constexpr float integralGain = 1.6f, integralBand = 0.085f, maxError = 3;
// 0.7 V is about 1 N, the most rail friction this controller is meant for.
constexpr float frictionVolts = 0.7f, stallVolts = 2*frictionVolts+0.1f;
constexpr uint32_t rampMs = 1000, moveMs = 1000, settleMs = 1200;
volatile int32_t count = 0;
volatile unsigned prevAB;
void ARDUINO_ISR_ATTR onEdge() {
  static const int8_t DRAM_ATTR step[] = {0,-1,1,0,1,0,0,-1,-1,0,0,1,0,1,-1,0};
  unsigned ab = (digitalRead(encA) << 1) | digitalRead(encB);
  count += step[(prevAB << 2) | ab];
  prevAB = ab;
}
enum Mode { OFF, ALIGN, SWEEP, RETURN, HOLD };
Mode mode = OFF;
uint32_t since, armed;
int32_t zeroCount, sweepCounts, returnCounts;
float direction = 1, target = 0, previousX = 0, velocity = 0, error = 0, integral = 0;
uint32_t sampleTime;
int32_t movedCount;
float movedDrive;
void state(Mode next) { mode = next; since = millis(); }
void stop(const char *reason) {
  digitalWrite(enablePin, LOW); state(OFF); target = 0;
  Serial.printf("off: %s\n", reason);
}
// Field shift in mm: three decaying cycles that work the carriage through rail friction.
float settle(uint32_t ms) {
  float t=ms/1000.0f;
  return t<1 ? 2*(1-t)*sinf(3*TWO_PI*t) : 0;
}
// Commanded field position in mm while moving from one end of the sweep to the other.
float sweep(uint32_t ms, float from, float to) {
  return ms<moveMs ? from+(to-from)*ms/moveMs : to+settle(ms-moveMs);
}
// Move the hold target, refusing a jog that would trip the following-error limit. The part of
// the integral that friction may explain is dropped, so the jog does not overshoot. The rest
// keeps carrying a steady load.
void jog(float mm) {
  float next=constrain(target+mm,-5,5);
  if (mode!=HOLD || next==target || fabsf(next-previousX)>maxError-0.5f) return;
  target=next; integral-=constrain(integral,-frictionVolts,frictionVolts);
}
void field(float angle, float amplitude) {
  for (int i=0; i<3; ++i)
    ledcWrite(phase[i], lroundf(1023*(0.5f + amplitude/bus*cosf(angle-i*TWO_PI/3))));
}
void setup() {
  pinMode(enablePin, OUTPUT); digitalWrite(enablePin, LOW);
  Serial.begin(115200);
  for (int pin : phase) {
    if (!ledcAttach(pin, 20000, 10)) { while (true) delay(100); }
    ledcWrite(pin,512);
  }
  pinMode(encA,INPUT); pinMode(encB,INPUT);
  prevAB=(digitalRead(encA)<<1)|digitalRead(encB);
  attachInterrupt(encA,onEdge,CHANGE); attachInterrupt(encB,onEdge,CHANGE);
}
void loop() {
  if (Serial.available()) {
    char cmd=Serial.read();
    if (cmd=='!') stop("requested");
    if (cmd=='?') Serial.printf("mode=%d counts=%ld target_mm=%.2f x_mm=%.3f\n",
        int(mode),long(count),target,direction*(count-zeroCount)*mmPerCount);
    if (cmd=='c') Serial.printf("cal1 mode=%d counts=%ld sweep=%ld residual=%ld mm_per_count=%.9f period_mm=%.5f\n",
        int(mode),long(count),long(sweepCounts),long(returnCounts),mmPerCount,electricalPeriodMm);
    if (cmd=='a' && mode==OFF) {
      sweepCounts=returnCounts=0; field(0,0); digitalWrite(enablePin,HIGH);
      armed=millis(); state(ALIGN);
    }
    if (cmd=='+') jog(1);
    if (cmd=='-') jog(-1);
  }
  if (mode==OFF) return;
  if (millis()-armed>15000) { stop("15 s limit"); return; }
  uint32_t t=millis()-since;
  if (mode==ALIGN) {
    if (t<rampMs) field(0,maxAmplitude*t/rampMs);
    else field(k*settle(t-rampMs),maxAmplitude);
    if (t>=rampMs+settleMs) { zeroCount=count; state(SWEEP); }
  } else if (mode==SWEEP) {
    field(k*sweep(t,0,4),maxAmplitude);
    if (t>=moveMs+settleMs) {
      sweepCounts=count-zeroCount;
      float moved=sweepCounts*mmPerCount;
      if (fabsf(moved)<3 || fabsf(moved)>5) { stop("sweep outside 3 to 5 mm"); return; }
      direction=copysignf(1,moved); state(RETURN);
    }
  } else if (mode==RETURN) {
    field(k*sweep(t,4,0),maxAmplitude);
    if (t>=moveMs+settleMs) {
      returnCounts=count-zeroCount;
      if (fabsf(returnCounts*mmPerCount)>0.6f) { stop("return error over 0.6 mm"); return; }
      previousX=direction*(count-zeroCount)*mmPerCount; velocity=error=integral=0; sampleTime=micros();
      movedCount=count; movedDrive=0;
      state(HOLD);
    }
  } else if (mode==HOLD) {
    float x=direction*(count-zeroCount)*mmPerCount;
    uint32_t elapsed=micros()-sampleTime;
    if (elapsed<1000) return;
    if (elapsed>50000) { stop("control loop late"); return; }
    sampleTime+=elapsed;
    float dt=elapsed*1e-6f;
    velocity+=(dt/(0.012f+dt))*((x-previousX)/dt-velocity);
    previousX=x;
    error=target-x;
    if (fabsf(x)>7 || fabsf(error)>maxError) { stop("carriage off target"); return; }
    // Two counts of dead band keep the integral from hunting against static friction.
    if (fabsf(error)>integralBand)
      integral=constrain(integral+integralGain*error*dt,-maxAmplitude,maxAmplitude);
    float drive=constrain(0.4f*error+integral-0.02f*velocity,-maxAmplitude,maxAmplitude);
    // Enough extra drive to reverse against friction, yet not one count: blocked or no encoder.
    if (count!=movedCount || fabsf(error)<=integralBand) { movedCount=count; movedDrive=drive; }
    else if (fabsf(drive-movedDrive)>stallVolts) { stop("no encoder movement"); return; }
    field(k*x+PI/2,drive);
  }
}
