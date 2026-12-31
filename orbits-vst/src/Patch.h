// What a patch contains. The same as in orbits/js/patch.js, in a form that can
// be handed to the audio thread: no pointers, no strings.

#pragma once

#include <array>

namespace orbits
{

constexpr int maxPlanets = 8;
constexpr int numRings = 8;
constexpr int numHarmonies = 6;

enum class Matter { sine, harmonics, breath };

struct Planet
{
    int ring = 0;
    double angle = 0, phase = 0; // where it and its sound wave are at time 0, in turns
    double year = 60, size = 0.6;
    Matter matter = Matter::harmonics;
    int spin = 1;

    bool operator== (const Planet&) const = default;
};

struct Patch
{
    int root = 38; // MIDI note
    int harmony = 0;
    bool pure = true;
    bool loop = false; // otherwise it never ends
    double duration = 120, fade = 1.5;
    double sunAngle = 0, sunPhase = 0;
    double sun = 0.55, slowness = 1, friction = 0.35, depth = 0.8;
    double brightness = 0.45, drive = 0.15, space = 0.45, volume = 0.8;
    int count = 0;
    std::array<Planet, maxPlanets> planets;

    bool operator== (const Patch&) const = default;
};

} // namespace orbits
