// Electrostatic finite-volume solve on one half of a mirror-symmetric
// cross-section. Dirichlet potentials: trace = 1, reference planes = 0.
// For pairs put x=0 in the gap (odd: virtual ground, even: zero flux).
// Mesh edges coincide with every conductor face and dielectric interface.
const SIDE: usize = 64;
const N: usize = SIDE * SIDE;

struct Axis {
    // Cell pitch, indexed by the lower/left node.
    d: [f64; SIDE],
    n: usize,
}
impl Axis {
    fn new() -> Self {
        Self { d: [0.; SIDE], n: 0 }
    }

    // Grade towards both edges, or only the first for a long exterior.
    fn span(&mut self, length: f64, count: usize, exterior: bool) -> usize {
        let mut last = 0.;
        for k in 1..=count {
            let u = k as f64 / count as f64;
            let next = length * if exterior {
                u * (0.003 + 0.997 * u * u)
            } else {
                u*u / (u*u + (1.-u)*(1.-u))
            };
            self.d[self.n] = next - last;
            last = next;
            self.n += 1;
        }
        self.n
    }
}

// Return per-conductor capacitance divided by epsilon_0. All distances
// share one unit. h2=0 selects open microstrip. A zero result means that
// this shape failed to converge and must not be used as a field estimate.
#[no_mangle]
pub extern "C" fn capacitance(
    w: f64, t: f64, h1: f64, e1: f64, h2: f64, e2: f64,
    cover: f64, mask_dk: f64, gap: f64, odd: bool,
) -> f64 {
    if !(w > 0. && t > 0. && h1 > 0. && h2 >= 0. && gap >= 0.) { return 0.; }
    let pair = gap > 0.;
    let open = h2 == 0.;
    let reach = if open { 16. * (h1 + t) } else { 5. * (h1 + h2 + t) };
    let mut x = Axis::new();
    let left = if pair { x.span(gap * 0.5, 10, false) } else { 0 };
    let right = x.span(if pair { w } else { 0.5 * w }, if pair { 16 } else { 10 }, false);
    x.span(reach, 26, true);

    let mut y = Axis::new();
    let base = y.span(h1, 18, false);
    let middle = y.span(t * 0.5, 3, false);
    let top = y.span(t * 0.5, 3, false);
    // A one-sided buried trace can have much more dielectric above it
    // than a coated surface trace. Grade the extra cells towards the foil.
    let mask = if !open || cover <= 0. { top }
        else if cover > 0.5 * h1 { y.span(cover, 12, true) }
        else { y.span(cover, 5, false) };
    if open { y.span(reach, 26, true); } else { y.span(h2, 18, false); }
    let mut eps = [1.; SIDE];
    if open {
        eps[..base].fill(e1);
        if mask > top { eps[base..mask].fill(mask_dk); }
    } else {
        eps[..middle].fill(e1);
        eps[middle..y.n].fill(e2);
    }

    // Discretise the energy sum g_ij (V_i - V_j)^2. Conductances
    // integrate permittivity over the dual face shared by adjacent nodes.
    // An open exterior edge has zero normal flux. Fixed voltages enter
    // the linear and constant terms directly.
    let width = x.n + 1;
    let mut fixed = [0i8; N]; // -1 ground, 0 unknown, 1 signal
    for j in 0..=y.n {
        for i in 0..=x.n {
            fixed[j*width+i] = if j == 0 || (!open && j == y.n) || (pair && odd && i == 0) {
                -1
            } else if (left..=right).contains(&i) && (base..=top).contains(&j) {
                1
            } else { 0 };
        }
    }

    // Banded symmetric elimination. Each node only connects forward to
    // the next row at most. Recycle eliminated rows, retaining the scalar
    // minimum energy (= C/epsilon_0 at 1 V). No back substitution needed.
    let mut band = [[0.; SIDE]; SIDE];
    let mut rhs = [0.; SIDE];
    let mut energy = 0.;
    for j in 0..=y.n {
        let ey = 0.5 * (eps[j]*y.d[j] + if j > 0 { eps[j-1]*y.d[j-1] } else { 0. });
        for i in 0..=x.n {
            let k = j*width + i;
            let r = k % SIDE;
            let mut edge = |delta: usize, g: f64| {
                let l = (k+delta) % SIDE;
                match (fixed[k], fixed[k+delta]) {
                    (0, 0) => {
                        band[r][0] += g;
                        band[l][0] += g;
                        band[r][delta] -= g;
                    }
                    (0, b) => {
                        band[r][0] += g;
                        if b == 1 { rhs[r] += g; energy += g; }
                    }
                    (a, 0) => {
                        band[l][0] += g;
                        if a == 1 { rhs[l] += g; energy += g; }
                    }
                    (a, b) => if a != b { energy += g; },
                }
            };
            if i < x.n { edge(1, ey/x.d[i]); }
            if j < y.n {
                let face = 0.5 * (x.d[i] + if i > 0 { x.d[i-1] } else { 0. });
                edge(width, eps[j]*face/y.d[j]);
            }
            if fixed[k] != 0 { continue; }
            let row = band[r];
            if row[0] <= 0. { return 0.; }
            let inverse = 1./row[0];
            energy -= rhs[r]*rhs[r]*inverse;
            for d in 1..=width {
                if row[d] == 0. { continue; }
                let l = (r+d) % SIDE;
                let factor = row[d]*inverse;
                rhs[l] -= factor*rhs[r];
                for (dest, &v) in band[l].iter_mut().zip(&row[d..=width]) {
                    *dest -= factor*v;
                }
            }
            rhs[r] = 0.;
            band[r] = [0.; SIDE];
        }
    }
    if pair { energy } else { 2. * energy }
}
