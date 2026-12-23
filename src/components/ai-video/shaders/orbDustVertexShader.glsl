attribute float seed;
varying vec3 vC;
varying float vA;
void main(){
  vec3 n=normalize(position);
  n.xz=rot(uTime*0.16+seed*0.12)*n.xz;
  n.yz=rot(0.3)*n.yz;
  vec3 S=sunDir(uSun);
  float h=dot(n,S);
  float near=smoothstep(0.75-1.35*uLevel,1.05,h);
  float a=ns(n*2.6+vec3(0.0,uVoice*0.5,uTime*0.2)),b=ns(n*7.0-vec3(uVoice*1.3));
  // The voice lifts dust off the lit side.
  float lift=pow(a,2.0)*(0.1+0.72*uLevel)*near+pow(b,3.0)*uLevel*0.34*near+pow(seed,9.0)*(0.1+0.24*uLevel) +0.028*uLevel*sin(acos(clamp(h,-1.0,1.0))*15.0-uVoice*6.5);
  float radius=orbRadius(n.xy);
  vec3 P=n*(radius*(1.012+lift));
  // Hide dust behind the sphere.
  float hid=P.z<0.0?smoothstep(radius-0.01,radius+0.03,length(P.xy)):1.0;
  float edge=1.0-abs(n.z);
  vA=uDim*hid*(0.05+0.3*edge*edge+near*(0.3+0.6*uLevel))*(0.35+0.65*seed)*(0.75+0.25*sin(uTime*3.0+seed*40.0))*smoothstep(1.34,1.05,length(P.xy));
  vC=mix(vec3(0.45,0.68,1.0),mix(vec3(1.0,0.72,0.46),vec3(1.0,0.95,0.86),seed),smoothstep(0.3,0.95,h));
  gl_Position=vec4(P.xy/(1.1-P.z*0.05),0.0,1.0);
  gl_PointSize=uPointScale*(1.15+2.1*pow(seed,4.0)+0.5*n.z+1.0*near*uLevel);
}
