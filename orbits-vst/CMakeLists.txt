cmake_minimum_required(VERSION 3.22)
project(Orbits VERSION 0.1.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
# So that nothing else has to be installed on Windows.
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

# To use a copy of JUCE that is already here: -DFETCHCONTENT_SOURCE_DIR_JUCE=path
include(FetchContent)
FetchContent_Declare(JUCE
    GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
    GIT_TAG 9.0.7
    GIT_SHALLOW ON)
FetchContent_MakeAvailable(JUCE)

set(FORMATS VST3 Standalone)
if(APPLE)
    list(APPEND FORMATS AU)
endif()

juce_add_plugin(Orbits
    PRODUCT_NAME "Orbits"
    COMPANY_NAME "emadb"
    BUNDLE_ID io.github.emadb.orbits
    PLUGIN_MANUFACTURER_CODE Emdb
    PLUGIN_CODE Orbt
    FORMATS ${FORMATS}
    IS_SYNTH TRUE
    NEEDS_MIDI_INPUT TRUE
    VST3_CATEGORIES Instrument Synth
    AU_MAIN_TYPE kAudioUnitType_MusicDevice
    NEEDS_WEB_BROWSER TRUE
    NEEDS_WEBVIEW2 TRUE)

# The page is that of the web version, but for the two files in ui/.
set(PAGE ${CMAKE_CURRENT_SOURCE_DIR}/../orbits)
juce_add_binary_data(OrbitsPage SOURCES
    ${CMAKE_CURRENT_SOURCE_DIR}/ui/index.html
    ${CMAKE_CURRENT_SOURCE_DIR}/ui/player.js
    ${PAGE}/js/main.js
    ${PAGE}/js/patch.js
    ${PAGE}/js/system.js
    ${PAGE}/js/views.js
    ${PAGE}/css/style.css)

add_library(OrbitsEngine STATIC src/Engine.cpp src/Space.cpp src/System.cpp)
set_target_properties(OrbitsEngine PROPERTIES POSITION_INDEPENDENT_CODE ON)
target_link_libraries(OrbitsEngine PRIVATE juce::juce_recommended_config_flags juce::juce_recommended_warning_flags)

target_sources(Orbits PRIVATE src/Editor.cpp src/Processor.cpp src/Project.cpp)
target_compile_definitions(Orbits PUBLIC
    JUCE_WEB_BROWSER=1
    JUCE_USE_CURL=0
    JUCE_USE_WIN_WEBVIEW2_WITH_STATIC_LINKING=1
    JUCE_VST3_CAN_REPLACE_VST2=0)
target_link_libraries(Orbits
    PRIVATE OrbitsEngine OrbitsPage juce::juce_audio_utils
    PUBLIC juce::juce_recommended_config_flags juce::juce_recommended_warning_flags)

# Renders a project to raw samples, for tests/parity.mjs.
juce_add_console_app(OrbitsRender)
target_sources(OrbitsRender PRIVATE tests/render.cpp src/Project.cpp)
target_compile_definitions(OrbitsRender PRIVATE JUCE_USE_CURL=0)
target_link_libraries(OrbitsRender
    PRIVATE OrbitsEngine juce::juce_core juce::juce_recommended_config_flags juce::juce_recommended_warning_flags)
