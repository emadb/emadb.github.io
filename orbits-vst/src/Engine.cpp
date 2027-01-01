#include "Engine.h"

#include <algorithm>
#include <cmath>

namespace orbits
{

namespace
{
constexpr double pi = 3.14159265358979323846;
constexpr int tableSize = 4096;
constexpr double topHz = 15000;
constexpr double breathQ = 55;
constexpr double breathGains[] = { 1, 0.45, 0.25 };
constexpr double outputGain = 0.42;
constexpr double knee = 0.7; // where the output starts to round off
constexpr double sunNear = 0.6;
constexpr int jumpBlocks = 15; // 0.3 seconds
constexpr double smallJump = 0.1; // seconds: planets hardly move
constexpr double retuned = 0.02; // more than planets can pull each other
constexpr double audible = 1e-7;

const std::array<double, tableSize + 1>& sineTable()
{
    static const auto table = []
    {
        std::array<double, tableSize + 1> t;
        for (int i = 0; i <= tableSize; ++i)
            t[(size_t) i] = (float) std::sin ((2 * pi * i) / tableSize);
        return t;
    }();
    return table;
}

double turn (double v) { return v - std::floor (v); }

// White noise by position rather than by sequence, so that it can loop.
double noiseAt (std::int64_t n, std::uint32_t seed)
{
    auto h = ((std::uint32_t) n ^ (seed * 0x9e3779b1u)) * 0x85ebca6bu;
    h = (h ^ (h >> 13)) * 0xc2b2ae35u;
    h = (h ^ (h >> 16)) * 0x27d4eb2fu;
    return (double) (std::int32_t) (h ^ (h >> 15)) / 2147483648.0;
}

// Unit slope up to the knee, then ever closer to 1 without reaching it.
double soften (double x)
{
    const auto a = std::abs (x);
    if (a <= knee)
        return x;
    return std::copysign (knee + (1 - knee) * std::tanh ((a - knee) / (1 - knee)), x);
}

double between (double from, double to, double f) { return from + (to - from) * f; }
} // namespace

void Engine::Filter::tune (double newG)
{
    g = newG;
    a1 = 1 / (1 + g * (g + 1 / breathQ));
    a2 = g * a1;
    a3 = g * a2;
}

void Engine::prepare (double sampleRate)
{
    rate = sampleRate;
    block = std::max (1, (int) std::lround (sampleRate / controlRate));
    phases.assign ((size_t) block, 0.0);
    sineTable();
    space.prepare (sampleRate);
    bends.fill (1);
    gate = false;
    opening = 0;
    ringing = 0;
    position = 0;
    reset();
}

void Engine::setPatch (const Patch& next)
{
    nextPatch = next;
    patchWaiting = true;
}

void Engine::setBends (const PerPlanet& next) { bends = next; }

void Engine::moveTo (double seconds)
{
    const auto target = (std::int64_t) std::llround (seconds * rate);
    const auto distance = target - position;
    position = target;
    if (silent() || (double) std::abs (distance) < smallJump * rate)
        return;
    // A whole number of loops away, everything is where it was.
    const auto loop = patch.loop ? (std::int64_t) std::llround (patch.duration * rate) : 0;
    if (loop > 0 && distance % loop == 0)
        return;
    for (auto& v : voices)
        v.leaving = v.to;
    leavingDelays = space.target();
    leavingHz = aimedHz;
    jumpLeft = jumpBlocks;
}

void Engine::setGate (bool open)
{
    if (open && silent())
        reset();
    gate = open;
}

// Start from scratch at the current position.
void Engine::reset()
{
    if (patchWaiting)
    {
        patch = nextPatch;
        patchWaiting = false;
    }
    takePatch (patch);
    space.clear();
    for (auto& v : voices)
    {
        v.now = v.to = {};
        for (auto& f : v.filters)
            f = {};
    }
    for (size_t i = 0; i < maxPlanets; ++i)
        voices[i].phase = (int) i < patch.count ? patch.planets[i].phase : 0;
    voices[sun].phase = patch.sunPhase;
    inBlock = 0;
    jumpLeft = 0;
    position -= block; // aim() looks one block ahead
    aim();
    position += block;
}

void Engine::takePatch (const Patch& next)
{
    // A planet that was not there starts its wave where the patch says.
    for (auto i = (size_t) patch.count; i < (size_t) next.count; ++i)
        voices[i].phase = next.planets[i].phase;
    // What is left to ring takes longer in a larger room.
    ringing = (std::int64_t) ((double) ringing * tailSeconds (next.space) / tailSeconds (patch.space));
    patch = next;
    paces = pacesOf (patch);
    sunPace = sunPaceOf (patch);
    space.setAmount (patch.space);
    // Fuller systems are turned down, though not to the point of all sounding
    // equally loud.
    auto power = std::pow (patch.sun, 3);
    for (int i = 0; i < patch.count; ++i)
        power += std::pow (patch.planets[(size_t) i].size, 3);
    mixTo = 1 / std::sqrt (std::max (1.0, power));
    volumeTo = outputGain * patch.volume * patch.volume;
    driveTo = 1 + 11 * patch.drive * patch.drive;
}

// Set every target for the end of the coming block.
void Engine::aim()
{
    const auto then = (double) (position + block) / rate;
    std::array<Place, maxPlanets> places;
    for (size_t i = 0; i < (size_t) patch.count; ++i)
        places[i] = placeAt (patch.planets[i], paces[i], then);
    const auto pull = pullAt (patch, places);
    const auto rootHz = hzOf (root);
    aimedHz = rootHz;

    for (size_t i = 0; i < maxPlanets; ++i)
    {
        if ((int) i >= patch.count)
        {
            const auto step = voices[i].to.step;
            voices[i].to = {};
            voices[i].to.step = step;
            continue;
        }
        const auto& planet = patch.planets[i];
        const auto hz = rootHz * ratioOf (patch, planet.ring);
        // In a loop, the tiny correction that makes the wave come out even.
        const auto cycles = hz * bends[i] * patch.duration;
        const auto even = patch.loop ? std::max (1.0, std::floor (cycles + 0.5)) / cycles : 1.0;
        const auto& p = places[i];
        aimVoice (i, { hz * even * std::exp2 (pull[i] / 1200), levelOf (patch, planet, p.nearness),
                       planet.matter, p.nearness, p.turns, p.x });
    }
    const auto cycles = rootHz * patch.duration;
    const auto even = patch.loop ? std::max (1.0, std::floor (cycles + 0.5)) / cycles : 1.0;
    aimVoice (sun, { rootHz * even, std::pow (patch.sun, 1.5), Matter::harmonics, sunNear,
                     patch.sunAngle + sunPace * then, 0 });

    auto delays = space.delaysAt (then, patch.loop ? patch.duration : 0);
    if (jumpLeft > 0)
    {
        const auto f = 0.5 - 0.5 * std::cos ((pi * (jumpBlocks + 1 - jumpLeft)) / jumpBlocks);
        for (auto& v : voices)
        {
            // A new note does not wait for the planets.
            v.to.step = between (v.leaving.step * rootHz / leavingHz, v.to.step, f);
            v.to.breathLeft = between (v.leaving.breathLeft, v.to.breathLeft, f);
            v.to.breathRight = between (v.leaving.breathRight, v.to.breathRight, f);
            for (size_t k = 0; k < numPartials; ++k)
            {
                v.to.left[k] = between (v.leaving.left[k], v.to.left[k], f);
                v.to.right[k] = between (v.leaving.right[k], v.to.right[k], f);
            }
        }
        for (size_t i = 0; i < delays.size(); ++i)
            delays[i] = between (leavingDelays[i], delays[i], f);
        --jumpLeft;
    }
    space.aim (delays);
}

void Engine::aimVoice (size_t index, const Sound& sound)
{
    auto& voice = voices[index];
    voice.to = {};
    voice.to.step = sound.hz / rate;
    const auto angle = ((1 + 0.85 * sound.pan) * pi) / 4;
    const auto left = sound.level * std::cos (angle);
    const auto right = sound.level * std::sin (angle);

    if (sound.matter == Matter::breath)
    {
        voice.to.breathLeft = left;
        voice.to.breathRight = right;
        const auto shine = 0.3 + 1.7 * patch.brightness * sound.nearness;
        double gains[numModes], power = 0;
        for (int m = 0; m < numModes; ++m)
        {
            gains[m] = breathGains[m] * (m == 0 ? 1 : shine);
            power += gains[m] * gains[m];
        }
        for (int m = 0; m < numModes; ++m)
        {
            const auto f = std::min (sound.hz * (m + 1), 0.45 * rate);
            const auto g = std::tan ((pi * f) / rate);
            auto& filter = voice.filters[(size_t) m];
            const auto oldG = filter.g, oldGain = filter.gain;
            filter.tune (g);
            // Level out the power that gets through a band this narrow.
            const auto through = (pi * f) / breathQ / rate / 3;
            filter.gain = (0.7 / breathQ / std::sqrt (power) * gains[m]) / std::sqrt (through);
            // A new note: glide, keeping what rings in the filter as loud as it was.
            filter.from = oldG > 0 && std::abs (g / oldG - 1) > retuned ? oldG : 0;
            if (filter.from > 0)
                for (auto& s : filter.s)
                    s *= oldGain / filter.gain;
        }
        return;
    }

    const auto count = sound.matter == Matter::sine ? 1 : numPartials;
    const auto tilt = 2.7 - 2 * patch.brightness * (0.35 + 0.65 * sound.nearness);
    double power = 0;
    for (int k = 1; k <= count; ++k)
    {
        auto amount = std::pow (k, -tilt);
        // Overtones come and go a few times per orbit, each at its own pace.
        if (k > 1)
            amount *= 0.55 + 0.45 * std::cos (2 * pi * ((2 + ((k * 5) % 7)) * sound.turns + turn (k * 0.381966)));
        amount *= std::clamp ((topHz - k * sound.hz) / 3000, 0.0, 1.0);
        voice.to.left[(size_t) k - 1] = amount;
        power += amount * amount;
    }
    const auto norm = power > 0 ? 1 / std::sqrt (power) : 0;
    for (size_t k = 0; k < (size_t) count; ++k)
    {
        const auto amount = voice.to.left[k] * norm;
        voice.to.left[k] = amount * left;
        voice.to.right[k] = amount * right;
    }
}

// Take on the targets, making them the starting point of the next glide.
void Engine::arrive()
{
    for (auto& v : voices)
        v.now = v.to;
    mix = mixTo;
    volume = volumeTo;
    drive = driveTo;
    space.arrive();
}

void Engine::beginBlock()
{
    arrive();
    if (patchWaiting)
    {
        takePatch (nextPatch);
        patchWaiting = false;
    }
    aim();
    for (auto& v : voices)
    {
        v.active = 0;
        for (int k = 0; k < numPartials; ++k)
        {
            const auto n = (size_t) k;
            if (v.now.left[n] + v.now.right[n] + v.to.left[n] + v.to.right[n] > audible)
                v.active = k + 1;
        }
    }
}

void Engine::process (float* left, float* right, int length)
{
    std::fill (left, left + length, 0.0f);
    std::fill (right, right + length, 0.0f);
    for (int done = 0; done < length;)
    {
        if (silent())
        {
            position += length - done;
            return;
        }
        if (inBlock == 0)
            beginBlock();
        const auto count = std::min (length - done, block - inBlock);
        fill (left + done, right + done, count);
        position += count;
        inBlock = (inBlock + count) % block;
        done += count;
    }
}

void Engine::fill (float* left, float* right, int count)
{
    for (size_t i = 0; i < voices.size(); ++i)
        addVoice (i, left, right, count);

    const auto gateStep = (gate ? 1 : -1) / std::max (1.0, patch.fade * rate);
    for (int i = 0; i < count; ++i)
    {
        const auto f = (double) (inBlock + i) / block;
        const auto driveNow = between (drive, driveTo, f);
        const auto volumeNow = between (volume, volumeTo, f);
        const auto mixNow = between (mix, mixTo, f);
        auto l = left[i] * mixNow;
        auto r = right[i] * mixNow;
        if (driveNow > 1.0001)
        {
            // Harder drive adds more grit than loudness, and blends in from
            // clean over the first part of the range.
            const auto push = 0.5 * driveNow;
            const auto makeup = 1 / std::tanh (push) / (1 + 0.6 * std::log (driveNow));
            const auto amount = std::min (1.0, driveNow - 1);
            l += amount * (makeup * std::tanh (push * l) - l);
            r += amount * (makeup * std::tanh (push * r) - r);
        }
        // The gate comes before the room, which is left to ring.
        opening = std::clamp (opening + gateStep, 0.0, 1.0);
        if (opening < 1)
        {
            const auto gain = 0.5 - 0.5 * std::cos (pi * opening);
            l *= gain;
            r *= gain;
        }
        space.run (l, r, f);
        left[i] = (float) soften (l * volumeNow);
        right[i] = (float) soften (r * volumeNow);
    }

    if (opening > 0)
        ringing = (std::int64_t) (1.5 * tailSeconds (patch.space) * rate);
    else
        ringing = std::max<std::int64_t> (0, ringing - count);
}

void Engine::addVoice (size_t index, float* left, float* right, int count)
{
    auto& v = voices[index];
    const auto slope = (v.to.step - v.now.step) / block;

    if (v.active > 0)
    {
        const auto& sine = sineTable();
        auto phase = v.phase;
        for (int i = 0; i < count; ++i)
        {
            phases[(size_t) i] = phase;
            phase = turn (phase + v.now.step + slope * (inBlock + i));
        }
        v.phase = phase;
        for (int k = 0; k < v.active; ++k)
        {
            const auto n = (size_t) k;
            const auto slopeL = (v.to.left[n] - v.now.left[n]) / block;
            const auto slopeR = (v.to.right[n] - v.now.right[n]) / block;
            for (int i = 0; i < count; ++i)
            {
                const auto at = turn (phases[(size_t) i] * (k + 1)) * tableSize;
                const auto j = (size_t) at;
                const auto s = between (sine[j], sine[j + 1], at - (double) j);
                const auto b = inBlock + i;
                left[i] += (float) (s * (v.now.left[n] + slopeL * b));
                right[i] += (float) (s * (v.now.right[n] + slopeR * b));
            }
        }
    }
    else
    {
        v.phase = turn (v.phase + count * v.now.step
                        + slope * ((double) count * inBlock + ((double) count * (count - 1)) / 2));
    }

    if (v.now.breathLeft + v.to.breathLeft + v.now.breathRight + v.to.breathRight <= audible)
        return;

    const auto slopeL = (v.to.breathLeft - v.now.breathLeft) / block;
    const auto slopeR = (v.to.breathRight - v.now.breathRight) / block;
    const auto loop = patch.loop ? (std::int64_t) std::llround (patch.duration * rate) : 0;
    const auto seed = (std::uint32_t) (2 * (index + 1));
    for (int i = 0; i < count; ++i)
    {
        auto n = position + i;
        if (loop > 0)
            n = ((n % loop) + loop) % loop;
        const double in[] = { noiseAt (n, seed), noiseAt (n, seed + 1) };
        double out[] = { 0, 0 };
        for (auto& f : v.filters)
        {
            if (f.from > 0)
            {
                const auto target = f.g;
                f.tune (between (f.from, target, (double) (inBlock + i + 1) / block));
                f.g = target;
            }
            for (int c = 0; c < 2; ++c)
            {
                auto* s = f.s + 2 * c;
                const auto v3 = in[c] - s[1];
                const auto v1 = f.a1 * s[0] + f.a2 * v3;
                const auto v2 = s[1] + f.a2 * s[0] + f.a3 * v3;
                s[0] = 2 * v1 - s[0];
                s[1] = 2 * v2 - s[1];
                out[c] += f.gain * v1;
            }
        }
        const auto b = inBlock + i;
        left[i] += (float) (out[0] * (v.now.breathLeft + slopeL * b));
        right[i] += (float) (out[1] * (v.now.breathRight + slopeR * b));
    }
}

} // namespace orbits
