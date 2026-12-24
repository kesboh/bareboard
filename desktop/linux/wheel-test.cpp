#include "wheel.h"
#include <cassert>

int main() {
    WheelSteps wheel;
    // One physical mouse notch captured on Wayland.
    assert(wheel.add(-.4, 0) == 0);
    assert(wheel.add(-.2, 34) == -1);
    assert(wheel.add(-16. / 120, 34) == 0);
    assert(wheel.add(-32. / 120, 57) == 0);
    assert(wheel.add(-16. / 120, 90) == 0);
    assert(wheel.add(1, 150) == 1);
    assert(wheel.add(3, 200) == 3);
    assert(wheel.add(-.4, 600) == 0);
    assert(wheel.add(-.4, 1000) == 0);
    assert(wheel.add(-.6, 1020) == -1);
}
