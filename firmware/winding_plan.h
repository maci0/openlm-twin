#pragma once

// Full-step NEMA17s, direct drive and M5 × 0.8 single-start leadscrew.
constexpr int stepsPerTurn = 200;
constexpr int turnsPerLayer = 16;
constexpr int layerSteps = stepsPerTurn * turnsPerLayer;

// Fifteen wire pitches between sixteen turn centers. Hold the edge for one
// revolution during crossover. Units are 0.8 / 200 = 0.004 mm per guide step.
constexpr int guidePosition(int spindleSteps) {
  const int layer = spindleSteps / layerSteps;
  const int within = spindleSteps % layerSteps;
  const int end = (turnsPerLayer - 1) * stepsPerTurn;
  const int ramp = within < end ? within : end;
  const int position = (layer % 2) ? end - ramp : ramp;
  return (position * 375 + 400) / 800;
}
static_assert(guidePosition(0) == 0 && guidePosition(layerSteps) == 1406 &&
              guidePosition(2 * layerSteps) == 0, "Check lead and wire pitch");
