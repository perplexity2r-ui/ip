// Rain fragment shader (GLSL ES 1.00 / WebGL 1) — standalone, fullscreen quad.
// Uniforms:
//   res   — viewport size in pixels
//   time  — elapsed seconds
//   rain  — intensity 0..1 (drop density, ripple count, splash rate)
//   wind  — wind -1..1 (streak slant + sideways drift)
//
// Scene: overcast sky, three parallax rain layers + soft foreground drops,
// expanding rain rings and splash crowns on a reflective water surface,
// drifting mist at the horizon and rare lightning flashes.
precision highp float;
uniform vec2 res;
uniform float time;
uniform float rain;
uniform float wind;

float hash(vec2 p){
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
float hash1(float n){ return fract(sin(n) * 43758.5453123); }

float noise(vec2 p){
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// Distance from point p to segment a-b.
float segDist(vec2 p, vec2 a, vec2 b){
    vec2 pa = p - a, ba = b - a;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return length(pa - ba * h);
}

// One parallax layer of falling streaks.
// scale/speed: drop size & fall speed, thick: line half-width (cell units),
// bright: layer brightness, seed: decorrelates layers.
float rainLayer(vec2 uv, float scale, float speed, float thick, float bright, float seed){
    vec2 p = uv * scale;
    p.y += time * speed;                       // fall down
    p.x += wind * time * speed * 0.35;         // drift sideways with wind
    vec2 id = floor(p);
    vec2 f = fract(p);
    float h = hash(id + seed);
    if(h > rain) return 0.0;                   // density gate (rain = 0 -> no drops)
    float len = 0.18 + fract(h * 13.7) * 0.30; // streak length in cell units
    vec2 a = vec2(fract(h * 17.31), fract(h * 29.17) * (1.0 - len));
    vec2 b = a + vec2(wind * 0.38, len);       // slanted by wind
    float d = segDist(f, a, b);
    float s = 1.0 - smoothstep(0.0, thick, d); // soft line
    return s * bright * (0.45 + 0.55 * h);
}

// Expanding rings + splash crowns on the water surface (sp = surface coords).
float ripples(vec2 sp){
    vec2 id = floor(sp);
    vec2 f = fract(sp);
    float h = hash(id * 1.37);
    if(h > rain) return 0.0;                   // ripple density gate
    float age = fract(time * (0.55 + fract(h * 7.7) * 0.6) + h * 23.0);
    vec2 c = vec2(fract(h * 19.19), fract(h * 27.27));
    float d = length(f - c);
    float r = age * 0.42;                      // expanding ring radius
    float ring = (1.0 - smoothstep(0.0, 0.045, abs(d - r))) * (1.0 - age);
    float crown = (1.0 - smoothstep(0.0, 0.06, d)) * (1.0 - smoothstep(0.0, 0.18, age));
    return ring * 0.85 + crown * 0.9;
}

vec3 sky(vec2 uv){
    float h = clamp(uv.y * 0.5 + 0.55, 0.0, 1.0);
    vec3 c = mix(vec3(0.36, 0.42, 0.48), vec3(0.10, 0.14, 0.19), h);
    float n = noise(vec2(uv.x * 2.5 + time * 0.03, uv.y * 1.5));
    c += (n - 0.5) * 0.10;                     // moving cloud texture
    c += vec3(0.10, 0.11, 0.12) * pow(max(0.0, 1.0 - length(uv - vec2(0.25, 0.35)) * 1.4), 2.0);
    return c;
}

void main(){
    vec2 uv = (gl_FragCoord.xy - 0.5 * res) / res.y;
    float horizon = -0.05;
    vec3 col = sky(uv);

    // --- Water surface with rain rings and distorted sky reflection ---
    if(uv.y < horizon){
        float depth = horizon - uv.y;
        float z = 1.0 / (depth + 0.06);        // perspective: large far away, small near
        vec2 sp = vec2(uv.x * z * 0.5, z * 0.5);
        float rip = ripples(sp);
        vec2 dist = vec2(noise(sp * 0.9 + vec2(time * 0.15, 0.0)),
                         noise(sp * 0.9 + vec2(0.0, -time * 0.12))) - 0.5;
        vec3 refl = sky(vec2(uv.x + dist.x * 0.15, 0.25 + dist.y * 0.1));
        float fres = mix(0.78, 0.30, clamp(depth * 1.1, 0.0, 1.0));
        vec3 deep = vec3(0.02, 0.07, 0.10);
        col = mix(deep, refl, fres);
        col += vec3(0.70, 0.82, 0.88) * rip * 0.38;
        float fog = clamp(z / 28.0, 0.0, 1.0); // fade into horizon haze
        col = mix(col, vec3(0.32, 0.39, 0.44), fog * 0.85);
    }

    // --- Drifting mist band at the horizon ---
    float mist = noise(vec2(uv.x * 3.0 - time * 0.05, uv.y * 8.0));
    float band = 1.0 - smoothstep(0.0, 0.25, abs(uv.y - horizon + 0.05));
    col = mix(col, vec3(0.55, 0.62, 0.66), band * mist * 0.35);

    // --- Rain streaks: far -> near parallax + soft foreground drops ---
    vec3 rainCol = vec3(0.75, 0.85, 0.92);
    float r1 = rainLayer(uv, 5.0, 1.4, 0.035, 0.35, 1.7);
    float r2 = rainLayer(uv, 9.0, 2.2, 0.025, 0.55, 4.3);
    float r3 = rainLayer(uv, 15.0, 3.2, 0.018, 0.80, 8.9);
    float fg = rainLayer(uv, 3.0, 0.9, 0.090, 0.10, 12.1);
    col += rainCol * (r1 + r2 + r3 + fg);

    // --- Rare distant lightning flash ---
    float cycle = 7.0;
    float lt = fract(time / cycle);
    float flashSeed = hash1(floor(time / cycle) * 3.7);
    float flash = smoothstep(0.0, 0.015, lt) * (1.0 - smoothstep(0.04, 0.30, lt)) * step(0.55, flashSeed);
    col += vec3(0.65, 0.72, 0.85) * flash * 0.45;

    // --- Vignette + tonemap (same as water.glsl) ---
    col = max(col * (1.0 - 0.22 * dot(uv, uv)), 0.0);
    col = col / (1.0 + col);
    gl_FragColor = vec4(pow(col, vec3(0.95)), 1.0);
}
