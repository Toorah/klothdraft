// Changed from upstream Atelier 3D: seam line pass; buttons, zippers, knots and pins; sharp folds are shaded with the normal of the face; tight and loose areas in the colours of the legend; wind arrows on the floor; weaves, roughness, see-through fabrics, darker folds and the thickness of the fabric.
// Atelier 3D — Studio PBR: Smooth-Shaded Cloth + Tight and Loose Areas
// + GPU Linear-Blend-Skinned MakeHuman Avatar (soft shadowed studio lighting)

struct CameraUniforms {
    view_proj: mat4x4<f32>,
    eye_pos: vec4<f32>,
    color: vec4<f32>,       // rgb = figure baseColor, w = 1: show tight and loose areas
    fit_colors: array<vec4<f32>, 5>, // from loose to tight
    wind: vec4<f32>,        // xy = which way it blows along x and z, w = 1: show it on the floor
};

struct StudioUniforms {
    light_view_proj: mat4x4<f32>,
    bg_top: vec4<f32>,       // rgb, w = exposure
    bg_bottom: vec4<f32>,    // rgb, w = floor_y
    key_dir: vec4<f32>,      // xyz unit toward light, w = shadow_strength
    key_color: vec4<f32>,    // rgb
    fill_dir: vec4<f32>,     // xyz unit toward light
    fill_color: vec4<f32>,   // rgb
    rim_dir: vec4<f32>,      // xyz unit toward light
    rim_color: vec4<f32>,    // rgb
    hemi_sky: vec4<f32>,     // rgb
    hemi_ground: vec4<f32>,  // rgb
    floor_color: vec4<f32>,  // rgb, w = floor_roughness
    figure_mat: vec4<f32>,   // x = roughness, y = subsurface, z = clearcoat, w = 0
};

@group(0) @binding(0) var<uniform> cam: CameraUniforms;
@group(0) @binding(1) var<uniform> studio: StudioUniforms;
@group(0) @binding(2) var shadow_map: texture_depth_2d;
@group(0) @binding(3) var shadow_sampler: sampler_comparison;
@group(0) @binding(4) var<storage, read> positions: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read> uvs: array<vec2<f32>>;
@group(0) @binding(6) var<storage, read> vert_colors: array<vec4<f32>>; // (r, g, b, packed Surface, see fabric/surface.ts)
@group(0) @binding(7) var<storage, read> vert_normals: array<vec4<f32>>; // (nx, ny, nz, longer than 1 in hollows and shorter on ridges; fit from -1, loose, to 1, tight)

// Skeletal skinning matrices (24 bones, column-major mat4x4) for the avatar pipeline
@group(1) @binding(0) var<storage, read> bone_mats: array<mat4x4<f32>>;

const PI: f32 = 3.14159265359;

// ---------------------------------------------------------------------------
// Shared shading helpers
// ---------------------------------------------------------------------------

fn aces_filmic(x: vec3<f32>) -> vec3<f32> {
    // Narkowicz ACES fit.
    let a: f32 = 2.51;
    let b: f32 = 0.03;
    let c: f32 = 2.43;
    let d: f32 = 0.59;
    let e: f32 = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn tonemap_gamma(x: vec3<f32>, exposure: f32) -> vec3<f32> {
    let mapped = aces_filmic(max(x, vec3<f32>(0.0)) * max(exposure, 0.0));
    return pow(mapped, vec3<f32>(1.0 / 2.2));
}

fn fresnel_schlick(cos_theta: f32, f0: f32) -> f32 {
    return f0 + (1.0 - f0) * pow(clamp(1.0 - cos_theta, 0.0, 1.0), 5.0);
}

fn distribution_ggx(n_dot_h: f32, alpha: f32) -> f32 {
    let a2 = alpha * alpha;
    let d = n_dot_h * n_dot_h * (a2 - 1.0) + 1.0;
    return a2 / max(PI * d * d, 1e-7);
}

fn visibility_smith(n_dot_l: f32, n_dot_v: f32, alpha: f32) -> f32 {
    let k = alpha * 0.5;
    let gl = n_dot_l / max(n_dot_l * (1.0 - k) + k, 1e-6);
    let gv = n_dot_v / max(n_dot_v * (1.0 - k) + k, 1e-6);
    return (gl * gv) / max(4.0 * n_dot_l * n_dot_v, 1e-5);
}

// Charlie distribution: the classic velvety cloth sheen lobe.
fn distribution_charlie(n_dot_h: f32, roughness: f32) -> f32 {
    let inv_r = 1.0 / max(roughness * roughness, 0.005);
    let cos2 = n_dot_h * n_dot_h;
    return (2.0 + inv_r) * pow(max(1.0 - cos2, 0.0), inv_r * 0.5) / (2.0 * PI);
}

fn visibility_charlie(n_dot_l: f32, n_dot_v: f32, n_dot_lv: f32) -> f32 {
    return 1.0 / max(4.0 * (n_dot_l + n_dot_v - n_dot_l * n_dot_v), 1e-4);
}

// fit: -1 loose, 0 close, 1 tight.
fn fit_color(fit: f32) -> vec3<f32> {
    let at = clamp(fit * 2.0 + 2.0, 0.0, 4.0);
    let i = min(u32(at), 3u);
    return mix(cam.fit_colors[i].rgb, cam.fit_colors[i + 1u].rgb, at - f32(i));
}

// 3x3 PCF soft shadow lookup. textureSampleCompare is always issued (never
// inside a divergent branch) so WebGPU validation passes on Dawn and WebKit.
fn sample_shadow(world_pos: vec3<f32>, world_norm: vec3<f32>) -> f32 {
    let biased_pos = world_pos + world_norm * 0.004;
    let lp = studio.light_view_proj * vec4<f32>(biased_pos, 1.0);
    let ndc = lp.xyz / lp.w;
    let uv = ndc.xy * vec2<f32>(0.5, -0.5) + 0.5;
    let ref_depth = ndc.z - 0.0018;

    let dims = max(vec2<f32>(textureDimensions(shadow_map)), vec2<f32>(1.0));
    let texel = vec2<f32>(1.0) / dims;

    var sum: f32 = 0.0;
    for (var y: i32 = -1; y <= 1; y = y + 1) {
        for (var x: i32 = -1; x <= 1; x = x + 1) {
            let offset = vec2<f32>(f32(x), f32(y)) * texel;
            sum = sum + textureSampleCompare(shadow_map, shadow_sampler, uv + offset, ref_depth);
        }
    }
    let pcf = sum * (1.0 / 9.0);

    let inside = all(uv >= vec2<f32>(0.0)) && all(uv <= vec2<f32>(1.0));
    return select(1.0, pcf, inside);
}

// ---------------------------------------------------------------------------
// Backdrop: full-screen gradient + soft radial studio spotlight
// ---------------------------------------------------------------------------

struct BackdropOut {
    @builtin(position) clip_pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn backdrop_vs(@builtin(vertex_index) vid: u32) -> BackdropOut {
    var out: BackdropOut;
    var p = vec2<f32>(-1.0, -1.0);
    if (vid == 1u) {
        p = vec2<f32>(3.0, -1.0);
    } else if (vid == 2u) {
        p = vec2<f32>(-1.0, 3.0);
    }
    out.clip_pos = vec4<f32>(p, 0.0, 1.0);
    out.uv = p * 0.5 + 0.5;
    return out;
}

@fragment
fn backdrop_fs(in: BackdropOut) -> @location(0) vec4<f32> {
    let t = smoothstep(0.0, 1.0, in.uv.y);
    var col = mix(studio.bg_bottom.rgb, studio.bg_top.rgb, t);

    // Soft radial key-light pool high in the frame.
    let center = vec2<f32>(0.5, 0.62);
    let d = length((in.uv - center) * vec2<f32>(1.0, 1.25));
    let spot = 1.0 - smoothstep(0.0, 0.85, d);
    let vignette = 1.0 - 0.45 * smoothstep(0.55, 1.30, d);

    col = col * vignette + col * spot * 0.35;
    col = tonemap_gamma(col, studio.bg_top.w);
    return vec4<f32>(col, 1.0);
}

// ---------------------------------------------------------------------------
// Studio floor: shadowed, contact-AO grounded, alpha-faded into backdrop
// ---------------------------------------------------------------------------

struct FloorOut {
    @builtin(position) clip_pos: vec4<f32>,
    @location(0) world_pos: vec3<f32>,
};

@vertex
fn floor_vs(@builtin(vertex_index) vid: u32) -> FloorOut {
    var out: FloorOut;
    // Two triangles winding CCW when viewed from above (+Y, camera side).
    var corners = array<vec2<f32>, 6>(
        vec2<f32>(-4.5, -4.5),
        vec2<f32>(-4.5,  4.5),
        vec2<f32>( 4.5, -4.5),
        vec2<f32>(-4.5,  4.5),
        vec2<f32>( 4.5,  4.5),
        vec2<f32>( 4.5, -4.5),
    );
    let xz = corners[vid];
    let wp = vec3<f32>(xz.x, studio.bg_bottom.w, xz.y);
    out.world_pos = wp;
    out.clip_pos = cam.view_proj * vec4<f32>(wp, 1.0);
    return out;
}

/// Distance (m) to an arrow on the floor, negative inside. There is one on either side of the body, so that one is in view from anywhere.
fn wind_arrow(p: vec2<f32>) -> f32 {
    let along = dot(p, cam.wind.xy);
    let side = abs(dot(p, vec2<f32>(-cam.wind.y, cam.wind.x)));
    let x = along - select(-0.45, 0.45, along > 0.0); // 0.4 m long
    let shaft = max(max(-0.2 - x, x - 0.03), side - 0.03);
    let head = max(0.02 - x, 0.8 * side + 0.6 * (x - 0.2));
    return min(shaft, head);
}

@fragment
fn floor_fs(in: FloorOut) -> @location(0) vec4<f32> {
    let n = vec3<f32>(0.0, 1.0, 0.0);
    let v = normalize(cam.eye_pos.xyz - in.world_pos);
    let key = normalize(studio.key_dir.xyz);
    let fill = normalize(studio.fill_dir.xyz);
    let r = length(in.world_pos.xz);

    let shadow = sample_shadow(in.world_pos, n);
    let sh = mix(1.0, shadow, clamp(studio.key_dir.w, 0.0, 1.0));

    let hemi = mix(studio.hemi_ground.rgb, studio.hemi_sky.rgb, 0.5);
    let ndl = max(dot(n, key), 0.0);
    let fill_ndl = max(dot(n, fill), 0.0);

    // Soft contact occlusion beneath the avatar's feet.
    let contact = smoothstep(0.18, 1.15, r);
    let ao = mix(0.28, 1.0, contact);

    let albedo = studio.floor_color.rgb;
    let rough = clamp(studio.floor_color.w, 0.04, 1.0);
    let h = normalize(key + v);
    let gloss = pow(max(dot(n, h), 0.0), mix(96.0, 8.0, rough)) * (1.0 - rough) * 0.30 * sh;

    var col = albedo * (hemi + studio.key_color.rgb * ndl * sh + studio.fill_color.rgb * fill_ndl * 0.35) * ao;
    col = col + studio.key_color.rgb * gloss * mix(0.4, 1.0, contact);
    col = tonemap_gamma(col, studio.bg_top.w);

    let alpha = 1.0 - smoothstep(1.2, 4.2, r);

    // White with a dark outline, which shows on every floor.
    let arrow = wind_arrow(in.world_pos.xz);
    let blur = max(fwidth(arrow), 1e-5);
    let inside = 1.0 - smoothstep(-blur, blur, arrow);
    let outline = 1.0 - smoothstep(-blur, blur, arrow - 0.012);
    if (cam.wind.w > 0.0) {
        col = mix(mix(col, vec3<f32>(0.1), outline), vec3<f32>(1.0), inside);
        return vec4<f32>(col, max(alpha, outline));
    }
    return vec4<f32>(col, alpha);
}

// ---------------------------------------------------------------------------
// Shadow-map vertex passes
// ---------------------------------------------------------------------------

@vertex
fn shadow_cloth_vs(@builtin(vertex_index) vid: u32) -> @builtin(position) vec4<f32> {
    return studio.light_view_proj * vec4<f32>(positions[vid].xyz, 1.0);
}

// ---------------------------------------------------------------------------
// Weaves
// ---------------------------------------------------------------------------

// WEAVES in fabric/surface.ts.
const SMOOTH: u32 = 0u;
const PLAIN: u32 = 1u;
const SLUB: u32 = 2u;
const TWILL: u32 = 3u;
const SATIN: u32 = 4u;
const KNIT: u32 = 5u;
const CREPE: u32 = 6u;
const SHEER: u32 = 7u;

/// Threads are drawn this much wider than they are. At true size they would only show closer than the view goes.
const THREAD_ENLARGED: f32 = 3.0;

struct Surface {
    weave: u32,
    sheen: f32,
    roughness: f32,
    threads: f32, // drawn per cm
};

fn unpack_surface(packed: f32) -> Surface {
    let bits = u32(packed + 0.5);
    return Surface(
        bits & 7u,
        f32((bits >> 3u) & 127u) / 127.0,
        f32((bits >> 10u) & 127u) / 127.0,
        max(f32((bits >> 17u) & 63u), 1.0) / THREAD_ENLARGED,
    );
}

fn hash(p: vec2<f32>) -> f32 {
    var q = fract(vec3<f32>(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}

/// Smooth noise from -1 to 1 with one bump per unit.
fn noise(p: vec2<f32>) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    let low = mix(hash(i), hash(i + vec2<f32>(1.0, 0.0)), u.x);
    let high = mix(hash(i + vec2<f32>(0.0, 1.0)), hash(i + vec2<f32>(1.0, 1.0)), u.x);
    return mix(low, high, u.y) * 2.0 - 1.0;
}

/// 1 for a pattern that repeats `per_cm` times and is large enough to see, 0 for one that would only flicker.
fn visible(per_cm: f32, cm_per_px: f32) -> f32 {
    return 1.0 - smoothstep(0.15, 0.45, per_cm * cm_per_px);
}

/// The threads at a place on the fabric (cm, y along the grain): x, y = how the surface leans that way, z = lighter or darker, w = share of undyed thread.
fn weave_at(s: Surface, at: vec2<f32>, cm_per_px: f32) -> vec4<f32> {
    let turn = at * s.threads * PI;
    let fine = visible(s.threads, cm_per_px);
    switch s.weave {
        case PLAIN, SLUB, SHEER: {
            let c = cos(turn);
            let n = sin(turn);
            var out = vec4<f32>(vec2<f32>(c.x * n.y, n.x * c.y) * 0.18, abs(n.x * n.y) * 0.16 - 0.065, 0.0) * fine;
            if (s.weave == SLUB) {
                // Threads that are thicker in places, both ways.
                let across = noise(vec2<f32>(at.x * 0.7, at.y * 7.0));
                let along = noise(vec2<f32>(at.x * 7.0 + 40.0, at.y * 0.7));
                let thick = visible(7.0, cm_per_px);
                out += vec4<f32>(along * 0.10, across * 0.10, (across * abs(across) + along * abs(along)) * 0.30, 0.0) * thick;
                out.z += noise(at * vec2<f32>(0.5, 2.5)) * 0.05;
            }
            return out;
        }
        case TWILL: {
            // Steep diagonal ribs, with some of the undyed cross threads between them, and uneven warp threads.
            let steep = vec2<f32>(0.87, -0.5);
            let rib = dot(at, steep) * s.threads * PI * 1.3;
            let streak = noise(vec2<f32>(at.x * 9.0, at.y * 0.35)) * visible(9.0, cm_per_px);
            let gap = max(-sin(rib), 0.0) * fine;
            return vec4<f32>(steep * cos(rib) * 0.30 * fine, streak * 0.16, 0.012 * (1.0 - fine) + gap * (0.06 + 0.04 * streak));
        }
        case KNIT: {
            // Columns of stitches shaped like a V.
            let column = fract(at.x * s.threads * 0.7) - 0.5;
            let stitch = (at.y * s.threads * 0.9 - abs(column) * 1.1) * 2.0 * PI;
            let groove = abs(abs(column) * 2.0 - 0.5) * 2.0;
            return vec4<f32>(sign(column) * (0.5 - abs(column) * 2.0) * 0.5, cos(stitch) * 0.22, 0.05 - 0.16 * groove * groove + 0.06 * sin(stitch), 0.0) * fine;
        }
        case CREPE: {
            // Pebbles: how the surface leans is the difference between two places beside each other.
            let p = at * s.threads * 1.2;
            let here = noise(p);
            let lean = vec2<f32>(noise(p + vec2<f32>(0.35, 0.0)) - here, noise(p + vec2<f32>(0.0, 0.35)) - here);
            return vec4<f32>(lean * 0.55, here * 0.10, 0.0) * visible(s.threads * 0.8, cm_per_px);
        }
        case SATIN: {
            return vec4<f32>(noise(vec2<f32>(at.x * 12.0, at.y * 0.8)) * 0.03 * visible(12.0, cm_per_px), 0.0, 0.0, 0.0);
        }
        default: {
            return vec4<f32>(0.0);
        }
    }
}

// ---------------------------------------------------------------------------
// Cloth main pass
// ---------------------------------------------------------------------------

// Centroid: at the outline the middle of a pixel can lie outside the triangle, where the normal would point away.
// Not for the first two, whose differences between pixels are used.
struct ClothVSOut {
    @builtin(position) clip_pos: vec4<f32>,
    @location(0) world_pos: vec3<f32>,
    @location(1) uv: vec2<f32>,
    @location(2) @interpolate(perspective, centroid) color: vec3<f32>,
    @location(3) @interpolate(perspective, centroid) world_norm: vec3<f32>,
    @location(4) @interpolate(perspective, centroid) fit: f32,
    @location(5) @interpolate(perspective, centroid) hollow: f32, // seen from the front: up to 1 in a fold, down to -1 on a ridge
    @location(6) @interpolate(flat) surface: f32,
};

fn cloth_corner(vid: u32) -> ClothVSOut {
    var out: ClothVSOut;
    let p = positions[vid].xyz;
    let ns = vert_normals[vid];
    let look = vert_colors[vid];
    let len = length(ns.xyz);
    out.world_pos = p;
    out.uv = uvs[vid];
    out.color = look.rgb;
    out.surface = look.w;
    out.world_norm = ns.xyz / max(len, 1e-6);
    out.hollow = (len - 1.0) * 2.0;
    out.fit = ns.w;
    out.clip_pos = cam.view_proj * vec4<f32>(p, 1.0);
    return out;
}

@vertex
fn cloth_vs(@builtin(vertex_index) vid: u32) -> ClothVSOut {
    return cloth_corner(vid);
}

/// Along an open edge, a strip from the front of the cloth to behind it, which shows how thick the fabric is.
/// Along a sewn edge, where the width is negative, a strip that carries on the cloth to cover the gap in the seam.
@vertex
fn edge_strip_vs(
    @builtin(vertex_index) vid: u32,
    @location(0) ends: vec2<u32>,
    @location(1) width: f32,
) -> ClothVSOut {
    var out = cloth_corner(select(ends.x, ends.y, vid >= 2u));
    let n = out.world_norm;
    let along = positions[ends.y].xyz - positions[ends.x].xyz;
    let outward = cross(along, n);
    let outward_n = outward / max(length(outward), 1e-9);
    let far_side = f32(vid & 1u);
    if (width > 0.0) {
        out.world_pos -= n * width * far_side;
        out.world_norm = outward_n;
        out.hollow = 0.0;
    } else {
        out.world_pos += outward_n * -width * far_side - n * 0.0004; // just below the other piece
    }
    out.clip_pos = cam.view_proj * vec4<f32>(out.world_pos, 1.0);
    return out;
}

/// A round tube along the middle of a narrow strip of cloth, from the second to the third of four places along it.
/// `radius` is that of the cord. The first and last ring close the ends; between two stretches they are inside the cord.
@vertex
fn cord_vs(
    @builtin(vertex_index) vid: u32,
    @location(0) first: vec4<u32>,
    @location(1) second: vec4<u32>,
    @location(2) radius: f32,
) -> ClothVSOut {
    var ats = array<vec2<u32>, 6>(vec2(0u, 0u), vec2(1u, 0u), vec2(0u, 1u), vec2(0u, 1u), vec2(1u, 0u), vec2(1u, 1u));
    let at = ats[vid % 6u];
    let band = vid / 48u;
    let ring = band + at.x;
    let t = clamp((f32(ring) - 1.0) * 0.25, 0.0, 1.0);

    // A smooth curve through the middles.
    let p0 = (positions[first.x].xyz + positions[first.y].xyz) * 0.5;
    let p1 = (positions[first.z].xyz + positions[first.w].xyz) * 0.5;
    let p2 = (positions[second.x].xyz + positions[second.y].xyz) * 0.5;
    let p3 = (positions[second.z].xyz + positions[second.w].xyz) * 0.5;
    let start = (p2 - p0) * 0.5;
    let end = (p3 - p1) * 0.5;
    let bend = 3.0 * (p2 - p1) - 2.0 * start - end;
    let close = start + end - 2.0 * (p2 - p1);
    let middle = p1 + t * (start + t * (bend + t * close));
    let along = cord_dir(start + t * (2.0 * bend + t * 3.0 * close), p2 - p1);

    // The sides follow those of the strip. A turn by one of the 8 sides looks the same, so only the rest is twisted.
    let from_side = cord_side(positions[first.w].xyz - positions[first.z].xyz, cord_dir(start, p2 - p1));
    let to_dir = cord_dir(end, p2 - p1);
    let to_side = cord_side(positions[second.y].xyz - positions[second.x].xyz, to_dir);
    let carried = cord_side(from_side, to_dir);
    let turn = atan2(dot(cross(carried, to_side), to_dir), dot(carried, to_side));
    let eighth = 0.78539816;
    let angle = (f32((vid / 6u) % 8u + at.y) * eighth) + (turn - round(turn / eighth) * eighth) * t;
    let side = cord_side(from_side, along);
    let out_n = side * cos(angle) + cross(along, side) * sin(angle);

    var out = cloth_corner(select(first.z, second.x, t > 0.5));
    let is_end = ring == 0u || ring == 6u;
    out.world_pos = middle + out_n * select(radius, 0.0, is_end);
    out.world_norm = select(select(out_n, along, band == 5u), -along, band == 0u);
    out.uv = mix(uvs[first.z], uvs[second.x], t) + vec2<f32>(angle * radius * 100.0, 0.0);
    out.hollow = 0.0;
    out.fit = mix(vert_normals[first.z].w, vert_normals[second.x].w, t);
    out.clip_pos = cam.view_proj * vec4<f32>(out.world_pos, 1.0);
    return out;
}

/// `d` as a unit vector, or `other` if `d` has no length.
fn cord_dir(d: vec3<f32>, other: vec3<f32>) -> vec3<f32> {
    let v = select(other, d, dot(d, d) > 1e-10);
    return v / max(length(v), 1e-9);
}

/// `side` made square to `along`, or any such direction if they are the same.
fn cord_side(side: vec3<f32>, along: vec3<f32>) -> vec3<f32> {
    let flat = side - along * dot(side, along);
    let any = cross(along, select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 0.0), abs(along.y) > 0.9));
    return cord_dir(select(any, flat, dot(flat, flat) > 1e-10), any);
}

/// `is_edge`: the strip along an edge, which is too narrow for anything that compares neighbouring pixels.
fn shade_cloth(in: ClothVSOut, front_facing: bool, is_edge: bool) -> vec3<f32> {
    let nl = length(in.world_norm);
    let safe_n = select(vec3<f32>(0.0, 0.0, 1.0), in.world_norm / max(nl, 1e-6), nl > 1e-6);

    let pos_x = dpdx(in.world_pos);
    let pos_y = dpdy(in.world_pos);
    let uv_x = dpdx(in.uv);
    let uv_y = dpdy(in.uv);
    let across = cross(pos_x, pos_y);
    let face = across / max(length(across), 1e-20);
    // Sample shadows before any non-uniform control flow (front_facing branch).
    let shadow = sample_shadow(in.world_pos, safe_n);
    let sh = mix(1.0, shadow, clamp(studio.key_dir.w, 0.0, 1.0));

    let v = normalize(cam.eye_pos.xyz - in.world_pos);
    // At the outline, single samples of the far side come through. They count as the front, or it gets a dark dotted line.
    let is_outline = !front_facing && dot(safe_n, v) > -0.12;
    let is_front = front_facing || is_outline || is_edge;
    var n = safe_n;
    var hollow = in.hollow;
    if (!is_front || (is_edge && dot(n, v) < 0.0)) {
        n = -n;
        hollow = -hollow;
    }

    // At a sharp fold the smooth normal is halfway between the two sides, so use that of the face there.
    let face_n = select(-face, face, dot(face, v) >= 0.0);
    n = select(normalize(mix(face_n, n, smoothstep(0.4, 0.8, dot(n, face_n)))), n, is_edge || is_outline);
    let key = normalize(studio.key_dir.xyz);
    let fill = normalize(studio.fill_dir.xyz);
    let rim = normalize(studio.rim_dir.xyz);

    if (cam.color.w > 0.5) {
        // Shaded only a little and not tone mapped, so that the colours stay those of the legend.
        let light = 0.45 * max(dot(n, key), 0.0) * sh + 0.35 * max(dot(n, v), 0.0) + 0.2 * (n.y * 0.5 + 0.5);
        return fit_color(in.fit) * mix(0.55, 1.0, smoothstep(0.0, 0.75, light));
    }

    // Which way the threads run in 3D.
    let s = unpack_surface(in.surface);
    let turned = select(-1.0, 1.0, uv_x.x * uv_y.y - uv_y.x * uv_x.y >= 0.0);
    let weft_raw = (pos_x * uv_y.y - pos_y * uv_x.y) * turned;
    let weft_flat = weft_raw - n * dot(n, weft_raw);
    let has_weft = dot(weft_flat, weft_flat) > 1e-20;
    let weft = select(normalize(cross(n, vec3<f32>(0.31, 0.89, 0.33))), weft_flat / max(length(weft_flat), 1e-10), has_weft);
    let warp_raw = (pos_y * uv_x.x - pos_x * uv_y.x) * turned;
    let warp_side = cross(n, weft);
    let warp = select(-warp_side, warp_side, dot(warp_side, warp_raw) >= 0.0);

    let threads = weave_at(s, in.uv, select(max(length(uv_x), length(uv_y)), 1.0, is_edge));
    let n_bump = normalize(n - weft * threads.x - warp * threads.y);

    let dyed = pow(max(in.color, vec3<f32>(0.0)), vec3<f32>(2.2));
    let base = mix(dyed, vec3<f32>(0.62, 0.60, 0.55), threads.w) * (1.0 + threads.z) * select(0.80, 1.0, is_front);

    // Light from all around reaches less far into folds and inside the garment.
    let open = (1.0 - 0.62 * max(hollow, 0.0) + 0.12 * max(-hollow, 0.0)) * select(0.62, 1.0, is_front);
    let hemi = mix(studio.hemi_ground.rgb, studio.hemi_sky.rgb, n_bump.y * 0.5 + 0.5) * open;

    // GGX key specular.
    let n_dot_v = max(dot(n_bump, v), 1e-4);
    let h = normalize(key + v);
    let n_dot_h = max(dot(n_bump, h), 0.0);
    let v_dot_h = max(dot(v, h), 0.0);
    let ndl = max(dot(n_bump, key), 0.0);
    let alpha_g = max(s.roughness * s.roughness, 0.03);
    var d_ggx = distribution_ggx(n_dot_h, alpha_g);
    if (s.weave == SATIN) {
        // The long threads on top spread the shine across them.
        let along_a = alpha_g * 1.6;
        let across_a = alpha_g * 3.2;
        let hv = vec3<f32>(dot(h, warp) / along_a, dot(h, weft) / across_a, n_dot_h);
        let d = dot(hv, hv);
        d_ggx = 1.0 / max(PI * along_a * across_a * d * d, 1e-7);
    }
    let vis = visibility_smith(ndl, n_dot_v, alpha_g);
    let f = fresnel_schlick(v_dot_h, select(0.04, 0.10, s.weave == SATIN));
    let spec = d_ggx * vis * f * ndl * sh;
    let kd = 1.0 - f;

    // Charlie velvet sheen, strongest at grazing angles.
    let charlie = distribution_charlie(n_dot_h, mix(0.55, 0.30, s.sheen));
    let charlie_vis = visibility_charlie(ndl, n_dot_v, v_dot_h);
    let sheen_lobe = charlie * charlie_vis * ndl * s.sheen * sh;
    let sheen_color = mix(vec3<f32>(1.0), base, 0.55);
    let sheen_grazing = pow(1.0 - n_dot_v, 4.0) * s.sheen * 0.35;
    // Loose fibres catch light at the outline of knits and wool.
    let fuzz = pow(1.0 - n_dot_v, 3.0) * select(0.0, 0.30, s.weave == KNIT || s.weave == CREPE);

    let fill_ndl = max(dot(n_bump, fill), 0.0) * open;
    let rim_ndl = max(dot(n_bump, rim), 0.0) * open;

    // Subtle translucent backlight (thin fabric glow when backlit).
    let back_ndl = max(dot(-n_bump, key), 0.0);
    let trans = back_ndl * pow(max(dot(v, -key), 0.0), 2.0) * 0.30;

    var col = base * 0.55 * (
        hemi * 0.85 * kd
        + studio.key_color.rgb * ndl * kd * sh * mix(1.0, open, 0.35)
        + studio.fill_color.rgb * fill_ndl * kd * 0.38
        + studio.rim_color.rgb * rim_ndl * 0.22
    );
    col = col + sheen_color * studio.key_color.rgb * sheen_lobe * 0.9;
    col = col + sheen_color * hemi * sheen_grazing;
    col = col + mix(base, vec3<f32>(0.5), 0.35) * hemi * fuzz;
    col = col + base * studio.key_color.rgb * trans;
    col = col + studio.key_color.rgb * spec;
    col = col + studio.rim_color.rgb * f * s.sheen * 0.25 * open;

    return tonemap_gamma(col, studio.bg_top.w);
}

@fragment
fn cloth_fs(in: ClothVSOut, @builtin(front_facing) is_front: bool) -> @location(0) vec4<f32> {
    return vec4<f32>(shade_cloth(in, is_front, false), 1.0);
}

@fragment
fn edge_strip_fs(in: ClothVSOut) -> @location(0) vec4<f32> {
    return vec4<f32>(shade_cloth(in, true, true), 1.0);
}

struct SheerOut {
    @location(0) color: vec4<f32>,
    @builtin(sample_mask) samples: u32,
};

/// See-through fabrics leave out some of the four samples of a pixel, so that layers need no sorting.
@fragment
fn cloth_sheer_fs(in: ClothVSOut, @builtin(front_facing) is_front: bool) -> SheerOut {
    let color = vec4<f32>(shade_cloth(in, is_front, false), 1.0);
    if (cam.color.w > 0.5 || unpack_surface(in.surface).weave != SHEER) { return SheerOut(color, 15u); }
    // Denser where the cloth is seen from the side.
    let facing = abs(dot(normalize(in.world_norm), normalize(cam.eye_pos.xyz - in.world_pos)));
    let cover = 0.5 + 0.5 * smoothstep(0.75, 0.1, facing);
    // A pattern too fine to see gives the steps between a quarter and a quarter.
    let step = fract(52.9829189 * fract(dot(floor(in.clip_pos.xy), vec2<f32>(0.06711056, 0.00583715))));
    let count = u32(clamp(floor(cover * 4.0 + step * 0.999), 0.0, 4.0));
    // The front and the back start from opposite samples, so that two layers hide more than one.
    var from_one = array<u32, 5>(0u, 1u, 9u, 11u, 15u);
    var from_other = array<u32, 5>(0u, 4u, 6u, 14u, 15u);
    return SheerOut(color, select(from_other[count], from_one[count], is_front));
}

// ---------------------------------------------------------------------------
// Seam lines: sewn edges, and connectors between them, in the 2D editor's colours
// ---------------------------------------------------------------------------

// Closer than this (m), a closed button and the place where it is sewn on are not shown apart, and two ties show their knot.
const TOUCHING = 0.03;

struct SeamLineOut {
    @builtin(position) clip_pos: vec4<f32>,
    @location(0) color: vec4<f32>,
    @location(1) dash_at: f32, // in dashes with their gaps; 0 all along a solid line
};

@vertex
fn seam_line_vs(
    @builtin(vertex_index) vid: u32,
    @location(0) ends: vec2<u32>,
    @location(1) color: vec4<f32>,
) -> SeamLineOut {
    let a = positions[ends.x].xyz;
    let b = positions[ends.y].xyz;
    let along = (b - a) / max(length(b - a), 1e-6);
    let at_b = (vid & 1u) == 1u;
    let p = select(a, b, at_b);
    let to_eye = cam.eye_pos.xyz - p;
    let eye_dist = length(to_eye);
    let view = to_eye / eye_dist;
    let across = cross(along, view);
    let side = across / max(length(across), 1e-4);

    // Width scales with distance, so lines keep the same on-screen thickness.
    let half_width = eye_dist * 0.0016 * color.a;
    // Lines thinner than the ones between seams are dashed. They leave the buttons at their ends clear,
    // and go away once these touch.
    let dashed = color.a < 0.42;
    let span = length(b - a);
    let trim = select(0.0, select(0.009, span * 0.5, span < TOUCHING), dashed);
    let wp = p
        + along * select(trim, -trim, at_b)
        + side * select(-half_width, half_width, vid >= 2u)
        + along * select(-half_width, half_width, at_b) * 0.5 // close gaps on curves
        + view * 0.002; // sit just in front of the cloth, but behind another layer, which can be 4 mm away

    var out: SeamLineOut;
    out.clip_pos = cam.view_proj * vec4<f32>(wp, 1.0);
    out.color = color;
    out.dash_at = select(0.0, select(0.0, span, at_b) / (eye_dist * 0.012), dashed);
    return out;
}

@fragment
fn seam_line_fs(in: SeamLineOut) -> @location(0) vec4<f32> {
    // Dashes in two colours, to show on light and dark cloth.
    return vec4<f32>(select(in.color.rgb, vec3<f32>(0.93, 0.90, 0.84), fract(in.dash_at) > 0.5), 1.0);
}

// ---------------------------------------------------------------------------
// Buttons, buttonholes, zipper sliders, knots and pins, lying on the cloth at true size.
// Buttonholes and pins get wider with distance, so that they never become too thin or small to see.
// ---------------------------------------------------------------------------

struct ButtonOut {
    @builtin(position) clip_pos: vec4<f32>,
    @location(0) at: vec2<f32>, // -1 to 1 across the square
    @location(1) norm: vec3<f32>,
    @location(2) @interpolate(flat) kind: u32,
    @location(3) @interpolate(flat) reach: vec2<f32>, // half the square, in metres
    @location(4) @interpolate(flat) color: vec3<f32>, // of the cloth
};

@vertex
fn button_vs(
    @builtin(vertex_index) vid: u32,
    @location(0) vertex_kind: vec2<u32>, // kind: 0 button, 1 hole across, 2 hole along, 3 slider, 4 where a closed button is sewn on, plus 8 times the vertex of the button, 5 pin, 6 knot plus 8 times the vertex it is tied to
    @location(1) size: f32,
) -> ButtonOut {
    let kind = vertex_kind.y & 7u;
    let paired = kind == 4u || kind == 6u;
    let other = positions[select(vertex_kind.x, vertex_kind.y >> 3u, paired)].xyz;
    let joined = paired && distance(positions[vertex_kind.x].xyz, other) < TOUCHING;
    let ns = vert_normals[vertex_kind.x].xyz;
    var n = select(vec3<f32>(0.0, 0.0, 1.0), ns / max(length(ns), 1e-6), length(ns) > 1e-6);
    let to_eye = cam.eye_pos.xyz - positions[vertex_kind.x].xyz;
    let is_hole = kind == 1u || kind == 2u;
    if ((is_hole || kind == 5u) && dot(n, to_eye) < 0.0) { n = -n; } // it goes through the cloth, so it shows on both sides
    if (kind == 6u) { n = normalize(to_eye); } // a lump that looks the same from every side
    let up = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(0.0, 0.0, -1.0), abs(n.y) > 0.9);
    let right = normalize(cross(up, n));
    let at = vec2<f32>(f32(vid & 1u), f32(vid >> 1u)) * 2.0 - 1.0;
    var reach = vec2<f32>(select(size * 0.5, 0.0, joined));
    let edge = max(0.0025, length(to_eye) * 0.0015); // half the width of the slit with its stitching
    if (kind == 1u) { reach = vec2<f32>(size * 0.5 + edge, edge); }
    if (kind == 2u) { reach = vec2<f32>(edge, size * 0.5 + edge); }
    if (kind == 3u) { reach.x = size * 0.35; }
    if (kind == 5u) { reach = vec2<f32>(max(size * 0.5, length(to_eye) * 0.005)); } // easy to see from far away
    if (kind == 6u) { reach = select(vec2<f32>(0.0), vec2<f32>(0.5, 0.42) * size, joined); }
    var lift = select(0.004, 0.0035, is_hole || kind == 4u);
    if (kind == 6u) { lift = size * 0.5; } // in front of both ties

    var out: ButtonOut;
    let wp = mix(positions[vertex_kind.x].xyz, other, 0.5) + n * lift + right * at.x * reach.x + cross(n, right) * at.y * reach.y;
    out.clip_pos = cam.view_proj * vec4<f32>(wp, 1.0);
    out.at = at;
    out.norm = n;
    out.kind = kind;
    out.reach = reach;
    out.color = vert_colors[vertex_kind.x].rgb;
    return out;
}

@fragment
fn button_fs(in: ButtonOut) -> @location(0) vec4<f32> {
    let light = 0.75 + 0.25 * max(dot(normalize(in.norm), normalize(studio.key_dir.xyz)), 0.0);
    if (in.kind == 1u || in.kind == 2u) {
        // A dark slit in light stitching, so that it shows on light and dark cloth.
        let edge = min(in.reach.x, in.reach.y);
        let from_side = min(in.reach.x * (1.0 - abs(in.at.x)), in.reach.y * (1.0 - abs(in.at.y)));
        let slit = from_side > edge * 0.6;
        return vec4<f32>(select(vec3<f32>(0.93, 0.90, 0.84) * light, vec3<f32>(0.08, 0.08, 0.09), slit), 1.0);
    }
    if (in.kind == 3u) { return vec4<f32>(vec3<f32>(0.80, 0.81, 0.84) * light, 1.0); }
    let r = length(in.at);
    if (r > 1.0) { discard; }
    if (in.kind == 4u) {
        if (r < 0.5) { discard; }
        return vec4<f32>(select(vec3<f32>(0.93, 0.90, 0.84) * light, vec3<f32>(0.08, 0.08, 0.09), r < 0.75), 1.0);
    }
    if (in.kind == 6u) { // rounded, with the two folds of an overhand knot
        let to_eye = normalize(in.norm);
        let up = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(0.0, 0.0, -1.0), abs(to_eye.y) > 0.9);
        let right = normalize(cross(up, to_eye));
        let n = right * in.at.x + cross(to_eye, right) * in.at.y + to_eye * sqrt(1.0 - r * r);
        let shade = 0.7 + 0.35 * max(dot(n, normalize(studio.key_dir.xyz)), 0.0);
        let fold = abs(abs(in.at.x + in.at.y * 0.5) - 0.42);
        return vec4<f32>(in.color * shade * mix(0.6, 1.0, smoothstep(0.02, 0.12, fold)), 1.0);
    }
    if (in.kind == 5u) { // red, with a light ring to show on red cloth
        return vec4<f32>(select(vec3<f32>(0.85, 0.12, 0.10), vec3<f32>(0.96, 0.94, 0.90), r > 0.7) * light, 1.0);
    }
    let in_thread_hole = length(abs(in.at) - vec2<f32>(0.24)) < 0.12;
    let rim = select(1.0, 0.72, r > 0.8);
    return vec4<f32>(vec3<f32>(0.93, 0.90, 0.84) * light * rim * select(1.0, 0.3, in_thread_hole), 1.0);
}

// ---------------------------------------------------------------------------
// Skinned avatar (MakeHuman) + PBR skin
// ---------------------------------------------------------------------------

struct StaticVSIn {
    @location(0) pos: vec3<f32>,
    @location(1) norm: vec3<f32>,
    @location(2) joints: vec4<u32>,
    @location(3) weights: vec4<f32>,
};

struct StaticVSOut {
    @builtin(position) clip_pos: vec4<f32>,
    @location(0) world_pos: vec3<f32>,
    @location(1) norm: vec3<f32>,
};

// True 4-bone Linear Blend Skinning (LBS).
fn lbs_transform(p_rest: vec4<f32>, joints: vec4<u32>, weights: vec4<f32>) -> vec4<f32> {
    let m0 = bone_mats[min(joints.x, 23u)];
    let m1 = bone_mats[min(joints.y, 23u)];
    let m2 = bone_mats[min(joints.z, 23u)];
    let m3 = bone_mats[min(joints.w, 23u)];
    let w = weights;
    return (m0 * p_rest) * w.x + (m1 * p_rest) * w.y + (m2 * p_rest) * w.z + (m3 * p_rest) * w.w;
}

fn lbs_transform_normal(n_rest: vec4<f32>, joints: vec4<u32>, weights: vec4<f32>) -> vec3<f32> {
    let m0 = bone_mats[min(joints.x, 23u)];
    let m1 = bone_mats[min(joints.y, 23u)];
    let m2 = bone_mats[min(joints.z, 23u)];
    let m3 = bone_mats[min(joints.w, 23u)];
    let w = weights;
    return ((m0 * n_rest) * w.x + (m1 * n_rest) * w.y + (m2 * n_rest) * w.z + (m3 * n_rest) * w.w).xyz;
}

@vertex
fn static_vs(in: StaticVSIn) -> StaticVSOut {
    var out: StaticVSOut;
    let l0 = length(in.norm);
    let src_n = select(vec3<f32>(0.0, 1.0, 0.0), in.norm / max(l0, 1e-6), l0 > 1e-6);

    // 3mm inward normal bias prevents curved cloth triangle midpoints from clipping through skin
    let p_rest = vec4<f32>(in.pos - src_n * 0.003, 1.0);
    let n_rest = vec4<f32>(src_n, 0.0);

    let wp = lbs_transform(p_rest, in.joints, in.weights);
    let wn = lbs_transform_normal(n_rest, in.joints, in.weights);
    let ln = length(wn);

    out.world_pos = wp.xyz;
    out.norm = select(vec3<f32>(0.0, 1.0, 0.0), wn / max(ln, 1e-6), ln > 1e-6);
    out.clip_pos = cam.view_proj * vec4<f32>(wp.xyz, 1.0);
    return out;
}

@vertex
fn shadow_static_vs(in: StaticVSIn) -> @builtin(position) vec4<f32> {
    let l0 = length(in.norm);
    let src_n = select(vec3<f32>(0.0, 1.0, 0.0), in.norm / max(l0, 1e-6), l0 > 1e-6);
    let p_rest = vec4<f32>(in.pos - src_n * 0.003, 1.0);
    let wp = lbs_transform(p_rest, in.joints, in.weights);
    return studio.light_view_proj * vec4<f32>(wp.xyz, 1.0);
}

@fragment
fn static_fs(in: StaticVSOut) -> @location(0) vec4<f32> {
    let n = normalize(in.norm);
    let v = normalize(cam.eye_pos.xyz - in.world_pos);
    let key = normalize(studio.key_dir.xyz);
    let fill = normalize(studio.fill_dir.xyz);
    let rim = normalize(studio.rim_dir.xyz);

    let shadow = sample_shadow(in.world_pos, n);
    let sh = mix(1.0, shadow, clamp(studio.key_dir.w, 0.0, 1.0));

    let albedo = pow(max(cam.color.rgb, vec3<f32>(0.0)), vec3<f32>(2.2));
    let roughness = clamp(studio.figure_mat.x, 0.05, 1.0);
    let subsurface = clamp(studio.figure_mat.y, 0.0, 1.0);
    let coat_amt = clamp(studio.figure_mat.z, 0.0, 1.0);

    let n_dot_v = max(dot(n, v), 1e-4);
    let ndl = max(dot(n, key), 0.0);
    let ndl_wrap = max((dot(n, key) + subsurface) / (1.0 + subsurface), 0.0);
    let hemi = mix(studio.hemi_ground.rgb, studio.hemi_sky.rgb, n.y * 0.5 + 0.5);

    let h = normalize(key + v);
    let n_dot_h = max(dot(n, h), 0.0);
    let v_dot_h = max(dot(v, h), 0.0);
    let alpha_g = max(roughness * roughness, 0.002);
    let d_spec = distribution_ggx(n_dot_h, alpha_g);
    let vis = visibility_smith(ndl, n_dot_v, alpha_g);
    let f = fresnel_schlick(v_dot_h, 0.04);

    // Subtle clearcoat: tight secondary GGX lobe on top of the skin.
    let cc_alpha = 0.06;
    let d_cc = distribution_ggx(n_dot_h, cc_alpha);
    let vis_cc = visibility_smith(ndl, n_dot_v, cc_alpha);
    let f_cc = fresnel_schlick(v_dot_h, 0.04) * coat_amt;
    let coat = d_cc * vis_cc * f_cc * ndl * sh;

    let kd = (1.0 - f) * (1.0 - 0.45 * coat_amt);
    let fill_ndl = max(dot(n, fill), 0.0);
    let rim_ndl = max(dot(n, rim), 0.0);
    let rim_fres = pow(1.0 - n_dot_v, 3.0) * 0.35;

    var col = albedo * 0.52 * (
        hemi * 0.9
        + studio.key_color.rgb * ndl_wrap * kd * sh
        + studio.fill_color.rgb * fill_ndl * 0.32
        + studio.rim_color.rgb * rim_ndl * 0.18
    );
    col = col + studio.key_color.rgb * (d_spec * vis * f * ndl * sh + coat);
    col = col + studio.rim_color.rgb * rim_fres;

    col = tonemap_gamma(col, studio.bg_top.w);
    return vec4<f32>(col, 1.0);
}
