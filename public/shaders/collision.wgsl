// Cloth-to-cloth collision. Appended to physics.wgsl (needs its bindings and avatar_sdf).
//
// Runs between the solver iterations and finish_step. `pos` is the cloth at the start of the step, `candidate`
// where the solver wants it. Pairs that are near each other in `pos` must keep the side they were on:
//   1. put the triangles in a hashed grid
//   2. find cut-through edges and pull them back out (intersection contour minimisation, Volino 2006)
//   3. find vertex-triangle and edge-edge pairs and store a separating plane for each
//   4. solve all planes together, a few rounds, with friction and with the body, also between the corners of triangles
//   5. cut short any movement that would still cross to the other side

struct CollisionParams {
    num_edges: u32,
    table_mask: u32,    // hash table size - 1
    max_contacts: u32,
    cell_size: f32,
    thickness: f32,     // distance kept between layers (m)
    margin: f32,        // pairs further apart than this are ignored
    max_move: f32,      // per vertex and step; half the margin, so that no pair can jump past the search
    friction: f32,
};

/// Asks for dot(normal, sum(weights[k] * x[verts[k]])) >= distance.
struct Contact {
    verts: vec4<u32>,
    weights: vec4<f32>,
    normal: vec3<f32>,
    distance: f32,
    side: u32,          // how many of the verts are on the first side; 0 for a cut being pulled out
};

struct ContactList {
    count: atomic<u32>,
    items: array<Contact>,
};

@group(3) @binding(0) var<uniform> col: CollisionParams;
@group(3) @binding(1) var<storage, read> edges: array<vec4<u32>>;        // (u, v, opposite vertex, second one or NONE)
@group(3) @binding(2) var<storage, read> weld: array<u32>;               // vertices sewn together share a value, with the HELD bit where they may touch
@group(3) @binding(3) var<storage, read_write> grid: array<atomic<u32>>; // list heads, then the next triangle of each triangle
@group(3) @binding(4) var<storage, read_write> contacts: ContactList;
@group(3) @binding(5) var<storage, read_write> shift: array<atomic<i32>>;   // per vertex: fixed-point sum xyz, count
@group(3) @binding(7) var<storage, read_write> allowed: array<atomic<u32>>; // per vertex: part of its movement it may keep
@group(3) @binding(6) var<storage, read_write> tangled: array<atomic<u32>>; // per vertex: on an edge or triangle that is cut through

const NONE: u32 = 0xffffffffu;
const HELD: u32 = 0x80000000u;
const SHIFT_SCALE: f32 = 1e6;
const SEPARATE_STEP: f32 = 0.0005; // layers that start too close move apart this much per step
const UNTANGLE_STEP: f32 = 0.002;
const MIN_GAP: f32 = 0.0005;       // pressing layers together harder than the planes can hold stops here
const CONTACT_SLACK: f32 = 0.004;
const ALLOWED_ALL: f32 = 65536.0;
const FACE_CLEARANCE: f32 = 0.8;   // part of the body radius kept between the corners of a triangle

fn grid_cell(p: vec3<f32>) -> vec3<i32> {
    return vec3<i32>(floor(p / col.cell_size));
}

fn grid_slot(c: vec3<i32>) -> u32 {
    let h = (bitcast<u32>(c.x) * 73856093u) ^ (bitcast<u32>(c.y) * 19349663u) ^ (bitcast<u32>(c.z) * 83492791u);
    return (h ^ (h >> 15u)) & col.table_mask;
}

fn neighbour_cell(k: i32) -> vec3<i32> {
    return vec3<i32>(k % 3, (k / 3) % 3, k / 9) - 1;
}

fn add_contact(verts: vec4<u32>, weights: vec4<f32>, normal: vec3<f32>, distance: f32, side: u32) {
    let slot = atomicAdd(&contacts.count, 1u);
    if (slot < col.max_contacts) {
        contacts.items[slot] = Contact(verts, weights, normal, distance, side);
    }
}

fn weighted(verts: vec4<u32>, w: vec4<f32>) -> vec3<f32> {
    return w.x * candidate[verts.x].xyz + w.y * candidate[verts.y].xyz + w.z * candidate[verts.z].xyz + w.w * candidate[verts.w].xyz;
}

/// The part of the thickness kept at a corner.
fn room_at(i: u32) -> f32 {
    return select(1.0, 0.0, (weld[i] & HELD) != 0u);
}

/// `gap` runs from one side of the pair to the other at the start of the step.
fn add_pair(verts: vec4<u32>, weights: vec4<f32>, gap: vec3<f32>, side: u32) {
    let d = length(gap);
    if (d > col.margin || d < 1e-6) { return; }
    let n = gap / d;
    // A knot, or the seam at the end of a tie, holds the layers together; from there on they part gradually.
    let room = abs(weights) * vec4<f32>(room_at(verts.x), room_at(verts.y), room_at(verts.z), room_at(verts.w));
    let parted = select(min(room.x, room.y + room.z + room.w), min(room.x + room.y, room.z + room.w), side == 2u);
    let distance = min(col.thickness * parted, d + SEPARATE_STEP);
    // Look at the corners, not just the closest points: a triangle can also swing into the other side.
    let origin = candidate[verts.x].xyz;
    let h = vec4<f32>(
        0.0,
        dot(n, candidate[verts.y].xyz - origin),
        dot(n, candidate[verts.z].xyz - origin),
        dot(n, candidate[verts.w].xyz - origin),
    );
    let first = select(h.x, min(h.x, h.y), side == 2u);
    let second = select(max(h.y, max(h.z, h.w)), max(h.z, h.w), side == 2u);
    if (first - second < distance + CONTACT_SLACK) {
        add_contact(verts, weights, n, distance, side);
    }
}

fn outside_body(x: vec3<f32>) -> vec3<f32> {
    if ((params.flags & 1u) == 0u) { return x; }
    let missing = params.body_radius * 0.85 - avatar_sdf(x);
    if (missing <= 0.0) { return x; }
    return x + missing * avatar_normal(x);
}

@compute @workgroup_size(64)
fn collide_clear_grid(@builtin(global_invocation_id) gid: vec3<u32>) {
    if (gid.x == 0u) { atomicStore(&contacts.count, 0u); }
    if (gid.x <= col.table_mask) { atomicStore(&grid[gid.x], NONE); }
}

@compute @workgroup_size(64)
fn collide_prepare(@builtin(global_invocation_id) gid: vec3<u32>) {
    let i = gid.x;
    if (i >= params.num_verts) { return; }
    let x = outside_body(candidate[i].xyz);
    let move_by = x - pos[i].xyz;
    candidate[i] = vec4<f32>(pos[i].xyz + move_by * min(1.0, col.max_move / max(length(move_by), 1e-9)), 0.0);
    atomicStore(&tangled[i], 0u);
    atomicStore(&allowed[i], u32(ALLOWED_ALL));
}

@compute @workgroup_size(64)
fn collide_fill_grid(@builtin(global_invocation_id) gid: vec3<u32>) {
    let f = gid.x;
    if (f >= params.num_faces) { return; }
    let t = faces[f];
    let slot = grid_slot(grid_cell((pos[t.x].xyz + pos[t.y].xyz + pos[t.z].xyz) / 3.0));
    let next = atomicExchange(&grid[slot], f);
    atomicStore(&grid[col.table_mask + 1u + f], next);
}

fn shares_weld(w: u32, t: vec3<u32>) -> bool {
    return w == weld[t.x] || w == weld[t.y] || w == weld[t.z];
}

/// Direction in which moving the edge shortens the cut line that runs into its face (third corner `opp`).
fn untangle_direction(u: vec3<f32>, v: vec3<f32>, opp: vec3<f32>, n: vec3<f32>) -> vec3<f32> {
    let along = v - u;
    var r = cross(cross(along, opp - u), n);
    let len = length(r);
    if (len < 1e-10) { return vec3<f32>(0.0); }
    r = r / len;
    // Point the cut line from the edge into the face.
    let inward = (opp - u) - along * (dot(opp - u, along) / dot(along, along));
    if (dot(r, inward) < 0.0) { r = -r; }
    let e = normalize(along);
    let en = dot(e, n);
    return r - (dot(e, r) / select(min(en, -0.1), max(en, 0.1), en >= 0.0)) * n;
}

@compute @workgroup_size(64)
fn collide_find_cuts(@builtin(global_invocation_id) gid: vec3<u32>) {
    if (gid.x >= col.num_edges) { return; }
    let edge = edges[gid.x];
    let u = pos[edge.x].xyz;
    let v = pos[edge.y].xyz;
    let centre = grid_cell(0.5 * (u + v));
    for (var k = 0; k < 27; k++) {
        let cell = centre + neighbour_cell(k);
        for (var f = atomicLoad(&grid[grid_slot(cell)]); f != NONE; f = atomicLoad(&grid[col.table_mask + 1u + f])) {
            let t = faces[f].xyz;
            let a = pos[t.x].xyz;
            let b = pos[t.y].xyz;
            let c = pos[t.z].xyz;
            if (any(grid_cell((a + b + c) / 3.0) != cell)) { continue; } // another cell with the same hash
            let nn = cross(b - a, c - a);
            let du = dot(nn, u - a);
            let dv = dot(nn, v - a);
            if (du * dv >= 0.0) { continue; }
            let s = du / (du - dv);
            let p = mix(u, v, s);
            let area = dot(nn, nn);
            let wa = dot(nn, cross(b - p, c - p)) / area;
            let wb = dot(nn, cross(c - p, a - p)) / area;
            let wc = 1.0 - wa - wb;
            if (wa < 0.0 || wb < 0.0 || wc < 0.0) { continue; }
            if (shares_weld(weld[edge.x], t) || shares_weld(weld[edge.y], t)) { continue; }

            for (var j = 0u; j < 3u; j++) { atomicStore(&tangled[t[j]], 1u); }
            atomicStore(&tangled[edge.x], 1u);
            atomicStore(&tangled[edge.y], 1u);

            let n = nn / sqrt(area);
            var g = untangle_direction(u, v, pos[edge.z].xyz, n);
            if (edge.w != NONE) { g += untangle_direction(u, v, pos[edge.w].xyz, n); }
            let len = length(g);
            if (len < 1e-4) { continue; }
            // A contact holds four corners, so only the nearer end of the edge is moved.
            g = g / len;
            let near = select(edge.y, edge.x, s < 0.5);
            let x = pos[near].xyz - (wa * a + wb * b + wc * c);
            add_contact(vec4<u32>(near, t), vec4<f32>(1.0, -wa, -wb, -wc), g, dot(g, x) + UNTANGLE_STEP, 0u);
        }
    }
}

fn is_tangled(t: vec3<u32>) -> bool {
    return (atomicLoad(&tangled[t.x]) | atomicLoad(&tangled[t.y]) | atomicLoad(&tangled[t.z])) != 0u;
}

/// Barycentric weights of the point of triangle abc closest to p (Ericson, Real-Time Collision Detection 5.1.5).
fn closest_on_triangle(p: vec3<f32>, a: vec3<f32>, b: vec3<f32>, c: vec3<f32>) -> vec3<f32> {
    let ab = b - a;
    let ac = c - a;
    let ap = p - a;
    let d1 = dot(ab, ap);
    let d2 = dot(ac, ap);
    if (d1 <= 0.0 && d2 <= 0.0) { return vec3<f32>(1.0, 0.0, 0.0); }
    let bp = p - b;
    let d3 = dot(ab, bp);
    let d4 = dot(ac, bp);
    if (d3 >= 0.0 && d4 <= d3) { return vec3<f32>(0.0, 1.0, 0.0); }
    let vc = d1 * d4 - d3 * d2;
    if (vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0) {
        let v = d1 / (d1 - d3);
        return vec3<f32>(1.0 - v, v, 0.0);
    }
    let cp = p - c;
    let d5 = dot(ab, cp);
    let d6 = dot(ac, cp);
    if (d6 >= 0.0 && d5 <= d6) { return vec3<f32>(0.0, 0.0, 1.0); }
    let vb = d5 * d2 - d1 * d6;
    if (vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0) {
        let w = d2 / (d2 - d6);
        return vec3<f32>(1.0 - w, 0.0, w);
    }
    let va = d3 * d6 - d5 * d4;
    if (va <= 0.0 && d4 >= d3 && d5 >= d6) {
        let w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
        return vec3<f32>(0.0, 1.0 - w, w);
    }
    let sum = max(va + vb + vc, 1e-20);
    return vec3<f32>(va, vb, vc) / sum;
}

@compute @workgroup_size(64)
fn collide_find_vertex_pairs(@builtin(global_invocation_id) gid: vec3<u32>) {
    let i = gid.x;
    if (i >= params.num_verts) { return; }
    let p = pos[i].xyz;
    let centre = grid_cell(p);
    let skip_tangled = atomicLoad(&tangled[i]) != 0u;
    for (var k = 0; k < 27; k++) {
        let cell = centre + neighbour_cell(k);
        for (var f = atomicLoad(&grid[grid_slot(cell)]); f != NONE; f = atomicLoad(&grid[col.table_mask + 1u + f])) {
            let t = faces[f].xyz;
            let a = pos[t.x].xyz;
            let b = pos[t.y].xyz;
            let c = pos[t.z].xyz;
            if (any(grid_cell((a + b + c) / 3.0) != cell)) { continue; }
            let w = closest_on_triangle(p, a, b, c);
            let gap = p - (w.x * a + w.y * b + w.z * c);
            if (dot(gap, gap) > col.margin * col.margin || shares_weld(weld[i], t)) { continue; }
            if (skip_tangled && is_tangled(t)) { continue; }
            add_pair(vec4<u32>(i, t), vec4<f32>(1.0, -w), gap, 1u);
        }
    }
}

/// Closest points of segments p1q1 and p2q2 as fractions along each (Ericson 5.1.9).
fn closest_on_segments(p1: vec3<f32>, q1: vec3<f32>, p2: vec3<f32>, q2: vec3<f32>) -> vec2<f32> {
    let d1 = q1 - p1;
    let d2 = q2 - p2;
    let r = p1 - p2;
    let a = max(dot(d1, d1), 1e-12);
    let e = max(dot(d2, d2), 1e-12);
    let f = dot(d2, r);
    let c = dot(d1, r);
    let b = dot(d1, d2);
    let denom = a * e - b * b;
    var s = 0.5;
    if (denom > 1e-6 * a * e) { s = clamp((b * f - c * e) / denom, 0.0, 1.0); }
    var t = (b * s + f) / e;
    if (t < 0.0) {
        t = 0.0;
        s = clamp(-c / a, 0.0, 1.0);
    } else if (t > 1.0) {
        t = 1.0;
        s = clamp((b - c) / a, 0.0, 1.0);
    }
    return vec2<f32>(s, t);
}

@compute @workgroup_size(64)
fn collide_find_edge_pairs(@builtin(global_invocation_id) gid: vec3<u32>) {
    if (gid.x >= col.num_edges) { return; }
    let edge = edges[gid.x].xy; // edge.x < edge.y
    let u = pos[edge.x].xyz;
    let v = pos[edge.y].xyz;
    let mid = 0.5 * (u + v);
    let half_len = 0.5 * length(v - u);
    let centre = grid_cell(mid);
    let wu = weld[edge.x];
    let wv = weld[edge.y];
    let skip_tangled = (atomicLoad(&tangled[edge.x]) | atomicLoad(&tangled[edge.y])) != 0u;
    for (var k = 0; k < 27; k++) {
        let cell = centre + neighbour_cell(k);
        for (var f = atomicLoad(&grid[grid_slot(cell)]); f != NONE; f = atomicLoad(&grid[col.table_mask + 1u + f])) {
            let t = faces[f];
            var x = array<vec3<f32>, 3>(pos[t.x].xyz, pos[t.y].xyz, pos[t.z].xyz);
            if (any(grid_cell((x[0] + x[1] + x[2]) / 3.0) != cell)) { continue; }
            for (var j = 0u; j < 3u; j++) {
                if ((t.w & (1u << j)) == 0u) { continue; } // the triangle next to it brings this edge
                let j1 = (j + 1u) % 3u;
                let g = vec2<u32>(t[j], t[j1]);
                // Each pair is met from both sides; keep one.
                let lo = min(g.x, g.y);
                if (lo < edge.x || (lo == edge.x && max(g.x, g.y) <= edge.y)) { continue; }
                let reach = half_len + 0.5 * length(x[j1] - x[j]) + col.margin;
                let apart = 0.5 * (x[j] + x[j1]) - mid;
                if (dot(apart, apart) > reach * reach) { continue; }
                let st = closest_on_segments(u, v, x[j], x[j1]);
                let gap = mix(u, v, st.x) - mix(x[j], x[j1], st.y);
                if (dot(gap, gap) > col.margin * col.margin) { continue; }
                let wa = weld[g.x];
                let wb = weld[g.y];
                if (wu == wa || wu == wb || wv == wa || wv == wb) { continue; }
                if (skip_tangled && is_tangled(t.xyz)) { continue; }
                add_pair(vec4<u32>(edge, g), vec4<f32>(1.0 - st.x, st.x, st.y - 1.0, -st.y), gap, 2u);
            }
        }
    }
}

@compute @workgroup_size(64)
fn collide_solve(@builtin(global_invocation_id) gid: vec3<u32>) {
    if (gid.x >= min(atomicLoad(&contacts.count), col.max_contacts)) { return; }
    let c = contacts.items[gid.x];
    let missing = c.distance - dot(c.normal, weighted(c.verts, c.weights));
    if (missing <= 0.0) { return; }

    var inv_mass = vec4<f32>(0.0);
    var slide = vec3<f32>(0.0);
    for (var k = 0u; k < 4u; k++) {
        let i = c.verts[k];
        inv_mass[k] = select(1.0 / max(vertex_mass[i], 1e-7), 0.0, pin_targets[i].w > 0.5);
        slide += c.weights[k] * (candidate[i].xyz - pos[i].xyz);
    }
    let total = dot(c.weights * c.weights, inv_mass);
    if (total <= 0.0) { return; }

    var push = missing * c.normal;
    slide -= dot(slide, c.normal) * c.normal;
    let slide_len = length(slide);
    if (slide_len > 1e-9) {
        push -= slide * min(1.0, col.friction * missing / slide_len);
    }
    for (var k = 0u; k < 4u; k++) {
        if (c.weights[k] == 0.0) { continue; }
        let i = c.verts[k] * 4u;
        let d = vec3<i32>(round(push * (c.weights[k] * inv_mass[k] / total) * SHIFT_SCALE));
        atomicAdd(&shift[i], d.x);
        atomicAdd(&shift[i + 1u], d.y);
        atomicAdd(&shift[i + 2u], d.z);
        atomicAdd(&shift[i + 3u], 1);
    }
}

/// Keeps the middle of triangles and of their edges out of the body. The corners alone would let narrow parts through.
@compute @workgroup_size(64)
fn collide_faces_with_body(@builtin(global_invocation_id) gid: vec3<u32>) {
    if (gid.x >= params.num_faces || (params.flags & 1u) == 0u) { return; }
    let t = faces[gid.x];
    let x = array<vec3<f32>, 3>(candidate[t.x].xyz, candidate[t.y].xyz, candidate[t.z].xyz);
    for (var s = 0u; s < 4u; s++) {
        // The middle of the triangle, then of the edge across from each corner.
        var on = vec3<f32>(1.0);
        if (s > 0u) { on[s - 1u] = 0.0; }
        let p = (x[0] * on.x + x[1] * on.y + x[2] * on.z) / dot(on, on);
        let missing = params.body_radius * FACE_CLEARANCE - avatar_sdf(p);
        if (missing <= 0.0) { continue; }
        let d = vec3<i32>(round(missing * avatar_normal(p) * SHIFT_SCALE));
        for (var k = 0u; k < 3u; k++) {
            if (on[k] == 0.0 || pin_targets[t[k]].w > 0.5) { continue; }
            let i = t[k] * 4u;
            atomicAdd(&shift[i], d.x);
            atomicAdd(&shift[i + 1u], d.y);
            atomicAdd(&shift[i + 2u], d.z);
            atomicAdd(&shift[i + 3u], 1);
        }
    }
}

@compute @workgroup_size(64)
fn collide_apply(@builtin(global_invocation_id) gid: vec3<u32>) {
    let i = gid.x;
    if (i >= params.num_verts) { return; }
    let base = i * 4u;
    let count = atomicExchange(&shift[base + 3u], 0);
    if (count == 0) { return; }
    let sum = vec3<f32>(
        f32(atomicExchange(&shift[base], 0)),
        f32(atomicExchange(&shift[base + 1u], 0)),
        f32(atomicExchange(&shift[base + 2u], 0)),
    ) / SHIFT_SCALE;
    // Keeping the inner layer out of the body pushes the outer one outwards.
    candidate[i] = vec4<f32>(outside_body(candidate[i].xyz + sum / f32(count)), 0.0);
}

/// Splits the gap of a pair between its two sides; nobody may move further than their part of it.
@compute @workgroup_size(64)
fn collide_limit(@builtin(global_invocation_id) gid: vec3<u32>) {
    if (gid.x >= min(atomicLoad(&contacts.count), col.max_contacts)) { return; }
    let c = contacts.items[gid.x];
    if (c.side == 0u) { return; }
    var start: vec4<f32>;    // height above a point on the first side
    var approach: vec4<f32>; // movement towards the other side
    var gap = vec2<f32>(1e9); // nearest start on each side, measured from that point
    var end = vec2<f32>(1e9);
    let origin = pos[c.verts.x].xyz;
    for (var k = 0u; k < 4u; k++) {
        let s = select(1u, 0u, k < c.side);
        let towards = select(c.normal, -c.normal, s == 0u);
        let p = pos[c.verts[k]].xyz;
        start[k] = -dot(towards, p - origin);
        approach[k] = dot(towards, candidate[c.verts[k]].xyz - p);
        gap[s] = min(gap[s], start[k]);
        end[s] = min(end[s], start[k] - approach[k]);
    }
    let wanted = max(gap - end, vec2<f32>(0.0));
    let room = 0.9 * max(gap.x + gap.y - MIN_GAP, 0.0);
    let total = wanted.x + wanted.y;
    if (total <= room) { return; }
    let part = wanted * (room / total);
    for (var k = 0u; k < 4u; k++) {
        if (approach[k] <= 0.0) { continue; }
        let s = select(1u, 0u, k < c.side);
        let keep = clamp((start[k] - gap[s] + part[s]) / approach[k], 0.0, 1.0);
        atomicMin(&allowed[c.verts[k]], u32(keep * ALLOWED_ALL));
    }
}

@compute @workgroup_size(64)
fn collide_shorten(@builtin(global_invocation_id) gid: vec3<u32>) {
    let i = gid.x;
    if (i >= params.num_verts) { return; }
    let keep = f32(atomicLoad(&allowed[i])) / ALLOWED_ALL;
    candidate[i] = vec4<f32>(mix(pos[i].xyz, candidate[i].xyz, keep), 0.0);
}
