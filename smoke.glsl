// smoke.glsl — volumetric smoke & clouds.
//
// Standalone WebGL 1 (GLSL ES 1.00) fullscreen shader, written independently
// of the other scenes in this repo: its own 3D value noise, a raymarched
// volume with Beer-Lambert self-shadowing, Henyey-Greenstein forward
// scattering for the silver lining, and an ACES filmic tonemap.
// No textures, no shared code with other shaders.
//
// Uniforms:
//   res         — viewport size in pixels
//   time        — elapsed seconds (pause-aware; scaled by `speed` inside)
//   mouse       — cursor position in aspect-corrected uv space (smoke parts around it)
//   sunPos      — sun / light position in aspect-corrected uv space
//   density     — coverage 0..2 (0 = clear sky, ~1 = broken clouds, >1.3 = overcast/fog)
//   wind        — drift velocity of the smoke (x = sideways, y = vertical)
//   turbulence  — domain-warp strength 0..2 (0 = smooth blobs, 1+ = churned smoke)
//   speed       — animation rate multiplier (0 = frozen)
//   flash       — lightning flash amount 0..1 (0 = none)
//   smokeDark   — shadow-side / ambient smoke colour (HDR ok)
//   smokeLight  — sun-scattered smoke colour
//   bgTop       — sky colour at the top of the screen
//   bgBottom    — sky colour at the bottom of the screen
//   sunColor    — sun glow / disc colour (also drives the in-scatter)
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2  res;
uniform float time;
uniform vec2  mouse;
uniform vec2  sunPos;
uniform float density;
uniform vec2  wind;
uniform float turbulence;
uniform float speed;
uniform float flash;
uniform vec3  smokeDark;
uniform vec3  smokeLight;
uniform vec3  bgTop;
uniform vec3  bgBottom;
uniform vec3  sunColor;

const float PI = 3.14159265;
const int   RAY_STEPS   = 12;
const int   LIGHT_STEPS = 3;

// --- 3D value noise -------------------------------------------------------

float hash13(vec3 p){
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
}

float vnoise(vec3 p){
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash13(i);
    float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash13(i + vec3(1.0, 1.0, 1.0));
    return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
               mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
}

// Fixed rotation between octaves so the noise lattice never lines up with
// the screen axes.
const mat3 OCT = mat3( 0.00,  0.80,  0.60,
                      -0.80,  0.36, -0.48,
                      -0.60, -0.48,  0.64);

float fbm(vec3 p){
    float v = 0.0, a = 0.5;
    for(int i = 0; i < 4; i++){
        v += a * vnoise(p);
        p = OCT * p * 2.02 + vec3(11.3, 7.1, 5.7);
        a *= 0.5;
    }
    return v * (1.0 / 0.9375);
}

// Cheap 2-octave variant used only for the domain warp.
float fbm2(vec3 p){
    float v = 0.5 * vnoise(p);
    p = OCT * p * 2.03 + vec3(3.7, 9.2, 1.9);
    return v + 0.25 * vnoise(p);
}

// --- Density field --------------------------------------------------------
// One level of 3D domain warp (two channels) bends the sample coordinates,
// so the smoke churns instead of sliding as rigid blobs. `turbulence` scales
// the warp, `wind` and a slow constant term drift the field, and `density`
// moves the coverage threshold (0 = clear, ~1 = broken, >1.3 = overcast).
float sampleDensity(vec3 pos, float t){
    // Cursor pushes the smoke aside, like blowing on it.
    vec2 toMouse = pos.xy - mouse;
    float md = length(toMouse);
    pos.xy += (toMouse / max(md, 0.001)) * exp(-md * md * 4.0) * 0.28;

    pos.x -= wind.x * t * 0.30;
    pos.z -= wind.x * t * 0.10;
    pos.y -= t * (0.10 + wind.y * 0.30);   // the field sinks, so smoke rises

    vec3 p = pos * 1.15;
    vec2 warp = vec2(fbm2(p * 0.85 + vec3(0.0,  t * 0.05, 1.7)),
                      fbm2(p * 0.85 + vec3(4.4, -t * 0.04, 8.1)));
    p += turbulence * 1.4 * vec3(warp, warp.x * 0.5 - warp.y * 0.5);

    float f = fbm(p + vec3(0.0, -t * 0.06, t * 0.03));
    float h = clamp(pos.y * 0.45 + 0.5, 0.0, 1.0);
    float cut = 1.0 - density * mix(1.15, 0.65, h);
    return clamp(smoothstep(cut, cut + 0.4, f), 0.0, 1.0);
}

// --- Lighting -------------------------------------------------------------
// March toward the sun and Beer-Lambert the density along the way: real
// self-shadowing, so the sun-facing side lights up, the far side falls into
// shadow, and thin edges glow without any hand-painted gradients.
float lightMarch(vec3 pos, vec3 sunDir, float t){
    float od = 0.0;
    for(int k = 0; k < LIGHT_STEPS; k++){
        float s = 0.30 * (1.0 + float(k) * 0.8);
        od += sampleDensity(pos + sunDir * s, t) * s;
    }
    return exp(-od * 2.4);
}

// Henyey-Greenstein phase: forward scattering peak toward the sun gives the
// silver lining and the glow seen through thin smoke.
float hg(float c, float g){
    float g2 = g * g;
    return (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * c, 0.001), 1.5));
}

void main(){
    vec2 uv = (gl_FragCoord.xy - 0.5 * res) / res.y;
    float t = time * speed;

    vec3 rd = normalize(vec3(uv * 0.9, 1.0));
    vec3 sunDir = normalize(vec3(sunPos * 1.7, 0.5));

    // --- Sky background with sun glow and disc ---
    float h = clamp(uv.y + 0.55, 0.0, 1.0);
    vec3 bg = mix(bgBottom, bgTop, h);
    vec2 toSun = sunPos - uv;
    float sunDist = length(toSun);
    float glow = exp(-sunDist * sunDist * 3.5) * 1.4 + exp(-sunDist * 5.0) * 0.35;
    float disc = 1.0 - smoothstep(0.045, 0.085, sunDist);
    bg += sunColor * (glow + disc * 2.5);

    // Lightning washes the sky — and, through transmittance, the smoke too.
    float flick = 0.6 + 0.4 * vnoise(vec3(uv * 4.0, t * 6.0));
    vec3 bolt = vec3(0.72, 0.80, 1.0) * flash * flick;
    bg += bolt * 0.9;

    // --- Raymarch the volume ---
    float c = dot(rd, sunDir);
    float phase = 0.55 + 5.0 * hg(c, 0.55);
    vec3 amb = mix(bgBottom, bgTop, clamp(rd.y * 0.8 + 0.5, 0.0, 1.0)) * 0.85;
    float sunBoost = 1.0 + flash * 2.5 * flick;

    float zn = 0.55, zf = 3.6;
    float t0 = zn / rd.z;
    float segLen = (zf - zn) / rd.z / float(RAY_STEPS);
    float jit = hash13(vec3(gl_FragCoord.xy, 7.0));   // static dither vs banding

    vec3 acc = vec3(0.0);
    float T = 1.0;
    for(int i = 0; i < RAY_STEPS; i++){
        float fi = float(i) + jit;
        vec3 pos = rd * (t0 + segLen * fi);
        float d = sampleDensity(pos, t);
        // Soften near/far slab edges so the volume has no hard cutoff.
        float u = fi / float(RAY_STEPS);
        float edgeFade = smoothstep(0.0, 0.14, u) * (1.0 - smoothstep(0.82, 1.0, u));
        d *= edgeFade;
        if(d > 0.004){
            float sh = lightMarch(pos, sunDir, t);
            vec3 S = smokeDark * amb + smokeLight * sunColor * sunBoost * sh * phase;
            float a = 1.0 - exp(-d * 3.2 * segLen);
            acc += T * a * S;
            T *= 1.0 - a;
            if(T < 0.02) break;
        }
    }

    vec3 col = bg * T + acc;

    // --- ACES filmic tonemap + gentle vignette ---
    col = max(col, 0.0);
    col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
    col *= 1.0 - 0.22 * dot(uv, uv);
    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
