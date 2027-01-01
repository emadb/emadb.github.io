// The room: a port of orbits/js/space.js, where it is explained.

#pragma once

#include <array>
#include <vector>

namespace orbits
{

// Time to fall by 60 dB.
inline double tailSeconds (double amount) { return 1.5 + 12.5 * amount; }

class Space
{
public:
    static constexpr int numLines = 8;
    using Delays = std::array<double, numLines>;

    void prepare (double sampleRate);
    void clear();
    void setAmount (double amount);

    // Where the walls will be. `loop` is the length of the loop, or 0.
    Delays delaysAt (double time, double loop) const;
    void aim (const Delays& target) { delayTo = target; }
    const Delays& target() const { return delayTo; }
    void arrive();

    // One sample in, one out. `f` is how far the glide has got.
    void run (double& left, double& right, double f);

private:
    struct Diffuser { std::vector<float> buffer; size_t at = 0; };

    double diffuse (size_t side, double x);

    double rate = 48000, smooth = 0;
    size_t mask = 0, at = 0;
    std::array<std::vector<float>, numLines> lines;
    std::array<std::array<Diffuser, 2>, 2> diffusers;
    Delays lowpass {}, delay {}, delayTo {}, feedback {}, feedbackTo {};
    double dry = 1, dryTo = 1, wet = 0, wetTo = 0;
};

} // namespace orbits
