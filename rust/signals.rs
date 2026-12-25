// Same-layer parallel-run screening. Each batch contains nearby segments from
// the spatial index, with coordinates in mm. No allocator or imported runtime.
#![no_std]

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

const CAPACITY: usize = 512;
static mut ROWS: [[f64; 5]; CAPACITY] = [[0.; 5]; CAPACITY];

#[no_mangle]
pub extern "C" fn buffer() -> *mut [f64; 5] {
    core::ptr::addr_of_mut!(ROWS).cast()
}

// Project candidates onto the victim's unit tangent. Clip the shared extent
// to the specified edge clearance. Return start, end and minimum gap in place.
#[no_mangle]
pub extern "C" fn screen(count: usize, x: f64, y: f64, ux: f64, uy: f64,
                         length: f64, width: f64, clearance: f64) {
    // The worker owns one instance and never calls back into JS during a scan.
    let rows = unsafe { core::slice::from_raw_parts_mut(buffer(), count.min(CAPACITY)) };
    for row in rows {
        let [a, b, c, d, w] = *row;
        row[1] = 0.;
        let dx = c - a;
        let dy = d - b;
        let along = ux * dx + uy * dy;
        let across = ux * dy - uy * dx;
        if along == 0. || across.abs() > 0.08749 * along.abs() { continue; } // 5°
        let p = (a - x) * ux + (b - y) * uy;
        let q = p + along;
        let mut lo = p.min(q).max(0.);
        let mut hi = p.max(q).min(length);
        if hi <= lo { continue; }
        let slope = across / along;
        let offset = (b - y) * ux - (a - x) * uy - p * slope;
        let radii = (width + w) / 2.;
        let limit = radii + clearance;
        if slope.abs() > 1e-12 {
            let left = (-limit - offset) / slope;
            let right = (limit - offset) / slope;
            lo = lo.max(left.min(right));
            hi = hi.min(left.max(right));
        }
        let a_gap = offset + lo * slope;
        let b_gap = offset + hi * slope;
        let separation = if a_gap * b_gap <= 0. { 0. } else { a_gap.abs().min(b_gap.abs()) };
        if hi > lo && separation <= limit {
            row[0] = lo;
            row[1] = hi;
            row[2] = (separation - radii).max(0.);
        }
    }
}

mod field;
