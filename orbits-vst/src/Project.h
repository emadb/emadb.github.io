// Patches as text, in the format of the project files of the web page, so that
// either can open what the other saves. A piece that fades in and out there is
// one that never ends here.

#pragma once

#include "Patch.h"

#include <juce_core/juce_core.h>

namespace orbits
{

struct Project
{
    juce::String name { "untitled" };
    Patch patch;
};

Patch defaultPatch();
juce::String toJson (const Project&);

// Anything missing or nonsensical falls back to its default; nothing comes
// back if it is not a project at all.
std::optional<Project> fromJson (const juce::String&);

} // namespace orbits
