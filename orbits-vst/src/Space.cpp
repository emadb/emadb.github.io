#include "Space.h"

#include <algorithm>
#include <cmath>

namespace orbits
{

namespace
{
constexpr double pi = 3.14159265358979323846;
constexpr double lengths[] = { 0.0371, 0.0459, 0.0557, 0.0673, 0.0797, 0.0941, 0.1103, 0.1291 }; // seconds
constexpr double drift = 0.0035;                                                               // seconds, either way
constexpr double driftPeriods[] = { 6.1, 9.7, 7.3, 11.9, 8.3, 13.1, 6.7, 10.3 };               // seconds
constexpr double diffuserSeconds[2][2] = { { 0.0047, 0.0083 }, { 0.0053, 0.0091 } };           // per side
constexpr double diffusion = 0.62;
constexpr double dampingHz = 3800;
constexpr double wetLevel = 0.48;
} // namespace

void Space::prepare (double sampleRate)
{
    rate = sampleRate;
    const auto longest = (lengths[numLines - 1] + drift) * sampleRate + 4;
    const auto size = (size_t) std::exp2 (std::ceil (std::log2 (longest)));
    mask = size - 1;
    for (auto& line : lines)
        line.assign (size, 0.0f);
    for (size_t side = 0; side < 2; ++side)
        for (size_t d = 0; d < 2; ++d)
            diffusers[side][d].buffer.assign ((size_t) std::floor (diffuserSeconds[side][d] * sampleRate + 0.5), 0.0f);
    smooth = 1 - std::exp ((-2 * pi * dampingHz) / sampleRate);
    clear();
}

void Space::clear()
{
    for (auto& line : lines)
        std::fill (line.begin(), line.end(), 0.0f);
    for (auto& side : diffusers)
        for (auto& d : side)
        {
            std::fill (d.buffer.begin(), d.buffer.end(), 0.0f);
            d.at = 0;
        }
    lowpass.fill (0);
    at = 0;
}

void Space::setAmount (double amount)
{
    for (size_t i = 0; i < numLines; ++i)
        feedbackTo[i] = std::pow (10, (-3 * lengths[i]) / tailSeconds (amount));
    // A longer tail piles up more sound; keep its level about the same.
    wetTo = amount * wetLevel * std::sqrt (1 - feedbackTo[4] * feedbackTo[4]);
    dryTo = 1 - 0.4 * amount;
}

Space::Delays Space::delaysAt (double time, double loop) const
{
    Delays delays;
    for (size_t i = 0; i < numLines; ++i)
    {
        const auto wanted = driftPeriods[i];
        const auto period = loop > 0 ? loop / std::max (1.0, std::floor (loop / wanted + 0.5)) : wanted;
        delays[i] = (lengths[i] + drift * std::sin (2 * pi * (time / period + (double) i * 0.381966))) * rate;
    }
    return delays;
}

void Space::arrive()
{
    wet = wetTo;
    dry = dryTo;
    delay = delayTo;
    feedback = feedbackTo;
}

double Space::diffuse (size_t side, double x)
{
    for (auto& d : diffusers[side])
    {
        const double delayed = d.buffer[d.at];
        const auto into = x + diffusion * delayed;
        d.buffer[d.at] = (float) into;
        x = delayed - diffusion * into;
        if (++d.at == d.buffer.size())
            d.at = 0;
    }
    return x;
}

void Space::run (double& left, double& right, double f)
{
    const auto inLeft = diffuse (0, left);
    const auto inRight = diffuse (1, right);
    double sum = 0, wetLeft = 0, wetRight = 0;
    for (size_t i = 0; i < numLines; ++i)
    {
        const auto back = delay[i] + (delayTo[i] - delay[i]) * f;
        const auto whole = (size_t) back;
        const double newer = lines[i][(at - whole) & mask];
        const double older = lines[i][(at - whole - 1) & mask];
        lowpass[i] += smooth * (newer + (older - newer) * (back - (double) whole) - lowpass[i]);
        sum += lowpass[i];
        const auto tap = (i & 2) != 0 ? -lowpass[i] : lowpass[i];
        ((i & 1) != 0 ? wetRight : wetLeft) += tap;
    }
    sum *= 2.0 / numLines;
    for (size_t i = 0; i < numLines; ++i)
    {
        const auto gain = feedback[i] + (feedbackTo[i] - feedback[i]) * f;
        lines[i][at] = (float) (gain * (lowpass[i] - sum) + ((i & 1) != 0 ? inRight : inLeft));
    }
    at = (at + 1) & mask;
    const auto dryNow = dry + (dryTo - dry) * f;
    const auto wetNow = wet + (wetTo - wet) * f;
    left = dryNow * left + wetNow * wetLeft;
    right = dryNow * right + wetNow * wetRight;
}

} // namespace orbits
