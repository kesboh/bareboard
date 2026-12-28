// One reusable pair of edge indexes per worker. Coordinates are f64 millimetres,
// exactly as in measure.js. Only the winning segments cross back into JS.
use std::cell::RefCell;

type Point = [f64; 2];

#[derive(Clone, Copy)]
struct Bounds([f64; 4]);

impl Bounds {
    fn new(a: Point, b: Point) -> Self {
        Self([a[0].min(b[0]), a[1].min(b[1]), a[0].max(b[0]), a[1].max(b[1])])
    }
    fn join(&mut self, b: Self) {
        for i in 0..2 {
            self.0[i] = self.0[i].min(b.0[i]);
            self.0[i+2] = self.0[i+2].max(b.0[i+2]);
        }
    }
    fn size(self) -> f64 {
        let [x,y,u,v] = self.0;
        u-x+v-y
    }
    fn separation(self, other: Self) -> f64 {
        let [x,y,u,v] = self.0;
        let [l,b,r,t] = other.0;
        (x-r).max(l-u).max(y-t).max(b-v).max(0.)
    }
}

struct Edge {
    a: Point,
    b: Point,
    bounds: Bounds,
    group: usize,
}

fn nearest([x,y]: Point, e: &Edge) -> Point {
    let [a,b] = e.a;
    let dx = e.b[0]-a;
    let dy = e.b[1]-b;
    let d = dx*dx+dy*dy;
    if d == 0. { return e.a; }
    let t = (((x-a)*dx+(y-b)*dy)/d).clamp(0.,1.);
    [a+dx*t,b+dy*t]
}

struct Best {
    distance: f64,
    pair: [f64;4],
}

impl Best {
    fn new() -> Self { Self { distance: f64::INFINITY, pair: [f64::NAN;4] } }
    fn consider(&mut self, p: Point, q: Point) {
        let x = p[0]-q[0];
        let y = p[1]-q[1];
        let d = (x*x+y*y).sqrt();
        if d < self.distance {
            self.distance = d;
            self.pair = [p[0],p[1],q[0],q[1]];
        }
    }
    fn segments(&mut self, e: &Edge, f: &Edge) {
        let x = e.b[0]-e.a[0];
        let y = e.b[1]-e.a[1];
        let u = f.b[0]-f.a[0];
        let v = f.b[1]-f.a[1];
        let det = x*v-y*u;
        if det.abs() >= 1e-14 {
            let dx = f.a[0]-e.a[0];
            let dy = f.a[1]-e.a[1];
            let t = (dx*v-dy*u)/det;
            let s = (dx*y-dy*x)/det;
            if (0.0..=1.0).contains(&t) && (0.0..=1.0).contains(&s) {
                let p = [e.a[0]+x*t,e.a[1]+y*t];
                self.consider(p,p);
                return;
            }
        }
        self.consider(e.a,nearest(e.a,f));
        self.consider(e.b,nearest(e.b,f));
        self.consider(nearest(f.a,e),f.a);
        self.consider(nearest(f.b,e),f.b);
    }
}

struct Node {
    bounds: Bounds,
    start: usize,
    end: usize,
    children: Option<(usize,usize)>,
    uniform: Option<usize>,
}

#[derive(Default)]
struct Index {
    nodes: Vec<Node>,
    edges: Vec<Edge>,
}

impl Index {
    fn build(&mut self, input: &[f64]) {
        self.nodes.clear();
        self.edges.clear();
        // Each closed contour is [island, vertex count, x0, y0, ...].
        let mut i = 0;
        while i < input.len() {
            let group = input[i] as usize;
            let count = input[i+1] as usize;
            i += 2;
            let end = i+2*count;
            if count == 0 { continue; }
            let mut a = [input[end-2],input[end-1]];
            while i < end {
                let b = [input[i],input[i+1]];
                self.edges.push(Edge {a,b,bounds:Bounds::new(a,b),group});
                a = b;
                i += 2;
            }
        }
        if !self.edges.is_empty() { self.partition(0,self.edges.len()); }
    }
    fn partition(&mut self, start: usize, end: usize) -> usize {
        let idx = self.nodes.len();
        let edges = &mut self.edges[start..end];
        let mut bounds = edges[0].bounds;
        let mut uniform = Some(edges[0].group);
        for e in &edges[1..] {
            bounds.join(e.bounds);
            if uniform != Some(e.group) { uniform = None; }
        }
        self.nodes.push(Node {bounds,start,end,uniform,children:None});
        if edges.len() > 10 {
            let b = bounds.0;
            let axis = usize::from(b[3]-b[1] > b[2]-b[0]);
            let mid = b[axis]+b[axis+2];
            let mut split = 0;
            for i in 0..edges.len() {
                let p = edges[i].bounds.0;
                if p[axis]+p[axis+2] < mid {
                    edges.swap(i,split);
                    split += 1;
                }
            }
            if split < edges.len()/8 || split > edges.len()*7/8 { split = edges.len()/2; }
            let left = self.partition(start,start+split);
            let right = self.partition(start+split,end);
            self.nodes[idx].children = Some((left,right));
        }
        idx
    }
    // Compare whole subtrees. A node paired with itself has only three
    // distinct child pairs. Any two branches in one island can be skipped.
    fn pairs(&self, i: usize, other: &Index, j: usize, same: bool, best: &mut Best) {
        let a = &self.nodes[i];
        let b = &other.nodes[j];
        if same && a.uniform.is_some() && a.uniform == b.uniform { return; }
        if a.bounds.separation(b.bounds) >= best.distance { return; }
        let diagonal = same && i == j;
        if let Some((l,r)) = a.children {
            if diagonal {
                self.pairs(l,other,l,true,best);
                self.pairs(r,other,r,true,best);
                self.pairs(l,other,r,true,best);
                return;
            }
            if b.children.is_none() || a.bounds.size() > b.bounds.size() {
                self.pairs(l,other,j,same,best);
                self.pairs(r,other,j,same,best);
                return;
            }
        }
        if let Some((l,r)) = b.children {
            self.pairs(i,other,l,same,best);
            self.pairs(i,other,r,same,best);
            return;
        }
        for k in a.start..a.end {
            let e = &self.edges[k];
            if e.bounds.separation(b.bounds) >= best.distance { continue; }
            let start = if diagonal { k+1 } else { b.start };
            for f in &other.edges[start..b.end] {
                if same && e.group == f.group { continue; }
                if e.bounds.separation(f.bounds) < best.distance { best.segments(e,f); }
            }
        }
    }
    fn point(&self, i: usize, p: Point, bounds: Bounds, best: &mut Best) {
        let n = &self.nodes[i];
        if bounds.separation(n.bounds) >= best.distance { return; }
        if let Some((mut l,mut r)) = n.children {
            if bounds.separation(self.nodes[l].bounds) > bounds.separation(self.nodes[r].bounds) {
                std::mem::swap(&mut l,&mut r);
            }
            self.point(l,p,bounds,best);
            self.point(r,p,bounds,best);
        } else {
            for edge in &self.edges[n.start..n.end] {
                if bounds.separation(edge.bounds) < best.distance {
                    best.consider(p,nearest(p,edge));
                }
            }
        }
    }
}

#[derive(Default)]
struct Workspace {
    input: Vec<f64>,
    layer: Index,
    outline: Index,
    result: [f64;4],
}

thread_local! { static WORK: RefCell<Workspace> = RefCell::default(); }

// The worker fills this buffer synchronously before calling build. Recreate
// typed views on the JS side after calls which can grow the Wasm heap.
#[no_mangle]
pub fn prepare(length: usize) -> *mut f64 {
    WORK.with_borrow_mut(|w| {
        w.input.resize(length,0.);
        w.input.as_mut_ptr()
    })
}

#[no_mangle]
pub fn build(outline: bool) {
    WORK.with_borrow_mut(|w| {
        let index = if outline { &mut w.outline } else { &mut w.layer };
        index.build(&w.input);
    })
}

#[no_mangle]
pub fn query(mode: u32, x: f64, y: f64) -> *const f64 {
    WORK.with_borrow_mut(|w| {
        let mut best = Best::new();
        if !w.layer.nodes.is_empty() {
            match mode {
                0 => w.layer.pairs(0,&w.layer,0,true,&mut best),
                1 if !w.outline.nodes.is_empty() => w.layer.pairs(0,&w.outline,0,false,&mut best),
                2 => w.layer.point(0,[x,y],Bounds::new([x,y],[x,y]),&mut best),
                _ => (),
            }
        }
        w.result = best.pair;
        w.result.as_ptr()
    })
}
