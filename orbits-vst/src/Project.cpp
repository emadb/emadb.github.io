#include "Project.h"

#include <cmath>

namespace orbits
{

using juce::var;

namespace
{
constexpr auto version = "orbits/v1";
const char* const harmonyNames[numHarmonies] = { "open", "overtones", "major", "minor", "suspended", "shadow" };
const char* const matterNames[] = { "sine", "harmonics", "breath" };

struct Number { const char* id; double Patch::* value; double min, max; };
constexpr Number numbers[] = {
    { "duration", &Patch::duration, 10, 900 },    { "fade", &Patch::fade, 0.5, 60 },
    { "sun", &Patch::sun, 0, 1 },                 { "slowness", &Patch::slowness, 0.25, 8 },
    { "friction", &Patch::friction, 0, 1 },       { "depth", &Patch::depth, 0, 1 },
    { "brightness", &Patch::brightness, 0, 1 },   { "drive", &Patch::drive, 0, 1 },
    { "space", &Patch::space, 0, 1 },             { "volume", &Patch::volume, 0, 1 },
};

double numberOr (const var& v, double fallback, double min, double max)
{
    if (! (v.isDouble() || v.isInt() || v.isInt64()) || ! std::isfinite ((double) v))
        return fallback;
    return juce::jlimit (min, max, (double) v);
}

double turnOr0 (const var& v)
{
    const auto n = numberOr (v, 0, -1e9, 1e9);
    return n - std::floor (n);
}

template <size_t N>
int indexOr (const var& v, const char* const (&names)[N], int fallback)
{
    for (size_t i = 0; i < N; ++i)
        if (v.toString() == names[i])
            return (int) i;
    return fallback;
}

Planet planet (int ring, double angle, double year, double size, Matter matter, int spin = 1)
{
    return { ring, angle, 0, year, size, matter, spin };
}
} // namespace

Patch defaultPatch()
{
    Patch patch;
    patch.count = 5;
    patch.planets[0] = planet (0, 0.55, 53, 0.7, Matter::sine);
    patch.planets[1] = planet (1, 0.1, 37, 0.7, Matter::harmonics);
    patch.planets[2] = planet (2, 0.8, 71, 0.6, Matter::harmonics, -1);
    patch.planets[3] = planet (3, 0.35, 43, 0.5, Matter::breath);
    patch.planets[4] = planet (4, 0.6, 89, 0.4, Matter::sine, -1);
    return patch;
}

juce::String toJson (const Project& project)
{
    const auto& patch = project.patch;
    auto* p = new juce::DynamicObject();
    var patchVar (p);
    p->setProperty ("root", patch.root);
    p->setProperty ("harmony", harmonyNames[patch.harmony]);
    p->setProperty ("tuning", patch.pure ? "pure" : "equal");
    p->setProperty ("ending", patch.loop ? "loop" : "fade");
    p->setProperty ("sunAngle", patch.sunAngle);
    p->setProperty ("sunPhase", patch.sunPhase);
    for (const auto& n : numbers)
        p->setProperty (n.id, patch.*n.value);

    juce::Array<var> planets;
    for (int i = 0; i < patch.count; ++i)
    {
        const auto& planet = patch.planets[(size_t) i];
        auto* o = new juce::DynamicObject();
        planets.add (var (o));
        o->setProperty ("ring", planet.ring);
        o->setProperty ("angle", planet.angle);
        o->setProperty ("phase", planet.phase);
        o->setProperty ("year", planet.year);
        o->setProperty ("size", planet.size);
        o->setProperty ("matter", matterNames[(int) planet.matter]);
        o->setProperty ("spin", planet.spin);
    }
    p->setProperty ("planets", planets);

    auto* root = new juce::DynamicObject();
    var rootVar (root);
    root->setProperty ("version", version);
    root->setProperty ("name", project.name);
    root->setProperty ("patch", patchVar);
    return juce::JSON::toString (rootVar);
}

std::optional<Project> fromJson (const juce::String& text)
{
    const auto json = juce::JSON::parse (text);
    const auto raw = json["patch"];
    if (json["version"].toString() != version || ! raw.isObject())
        return {};

    Project project;
    if (json["name"].isString())
        project.name = json["name"].toString().substring (0, 60);

    auto& patch = project.patch;
    patch = defaultPatch();
    for (const auto& n : numbers)
        patch.*n.value = numberOr (raw[n.id], patch.*n.value, n.min, n.max);
    patch.duration = std::floor (patch.duration + 0.5);
    patch.root = (int) std::floor (numberOr (raw["root"], patch.root, 24, 57) + 0.5);
    patch.harmony = indexOr (raw["harmony"], harmonyNames, patch.harmony);
    patch.pure = raw["tuning"].toString() != "equal";
    patch.loop = raw["ending"].toString() != "fade";
    patch.sunAngle = turnOr0 (raw["sunAngle"]);
    patch.sunPhase = turnOr0 (raw["sunPhase"]);

    if (const auto* list = raw["planets"].getArray())
    {
        patch.count = 0;
        patch.planets = {};
        for (const auto& p : *list)
        {
            if (patch.count == maxPlanets)
                break;
            if (! p.isObject())
                continue;
            auto& planet = patch.planets[(size_t) patch.count++];
            planet.ring = (int) std::floor (numberOr (p["ring"], 0, 0, numRings - 1) + 0.5);
            planet.angle = turnOr0 (p["angle"]);
            planet.phase = turnOr0 (p["phase"]);
            planet.year = numberOr (p["year"], 60, 4, 600);
            planet.size = numberOr (p["size"], 0.6, 0.05, 1);
            planet.matter = (Matter) indexOr (p["matter"], matterNames, (int) Matter::harmonics);
            planet.spin = numberOr (p["spin"], 1, -1, 1) == -1 ? -1 : 1;
        }
    }
    return project;
}

} // namespace orbits
