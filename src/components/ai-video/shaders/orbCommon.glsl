// Shared by the orb body and the dust so the sunrise and ripples stay aligned.
uniform float uTime, uVoice, uLevel, uBass, uSun, uDim, uPointScale;
const float R = 0.74;
float h31(vec3 p){
  p=fract(p*0.1031);
  p+=dot(p,p.zyx+31.32);
  return fract((p.x+p.y)*p.z);
}
float ns(vec3 p){
  vec3 i=floor(p),f=fract(p);
  f=f*f*f*(f*(f*6.0-15.0)+10.0);
  return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y), mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z);
}
mat2 rot(float a){
  float c=cos(a),s=sin(a);
  return mat2(c,-s,s,c);
}
vec3 sunDir(float s){
  float a=-1.95+s;
  return normalize(vec3(cos(a),sin(a),0.12));
}
// The voice swells the sphere and makes its edge vibrate.
float orbRadius(vec2 p){
  float a=atan(p.y,p.x);
  float shake=sin(a*6.0+uVoice*9.0)*0.6+sin(a*11.0-uVoice*13.0)*0.4;
  return R+0.05*uLevel+0.02*uBass+0.014*uLevel*uLevel*shake;
}
