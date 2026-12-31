// Where everything is at any moment: a port of orbits/js/system.js. Keep the
// two in step; tests/parity.mjs compares them.

#pragma once

#include "Patch.h"

namespace orbits
{

constexpr int controlRate = 50; // how often per second the system is sampled

using PerPlanet = std::array<double, maxPlanets>;

struct Place { double turns = 0, x = 0, y = 0, nearness = 0; };

double ratioOf (const Patch&, int ring);
double hzOf (double note);
PerPlanet pacesOf (const Patch&);
double sunPaceOf (const Patch&);
Place placeAt (const Planet&, double pace, double time);
double levelOf (const Patch&, const Planet&, double nearness);
PerPlanet pullAt (const Patch&, const std::array<Place, maxPlanets>&);

// How much, on average over a loop, each planet's pitch is bent by the others.
// It takes some milliseconds: not for the audio thread.
PerPlanet bendsOf (const Patch&);

} // namespace orbits
