// Sparse symmetric conductance solve in a dedicated worker instance. The same
// factor can serve several right hand sides (operating point and port tests).
use std::cell::RefCell;

#[derive(Default)]
struct System {
    data: Vec<f64>, // shunt conductances, RHS/solution, then (a,b,g) branches
    order: Vec<usize>,
    rows: Vec<usize>,
    lower: Vec<Entry>,
    inverse: Vec<f64>,
}

#[derive(Clone, Copy)]
struct Entry {
    col: usize,
    g: f64,
}

thread_local! { static SYSTEM: RefCell<System> = RefCell::default(); }

#[no_mangle]
pub extern "C" fn network(n: usize, m: usize) -> *mut f64 {
    SYSTEM.with_borrow_mut(|s| {
        s.data.resize(2*n + 3*m, 0.);
        s.data.as_mut_ptr()
    })
}

fn add(row: &mut Vec<Entry>, col: usize, g: f64) {
    if let Some(e) = row.iter_mut().find(|e| e.col == col) {
        e.g += g;
    } else {
        row.push(Entry { col, g });
    }
}

// Incomplete LDLᵀ preconditioner. Eliminate low-degree vertices first.
// Each pivot produces a star-to-mesh reduction among its neighbours.
// Limit fill by omitting weak links, always retaining the strongest hub
// and all shunts so no floating subnetwork can be created. This approximation
// affects only convergence speed. PCG uses the full, original circuit.
#[no_mangle]
pub extern "C" fn factor(n: usize) -> bool {
    SYSTEM.with_borrow_mut(|s| {
        let mut graph = vec![Vec::new(); n];
        let mut ground = s.data[..n].to_vec();
        for e in s.data[2*n..].chunks_exact(3) {
            let (a,b,g) = (e[0] as usize,e[1] as usize,e[2]);
            add(&mut graph[a],b,g);
            add(&mut graph[b],a,g);
        }
        s.order.clear();
        s.rows.clear();
        s.inverse.clear();
        s.lower.clear();
        let mut remaining: Vec<_> = (0..n).collect();
        let mut degree = 4;
        while !remaining.is_empty() {
            let before = remaining.len();
            let mut next = 0;
            for index in 0..before {
                let i = remaining[index];
                if graph[i].len() > degree {
                    remaining[next] = i;
                    next += 1;
                    continue;
                }
                let mut row = std::mem::take(&mut graph[i]);
                let d = ground[i] + row.iter().map(|e| e.g).sum::<f64>();
                if !(d > 0.) { return false; }
                s.rows.push(s.lower.len());
                s.order.push(i);
                s.inverse.push(1./d);
                row.sort_unstable_by(|a,b| b.g.total_cmp(&a.g));
                for (k,e) in row.iter().enumerate() {
                    let j = e.col;
                    let weight = e.g/d;
                    s.lower.push(Entry {col:j,g:weight});
                    ground[j] += ground[i]*weight;
                    let pos = graph[j].iter().position(|v| v.col == i).unwrap();
                    graph[j].swap_remove(pos);
                    // Route weak links through the strongest neighbour.
                    // Preserve total incident conductance at each non-hub
                    // vertex, avoiding ill-conditioned cuts.
                    if k>0 {
                        let mut tail = 0.;
                        for f in &row[1..] {
                            if f.col == j { continue; }
                            let g = (e.g*f.g)/d;
                            if g<d*0.002 { tail += g; }
                            else { add(&mut graph[j],f.col,g); }
                        }
                        let hub = row[0].col;
                        let g = weight*row[0].g + tail;
                        add(&mut graph[j],hub,g);
                        add(&mut graph[hub],j,g);
                    }
                }
            }
            remaining.truncate(next);
            if next*5 > before*4 { degree += 1; }
        }
        s.rows.push(s.lower.len());
        true
    })
}

fn dot(a: &[f64], b: &[f64]) -> f64 {
    a.iter().zip(b).map(|(a,b)| a*b).sum()
}

// Preconditioned conjugate gradients. Report non-convergence instead of
// displaying fields that violate current conservation.
#[no_mangle]
pub extern "C" fn solve(tolerance: f64) -> i32 {
    SYSTEM.with_borrow_mut(|s| {
        let n = s.order.len();
        let (ground, rest) = s.data.split_at_mut(n);
        let (x, edges) = rest.split_at_mut(n);
        let mut r = x.to_vec();
        x.fill(0.);
        let mut p = vec![0.;n];
        let mut z = vec![0.;n];
        let mut last = 1.;
        for iter in 0..1000 {
            if dot(&r,&r) <= tolerance*tolerance { return iter; }
            z.copy_from_slice(&r);
            for (k,&i) in s.order.iter().enumerate() {
                let v = z[i];
                for e in &s.lower[s.rows[k]..s.rows[k+1]] { z[e.col] += e.g*v; }
                z[i] *= s.inverse[k];
            }
            for (k,&i) in s.order.iter().enumerate().rev() {
                let mut v = z[i];
                for e in &s.lower[s.rows[k]..s.rows[k+1]] { v += e.g*z[e.col]; }
                z[i] = v;
            }
            let rho = dot(&r,&z);
            let beta = if iter==0 { 0. } else { rho/last };
            last = rho;
            for i in 0..n {
                p[i] = z[i]+beta*p[i];
                z[i] = ground[i]*p[i];
            }
            for e in edges.chunks_exact(3) {
                let (i,j) = (e[0] as usize,e[1] as usize);
                let flow = e[2]*(p[i]-p[j]);
                z[i] += flow;
                z[j] -= flow;
            }
            let alpha = rho/dot(&p,&z);
            if !alpha.is_finite() { break; }
            for i in 0..n {
                x[i] += alpha*p[i];
                r[i] -= alpha*z[i];
            }
        }
        -1
    })
}
