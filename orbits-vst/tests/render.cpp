// OrbitsRender <project.json> <out.f32> <start> <seconds> <sample rate> [jump to]
// Writes interleaved stereo floats, without the fade in, and prints how much of
// the time it lasts it took. With `jump to`, playback moves there halfway.

#include "../src/Engine.h"
#include "../src/Project.h"

#include <iostream>

int main (int argc, char** argv)
{
    if (argc < 6)
        return 2;
    const juce::ArgumentList args (argc, argv);
    const auto cwd = juce::File::getCurrentWorkingDirectory();
    auto project = orbits::fromJson (cwd.getChildFile (args[0].text).loadFileAsString());
    if (! project)
        return 1;
    project->patch.fade = 0;
    const auto start = args[2].text.getDoubleValue();
    const auto rate = args[4].text.getDoubleValue();
    const auto frames = (int) (args[3].text.getDoubleValue() * rate);

    orbits::Engine engine;
    engine.prepare (rate);
    engine.setPatch (project->patch);
    engine.setBends (orbits::bendsOf (project->patch));
    engine.setRoot (project->patch.root);
    engine.moveTo (start);
    engine.setGate (true);

    std::vector<float> left ((size_t) frames), right ((size_t) frames), both;
    const auto began = juce::Time::getMillisecondCounterHiRes();
    for (int at = 0; at < frames;)
    {
        const auto count = std::min (441, frames - at); // out of step with the control rate
        if (args.size() > 5 && at <= frames / 2 && at + count > frames / 2)
            engine.moveTo (args[5].text.getDoubleValue());
        engine.process (left.data() + at, right.data() + at, count);
        at += count;
    }
    std::cout << (juce::Time::getMillisecondCounterHiRes() - began) / (1000 * frames / rate) << "\n";
    for (size_t i = 0; i < left.size(); ++i)
        both.insert (both.end(), { left[i], right[i] });
    const auto out = cwd.getChildFile (args[1].text);
    return out.replaceWithData (both.data(), both.size() * sizeof (float)) ? 0 : 1;
}
