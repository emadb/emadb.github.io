#include "System.h"

#include <algorithm>
#include <cmath>

namespace orbits
{

namespace
{
constexpr double pi = 3.14159265358979323846;
constexpr double pullRange = 0.17; // of the system's radius
constexpr double maxPullCents = 25;
constexpr double sunYear = 47;

// Intervals above the root, one per ring from the inside out.
constexpr int ratios[numHarmonies][numRings][2] = {
    { { 1, 1 }, { 3, 2 }, { 2, 1 }, { 3, 1 }, { 4, 1 }, { 6, 1 }, { 8, 1 }, { 9, 1 } },      // open
    { { 1, 1 }, { 2, 1 }, { 3, 1 }, { 4, 1 }, { 5, 1 }, { 6, 1 }, { 7, 1 }, { 9, 1 } },      // overtones
    { { 1, 1 }, { 5, 4 }, { 3, 2 }, { 2, 1 }, { 5, 2 }, { 3, 1 }, { 4, 1 }, { 5, 1 } },      // major
    { { 1, 1 }, { 6, 5 }, { 3, 2 }, { 2, 1 }, { 12, 5 }, { 3, 1 }, { 4, 1 }, { 24, 5 } },    // minor
    { { 1, 1 }, { 9, 8 }, { 3, 2 }, { 2, 1 }, { 9, 4 }, { 8, 3 }, { 3, 1 }, { 4, 1 } },      // suspended
    { { 1, 1 }, { 16, 15 }, { 4, 3 }, { 8, 5 }, { 2, 1 }, { 32, 15 }, { 8, 3 }, { 16, 5 } }, // shadow
};

// Rounds halves up, as JavaScript does.
double roundUp (double v) { return std::floor (v + 0.5); }

double ringRadius (int ring) { return 0.24 + (0.76 * ring) / (numRings - 1); }

// The number of orbits in a loop: the nearest to the one wanted that does not
// leave this planet standing still relative to an earlier one.
int lapsOf (const Patch& patch, const std::array<int, maxPlanets>& laps, int index)
{
    const auto& planet = patch.planets[(size_t) index];
    const auto wanted = patch.duration / (planet.year * patch.slowness);
    const auto nearest = std::max (1, (int) roundUp (wanted));

    const auto taken = [&] (int n, bool sameRing)
    {
        for (int j = 0; j < index; ++j)
        {
            const auto& other = patch.planets[(size_t) j];
            if (laps[(size_t) j] == n && other.spin == planet.spin && (! sameRing || other.ring == planet.ring))
                return true;
        }
        return false;
    };

    const auto closest = [&] (bool sameRing, double within)
    {
        int best = 0;
        for (int k = 0; k < 2 * maxPlanets; ++k)
        {
            const auto n = nearest - maxPlanets + k;
            const auto off = std::abs (n - wanted);
            if (n >= 1 && off <= within && ! taken (n, sameRing) && (best == 0 || off < std::abs (best - wanted)))
                best = n;
        }
        return best;
    };

    // On a shared orbit it matters most; elsewhere, only if it is a small change.
    const auto distinct = closest (false, 1.0);
    return distinct > 0 ? distinct : closest (true, 1e9);
}
} // namespace

double ratioOf (const Patch& patch, int ring)
{
    const auto& r = ratios[patch.harmony][ring];
    const auto ratio = (double) r[0] / r[1];
    return patch.pure ? ratio : std::exp2 (roundUp (12 * std::log2 (ratio)) / 12);
}

double hzOf (double note) { return 440 * std::exp2 ((note - 69) / 12); }

PerPlanet pacesOf (const Patch& patch)
{
    PerPlanet paces {};
    std::array<int, maxPlanets> laps {};
    for (int i = 0; i < patch.count; ++i)
    {
        const auto n = (size_t) i;
        const auto& planet = patch.planets[n];
        if (patch.loop)
        {
            laps[n] = lapsOf (patch, laps, i);
            paces[n] = planet.spin * laps[n] / patch.duration;
        }
        else
        {
            paces[n] = planet.spin / (planet.year * patch.slowness);
        }
    }
    return paces;
}

double sunPaceOf (const Patch& patch)
{
    const auto year = sunYear * patch.slowness;
    return patch.loop ? std::max (1.0, roundUp (patch.duration / year)) / patch.duration : 1 / year;
}

Place placeAt (const Planet& planet, double pace, double time)
{
    const auto turns = planet.angle + pace * time;
    const auto a = 2 * pi * turns;
    const auto radius = ringRadius (planet.ring);
    return { turns, radius * std::sin (a), -radius * std::cos (a), (1 + std::cos (a)) / 2 };
}

double levelOf (const Patch& patch, const Planet& planet, double nearness)
{
    return std::pow (planet.size, 1.5) * (1 - patch.depth * (1 - std::pow (std::max (0.0, nearness), 1.5)));
}

PerPlanet pullAt (const Patch& patch, const std::array<Place, maxPlanets>& places)
{
    PerPlanet pull {};
    const auto most = patch.friction * maxPullCents;
    for (size_t i = 0; i < (size_t) patch.count; ++i)
    {
        for (auto j = i + 1; j < (size_t) patch.count; ++j)
        {
            const auto dx = places[i].x - places[j].x, dy = places[i].y - places[j].y;
            const auto push = most * std::exp (-(dx * dx + dy * dy) / (pullRange * pullRange));
            const auto outward = patch.planets[j].ring >= patch.planets[i].ring ? 1 : -1;
            pull[i] -= outward * push;
            pull[j] += outward * push;
        }
    }
    for (auto& cents : pull)
        cents = std::clamp (cents, -most, most);
    return pull;
}

PerPlanet bendsOf (const Patch& patch)
{
    PerPlanet bends;
    bends.fill (1);
    if (! patch.loop)
        return bends;

    const auto paces = pacesOf (patch);
    const auto steps = (int) roundUp (patch.duration * controlRate);
    PerPlanet sums {};
    for (int s = 0; s < steps; ++s)
    {
        std::array<Place, maxPlanets> places;
        for (size_t i = 0; i < (size_t) patch.count; ++i)
            places[i] = placeAt (patch.planets[i], paces[i], (double) s / controlRate);
        const auto pull = pullAt (patch, places);
        for (size_t i = 0; i < (size_t) patch.count; ++i)
            sums[i] += std::exp2 (pull[i] / 1200);
    }
    for (size_t i = 0; i < (size_t) patch.count; ++i)
        bends[i] = sums[i] / steps;
    return bends;
}

} // namespace orbits
