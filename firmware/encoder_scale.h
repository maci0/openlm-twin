#pragma once
#if __has_include("encoder_override.h")
#include "encoder_override.h"
#else
constexpr float mmPerCount = 25.4f / 600;
#endif
