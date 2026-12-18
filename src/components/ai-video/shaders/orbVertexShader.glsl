uniform float uTime;
uniform float uAmplitude;
uniform float uRms;
uniform float uBass;
uniform float uMid;
uniform float uTreble;
uniform float uSpeaking;
uniform float uIdle;

varying vec3 vNormalW;
varying vec3 vWorldPos;
varying float vDisplacement;
varying float vFresnel;

//
// Ashima-style 3D simplex noise (compact, webgl-safe)
//
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 10.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);

  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);

  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);

  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;

  i = mod289(i);
  vec4 p = permute(
    permute(
      permute(i.z + vec4(0.0, i1.z, i2.z, 1.0))
      + i.y + vec4(0.0, i1.y, i2.y, 1.0)
    )
    + i.x + vec4(0.0, i1.x, i2.x, 1.0)
  );

  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;

  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);

  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);

  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);

  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);

  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));

  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;

  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);

  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x;
  p1 *= norm.y;
  p2 *= norm.z;
  p3 *= norm.w;

  vec4 m = max(0.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 105.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

float fbm(vec3 p) {
  float value = 0.0;
  float amp = 0.55;
  float freq = 1.0;
  for (int i = 0; i < 4; i++) {
    value += amp * snoise(p * freq);
    freq *= 1.9;
    amp *= 0.55;
  }
  return value;
}

void main() {
  vec3 n = normalize(normal);

  float tIdle = uTime * (0.28 + uIdle * 0.18);
  float tSpeak = uTime * (0.75 + uRms * 1.1);

  // Large slow organic body motion (bass-driven).
  float base = fbm(n * 1.35 + vec3(tIdle * 0.6, tIdle * 0.45, tIdle * 0.3));
  float bassWarp = fbm(n * 1.1 + vec3(0.0, tSpeak * 0.4, tSpeak * 0.2));

  // Mid-frequency surface waves.
  float waves = snoise(n * 3.2 + vec3(tSpeak * 1.4, tIdle * 0.8, tSpeak * 0.6));
  float waves2 = snoise(n * 5.5 - vec3(tSpeak * 1.1, 0.0, tSpeak * 0.9));

  float idleBreath = 0.035 * sin(uTime * 1.2) + 0.02 * sin(uTime * 0.7 + 1.3);

  float displacement =
    idleBreath +
    base * (0.10 + uIdle * 0.06) +
    bassWarp * (0.06 + uBass * 0.28) +
    waves * (0.02 + uMid * 0.16) +
    waves2 * (0.01 + uMid * 0.08);

  // Overall expansion from amplitude/rms/speaking.
  float expansion = 1.0 + (uAmplitude * 0.16) + (uRms * 0.10) + (uSpeaking * 0.05);

  vec3 displaced = n * (1.0 + displacement) * expansion;

  // Approximate normal from displaced position direction (good enough for smooth sphere deformation).
  vec3 displacedNormal = normalize(displaced);

  vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
  vec4 mvPosition = viewMatrix * worldPos;

  vWorldPos = worldPos.xyz;
  vNormalW = normalize(mat3(modelMatrix) * displacedNormal);
  vDisplacement = displacement;

  vec3 viewDir = normalize(cameraPosition - worldPos.xyz);
  vFresnel = pow(1.0 - max(dot(vNormalW, viewDir), 0.0), 3.0);

  gl_Position = projectionMatrix * mvPosition;
}
