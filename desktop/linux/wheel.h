#pragma once
#include <cmath>
#include <cstdint>

// GDK wheel units are fractions of a detent. Round cumulative travel, not
// individual packets, so reversing past the midpoint cancels a step.
struct WheelSteps {
    double travel = 0;
    int emitted = 0;
    std::uint32_t last = 0;

    int add(double dy, std::uint32_t time) {
        if (time - last > 300) {
            travel = 0;
            emitted = 0;
        }
        last = time;
        travel += dy;
        int target = static_cast<int>(std::round(travel));
        int steps = target - emitted;
        emitted = target;
        return steps;
    }
};
