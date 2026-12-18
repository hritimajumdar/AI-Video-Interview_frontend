uniform float uTime;
uniform float uAmplitude;
uniform float uRms;
uniform float uBass;
uniform float uMid;
uniform float uTreble;
uniform float uSpeaking;
uniform float uIdle;
uniform float uDim;
uniform vec3 uColorCore;
uniform vec3 uColorCyan;
uniform vec3 uColorViolet;
uniform vec3 uColorMagenta;
uniform vec3 uColorHighlight;

varying vec3 vNormalW;
varying vec3 vWorldPos;
varying float vDisplacement;
varying float vFresnel;

void main() {
  vec3 N = normalize(vNormalW);
  vec3 V = normalize(cameraPosition - vWorldPos);

  // Two soft lights for a liquid-glass feel.
  vec3 L1 = normalize(vec3(0.45, 0.8, 0.55));
  vec3 L2 = normalize(vec3(-0.7, 0.2, 0.4));
  float diff1 = max(dot(N, L1), 0.0);
  float diff2 = max(dot(N, L2), 0.0);

  vec3 H1 = normalize(L1 + V);
  float spec1 = pow(max(dot(N, H1), 0.0), 90.0);
  float spec2 = pow(max(dot(N, normalize(L2 + V)), 0.0), 40.0);

  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.0);
  float fresnelWide = pow(1.0 - max(dot(N, V), 0.0), 2.2);

  // Base gradient driven by normal direction + displacement.
  float t = clamp(N.y * 0.5 + 0.5 + vDisplacement * 0.35, 0.0, 1.0);
  float angle = atan(N.z, N.x) / 6.28318 + 0.5;
  float flow = 0.5 + 0.5 * sin(uTime * 0.35 + angle * 8.0 + vDisplacement * 4.0);

  vec3 colorA = mix(uColorCore, uColorViolet, smoothstep(0.15, 0.9, t));
  vec3 colorB = mix(uColorCyan, uColorMagenta, smoothstep(0.1, 0.95, flow));
  vec3 base = mix(colorA, colorB, 0.45 + 0.15 * sin(uTime * 0.2));

  // Inner luminosity.
  float inner = (0.35 + 0.65 * diff1) * (0.75 + uRms * 0.6);
  vec3 lit = base * (0.35 + inner) + uColorCyan * diff2 * 0.12;

  // Iridescent rim (magenta/violet/cyan) with speaking emphasis.
  vec3 rimColor = mix(uColorMagenta, uColorCyan, clamp(flow + uMid * 0.2, 0.0, 1.0));
  rimColor = mix(rimColor, uColorViolet, 0.25);
  float rimStrength = (0.35 + uSpeaking * 0.35 + uAmplitude * 0.25);
  lit += rimColor * fresnel * rimStrength;
  lit += uColorCore * fresnelWide * 0.18;

  // Specular highlights (treble shimmer).
  float shimmer = (0.06 + uTreble * 0.35 + uSpeaking * 0.12);
  lit += uColorHighlight * spec1 * (0.7 + shimmer);
  lit += vec3(0.7, 0.9, 1.0) * spec2 * (0.12 + uTreble * 0.2);

  // Subtle top glow / internal bloom feel.
  float topGlow = smoothstep(0.2, 1.0, N.y) * (0.06 + uRms * 0.12);
  lit += uColorCyan * topGlow;

  // Tone shaping to keep it rich on dark backgrounds.
  lit = clamp(lit, 0.0, 1.5);
  lit = pow(lit, vec3(0.95));
  // uDim fades the orb for disconnected/connecting states (1 = normal).
  float dim = clamp(uDim, 0.0, 1.0);
  lit *= mix(0.35, 1.0, dim);
  float alpha = mix(0.18, 0.96, dim);

  gl_FragColor = vec4(lit, alpha);
}
