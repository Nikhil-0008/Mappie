// GLSL for the cinematic scene. All lighting is in world space.
const OUTPUT = /* glsl */ `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`

const WORLD_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vPosW;
  void main() {
    vUv = uv;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vec4 world = modelMatrix * vec4(position, 1.0);
    vPosW = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`

export const earthVertex = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vEastW;
  varying vec3 vNorthW;
  varying vec3 vPosW;
  void main() {
    vUv = uv;
    vec3 n = normalize(normal);
    vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), n) + vec3(1e-5, 0.0, 0.0));
    vec3 north = cross(n, east);
    mat3 m = mat3(modelMatrix);
    vNormalW = normalize(m * n);
    vEastW = normalize(m * east);
    vNorthW = normalize(m * north);
    vec4 world = modelMatrix * vec4(position, 1.0);
    vPosW = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`

export const earthFragment = /* glsl */ `
  uniform sampler2D dayMap;
  uniform sampler2D nightMap;
  uniform sampler2D cloudMap;
  uniform sampler2D oceanMap;
  uniform sampler2D normalMap;
  uniform vec3 sunDir;
  uniform float cloudShift;
  uniform float tint;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vEastW;
  varying vec3 vNorthW;
  varying vec3 vPosW;

  void main() {
    vec3 geometric = normalize(vNormalW);
    vec3 view = normalize(cameraPosition - vPosW);
    vec3 relief = texture2D(normalMap, vUv).xyz * 2.0 - 1.0;
    vec3 n = normalize(geometric * max(relief.z, 0.2)
      + (normalize(vEastW) * relief.x + normalize(vNorthW) * relief.y) * 0.85);

    float facing = dot(geometric, sunDir);
    float day = smoothstep(-0.16, 0.24, facing);
    float diffuse = max(dot(n, sunDir), 0.0) * smoothstep(-0.05, 0.2, facing);

    vec3 albedo = texture2D(dayMap, vUv).rgb;
    float ocean = texture2D(oceanMap, vUv).r;
    float cloud = texture2D(cloudMap, vec2(vUv.x - cloudShift, vUv.y)).r;
    float shadow = texture2D(cloudMap, vec2(vUv.x - cloudShift + 0.0022, vUv.y - 0.0016)).r;

    vec3 sea = mix(albedo, albedo * vec3(0.72, 0.9, 1.18), ocean);
    vec3 color = sea * (diffuse * 1.55 + 0.012) * (1.0 - 0.42 * shadow);

    vec3 halfway = normalize(sunDir + view);
    float glint = max(dot(geometric, halfway), 0.0);
    color += vec3(1.0, 0.92, 0.76) * ocean * day * (pow(glint, 90.0) * 0.85 + pow(glint, 12.0) * 0.09)
      * (1.0 - cloud);

    vec3 lights = texture2D(nightMap, vUv).rgb;
    lights = max(lights - 0.035, 0.0);
    color += lights * vec3(2.3, 1.75, 1.05) * (1.0 - day) * (1.0 - cloud * 0.75);

    float dusk = smoothstep(0.26, 0.0, abs(facing - 0.04));
    color += albedo * vec3(0.42, 0.16, 0.05) * dusk * 0.55;

    float rim = pow(1.0 - max(dot(geometric, view), 0.0), 2.6);
    vec3 air = vec3(0.16, 0.47, 0.86);
    color = mix(color, air * (0.25 + day), rim * 0.82 * smoothstep(-0.25, 0.35, facing));

    float lum = dot(color, vec3(0.299, 0.587, 0.114));
    vec3 emerald = vec3(0.012, 0.11, 0.08) + vec3(0.09, 0.82, 0.5) * lum * 1.3 + vec3(0.02, 0.2, 0.13) * rim;
    color = mix(color, emerald, tint);

    gl_FragColor = vec4(color, 1.0);
    ${OUTPUT}
  }
`

export const cloudVertex = WORLD_VERTEX

export const cloudFragment = /* glsl */ `
  uniform sampler2D cloudMap;
  uniform vec3 sunDir;
  uniform float tint;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vPosW;
  void main() {
    vec3 n = normalize(vNormalW);
    vec3 view = normalize(cameraPosition - vPosW);
    float cover = texture2D(cloudMap, vUv).r;
    float facing = dot(n, sunDir);
    float light = smoothstep(-0.14, 0.55, facing);
    vec3 color = mix(vec3(0.01, 0.015, 0.03), vec3(1.18), light);
    color = mix(color, color * vec3(1.15, 0.78, 0.55), smoothstep(0.3, 0.0, abs(facing - 0.06)));
    color = mix(color, color * vec3(0.55, 1.1, 0.86), tint);
    float edge = smoothstep(0.02, 0.32, max(dot(n, view), 0.0));
    float alpha = smoothstep(0.04, 0.92, cover) * 0.93 * (0.35 + 0.65 * edge) * (1.0 - tint * 0.7);
    gl_FragColor = vec4(color, alpha);
    ${OUTPUT}
  }
`

export const haloVertex = WORLD_VERTEX

// Glow just outside the limb, computed from how close the view ray passes the planet.
export const haloFragment = /* glsl */ `
  uniform vec3 sunDir;
  uniform vec3 center;
  uniform float radius;
  uniform float tint;
  uniform float strength;
  varying vec3 vPosW;
  void main() {
    vec3 ray = normalize(vPosW - cameraPosition);
    vec3 toCenter = center - cameraPosition;
    float along = dot(toCenter, ray);
    vec3 nearest = cameraPosition + ray * along;
    float height = length(nearest - center) / radius - 1.0;
    float glow = exp(-max(height, 0.0) * 46.0) * 0.95 + exp(-max(height, 0.0) * 13.0) * 0.18;
    glow *= smoothstep(-0.03, 0.0, height);
    float facing = dot(normalize(nearest - center), sunDir);
    float lit = smoothstep(-0.45, 0.45, facing);
    vec3 color = mix(vec3(0.07, 0.22, 0.5), vec3(0.28, 0.66, 1.0), lit);
    color = mix(color, vec3(0.1, 0.85, 0.55), tint);
    float alpha = glow * (0.14 + 0.96 * lit) * strength * (1.0 - smoothstep(0.1, 0.16, height));
    gl_FragColor = vec4(color * alpha, alpha);
    ${OUTPUT}
  }
`

// Smooth value noise for the Sun.
const NOISE = /* glsl */ `
  float hash3(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float noise3(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }
  float fbm3(vec3 p) {
    return noise3(p) * 0.56 + noise3(p * 2.1 + 7.3) * 0.29 + noise3(p * 4.3 + 19.1) * 0.15;
  }
`

export const sunVertex = WORLD_VERTEX

export const sunFragment = /* glsl */ `
  uniform sampler2D map;
  uniform float time;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vPosW;
  ${NOISE}
  void main() {
    vec3 n = normalize(vNormalW);
    vec3 view = normalize(cameraPosition - vPosW);
    vec2 flow = vec2(sin(vUv.y * 24.0 + time * 0.55), cos(vUv.x * 30.0 - time * 0.45)) * 0.0045;
    vec3 surface = texture2D(map, vUv + flow).rgb;
    // Boiling granules and slow dark patches drifting over the photograph.
    float grain = fbm3(n * 13.0 + vec3(0.0, time * 0.45, time * 0.2));
    float storm = smoothstep(0.62, 0.8, fbm3(n * 3.2 - vec3(time * 0.07, 0.0, time * 0.05)));
    float limb = pow(max(dot(n, view), 0.0), 0.5);
    vec3 color = surface * surface * 3.6 * (0.62 + grain * 0.85) * (1.0 - storm * 0.45);
    color += vec3(1.0, 0.5, 0.1) * pow(grain, 3.0) * 1.1;
    color *= 0.45 + 0.95 * limb;
    color += vec3(1.0, 0.4, 0.06) * pow(1.0 - max(dot(n, view), 0.0), 1.7) * 1.9;
    gl_FragColor = vec4(color, 1.0);
    ${OUTPUT}
  }
`

export const coronaVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

// Corona, rays and prominences, measured in Sun radii from the centre.
export const coronaFragment = /* glsl */ `
  uniform float time;
  uniform float strength;
  uniform float reach;
  varying vec2 vUv;
  ${NOISE}
  void main() {
    vec2 p = (vUv - 0.5) * 2.0 * reach;
    float r = length(p);
    if (r > reach) discard;
    vec2 dir = p / max(r, 0.001);
    float out_ = max(r - 1.0, 0.0);
    float glow = exp(-out_ * 3.8) * 0.82 + exp(-out_ * 1.3) * 0.11;
    float rays = pow(fbm3(vec3(dir * 4.5, out_ * 1.3 - time * 0.4)), 3.0) * exp(-out_ * 1.6) * 2.1;
    float loops = smoothstep(0.56, 0.82, fbm3(vec3(dir * 7.0, out_ * 5.0 - time * 0.55))) * exp(-out_ * 7.0) * 1.5;
    float alpha = (glow + rays + loops) * smoothstep(reach, reach * 0.55, r) * smoothstep(0.55, 0.72, r);
    vec3 color = mix(vec3(1.0, 0.3, 0.04), vec3(1.0, 0.82, 0.5), exp(-out_ * 3.2));
    color = mix(color, vec3(1.0, 0.45, 0.1), loops);
    gl_FragColor = vec4(color, alpha * strength);
    ${OUTPUT}
  }
`

// A thin atmosphere around a planet, lit from the Sun at the origin.
export const airVertex = WORLD_VERTEX

export const airFragment = /* glsl */ `
  uniform vec3 color;
  varying vec3 vNormalW;
  varying vec3 vPosW;
  void main() {
    vec3 n = normalize(vNormalW);
    vec3 view = normalize(cameraPosition - vPosW);
    // Back faces: the value runs from 0 at the shell's edge to 1 at the planet's.
    float edge = clamp(abs(dot(n, view)) / 0.466, 0.0, 1.0);
    float lit = smoothstep(-0.5, 0.6, dot(n, -normalize(vPosW)));
    gl_FragColor = vec4(color, pow(edge, 2.2) * (0.06 + 0.7 * lit));
    ${OUTPUT}
  }
`

export const ringVertex = WORLD_VERTEX

// Saturn's rings, with the planet's shadow falling across them.
export const ringFragment = /* glsl */ `
  uniform sampler2D map;
  uniform vec3 planet;
  uniform float radius;
  varying vec2 vUv;
  varying vec3 vPosW;
  void main() {
    vec4 ring = texture2D(map, vUv);
    vec3 toSun = -normalize(vPosW);
    vec3 offset = planet - vPosW;
    float along = dot(offset, toSun);
    float miss = sqrt(max(dot(offset, offset) - along * along, 0.0));
    float shadow = step(0.0, along) * (1.0 - smoothstep(radius * 0.92, radius * 1.06, miss));
    gl_FragColor = vec4(ring.rgb * (0.95 - shadow * 0.8), ring.a * 0.96);
    ${OUTPUT}
  }
`

export const starVertex = /* glsl */ `
  attribute float size;
  attribute float phase;
  attribute vec3 tone;
  uniform float time;
  uniform float pixelRatio;
  varying vec3 vTone;
  varying float vTwinkle;
  void main() {
    vTone = tone;
    vTwinkle = 0.78 + 0.22 * sin(time * (0.6 + fract(phase) * 1.4) + phase * 6.283);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = size * pixelRatio;
  }
`

export const starFragment = /* glsl */ `
  uniform float opacity;
  varying vec3 vTone;
  varying float vTwinkle;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float alpha = smoothstep(0.5, 0.05, d) * opacity * vTwinkle;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(vTone, alpha);
    ${OUTPUT}
  }
`

// Orbit path: draws itself in, then stays brightest just behind its planet.
export const orbitVertex = /* glsl */ `
  attribute float turn;
  varying float vTurn;
  void main() {
    vTurn = turn;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

export const orbitFragment = /* glsl */ `
  uniform float head;
  uniform float opacity;
  uniform float draw;
  uniform vec3 color;
  varying float vTurn;
  void main() {
    if (vTurn > draw) discard;
    float behind = fract(head - vTurn);
    float alpha = (0.17 + 0.72 * pow(1.0 - behind, 4.0)) * opacity;
    gl_FragColor = vec4(mix(color, vec3(0.85, 1.0, 0.94), pow(1.0 - behind, 14.0)), alpha);
    ${OUTPUT}
  }
`

export const arcVertex = /* glsl */ `
  varying float vAlong;
  void main() {
    vAlong = uv.x;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

export const arcFragment = /* glsl */ `
  uniform float progress;
  uniform float time;
  uniform float strength;
  varying float vAlong;
  void main() {
    if (vAlong > progress) discard;
    // Emerald at the source, warming to the destination marker's gold.
    vec3 color = mix(vec3(0.0, 0.45, 0.24), vec3(0.95, 0.62, 0.18), vAlong * vAlong);
    float wave = pow(0.5 + 0.5 * sin((vAlong * 7.0 - time * 1.1) * 6.283), 6.0);
    gl_FragColor = vec4(color * (1.0 + wave * 0.9), strength);
    ${OUTPUT}
  }
`

export const iconVertex = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vLocal;
  varying vec3 vNormalW;
  varying vec3 vPosW;
  void main() {
    vUv = uv;
    vLocal = position;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vec4 world = modelMatrix * vec4(position, 1.0);
    vPosW = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`

// The icon artwork keeps its own colours; light only adds a rim, a sweep and a glint.
export const iconFragment = /* glsl */ `
  uniform sampler2D map;
  uniform float reveal;
  uniform float sweep;
  uniform float dissolve;
  uniform float fade;
  uniform vec3 globe;
  uniform float warm;
  varying vec2 vUv;
  varying vec3 vLocal;
  varying vec3 vNormalW;
  varying vec3 vPosW;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }

  void main() {
    float reach = length(vLocal.xy - globe.xy) / globe.z;
    // Mostly outside-in, with a fine grain so the front does not look like blobs.
    float order = clamp(reach / 2.3, 0.0, 1.0) * 0.86 + noise(vLocal.xy * 18.0) * 0.09 + noise(vLocal.xy * 55.0) * 0.05;
    float cut = 1.02 - dissolve * 0.66;
    if (dissolve > 0.001 && order > cut) discard;

    vec3 art = texture2D(map, vUv).rgb;
    vec3 n = normalize(vNormalW);
    vec3 view = normalize(cameraPosition - vPosW);
    float grazing = pow(1.0 - abs(dot(n, view)), 2.0);
    float band = smoothstep(0.34, 0.0, abs(vLocal.x * 0.82 + vLocal.y * 0.57 - sweep));
    float core = smoothstep(0.05, 0.0, abs(vLocal.x * 0.82 + vLocal.y * 0.57 - sweep - 0.06));

    vec3 color = art * reveal;
    // A studio light that glances off the glass as the slab turns.
    vec3 lamp = normalize(vec3(-0.45, 0.6, 0.75));
    float gloss = pow(max(dot(reflect(-lamp, n), view), 0.0), 38.0);
    color += vec3(0.75, 1.0, 0.9) * gloss * 0.32 * reveal;
    color += vec3(0.04, 0.55, 0.38) * grazing * 0.8 * reveal;
    color += vec3(0.6, 1.0, 0.85) * (band * 0.13 + core * 0.16) * reveal;
    float edge = dissolve > 0.001 ? smoothstep(cut - 0.022, cut, order) : 0.0;
    color += vec3(0.2, 1.0, 0.66) * edge * 0.8;
    // Only the globe turns gold; the tile around it is already dissolving.
    float core_ = 1.0 - smoothstep(0.7, 1.0, reach);
    color = mix(color, vec3(1.0, 0.76, 0.42) * (0.75 + dot(color, vec3(0.5))), clamp(warm, 0.0, 1.0) * core_);

    float inside = 1.0 - smoothstep(0.93, 1.03, reach);
    float alpha = mix(1.0, inside, smoothstep(0.15, 0.75, dissolve)) * (1.0 - fade);
    gl_FragColor = vec4(color, max(alpha, edge * (1.0 - fade)));
    #include <colorspace_fragment>
  }
`
