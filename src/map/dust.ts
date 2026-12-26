import { colors, inks } from "./space-model";
export type Camera = {
  pivot: Float32Array;
  w: number;
  h: number;
  dpr: number;
  cx: number;
  cy: number;
  r: number;
  ca: number;
  sa: number;
  cb: number;
  sb: number;
  brain: number;
  amount: number;
  dark: boolean;
  time: number;
};
export function cloudLayer(canvas: HTMLCanvasElement, points: Float32Array) {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: false,
    premultipliedAlpha: true,
  });
  if (!gl) return null;
  const program = gl.createProgram()!;
  function add(type: number, body: string) {
    const s = gl!.createShader(type)!;
    gl!.shaderSource(s, "#version 300 es\n" + body);
    gl!.compileShader(s);
    if (!gl!.getShaderParameter(s, gl!.COMPILE_STATUS))
      throw Error(gl!.getShaderInfoLog(s) || "Shader");
    gl!.attachShader(program, s);
    gl!.deleteShader(s);
  }
  add(
    gl.VERTEX_SHADER,
    `
 in vec3 a;in vec3 b;in vec3 attr;
 uniform vec4 rot;uniform vec4 box;uniform vec4 mode;
 uniform vec3 pivot;uniform vec3 tint[8]; uniform vec2 light;
 out vec4 color;
 void main(){
 vec3 p=mix(a,b,mode.y)-pivot;
 float x=rot.x*p.x+rot.y*p.z;
 float z=rot.x*p.z-rot.y*p.x;
 float y=rot.z*p.y-rot.w*z;
 z=rot.w*p.y+rot.z*z;
 float f=3.8/(3.8-z);
 vec2 pos=box.zw+mode.x*vec2(x,y)*f;
 gl_Position=vec4((pos/box.xy*2.-1.)*vec2(1.,-1.),0.,1.);
 gl_PointSize=clamp(mode.z*f*(.72+attr.z*1.12)*clamp(sqrt(mode.x/370.),.83,1.75),1.,7.);
 vec3 rgb=mix(tint[int(attr.x)],tint[int(attr.y)],mode.y);
 float pulse=.89+.11*sin(light.y+attr.z*155.);
 color=vec4(rgb,mode.w*(.26+.61*attr.z)*clamp(.86+z*.47,.2,1.2)*pulse*light.x);
 }`,
  );
  add(
    gl.FRAGMENT_SHADER,
    `
 precision mediump float;
 in vec4 color;out vec4 pixel;
 void main(){
 vec2 v=gl_PointCoord-.5;
 float alpha=color.a*(1.-smoothstep(.02,.26,dot(v,v)));
 pixel=vec4(color.rgb*alpha,alpha);
 }`,
  );
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw Error("WebGL link");
  gl.useProgram(program);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
  ["a", "b", "attr"].forEach((name, i) => {
    const loc = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 36, i * 12);
  });
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const box = uniform("box"),
    rot = uniform("rot"),
    mode = uniform("mode"),
    light = uniform("light"),
    pivot = uniform("pivot"),
    tint = uniform("tint[0]");
  gl.enable(gl.BLEND);
  let dark: boolean | undefined;
  return {
    draw(c: Camera) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (dark !== c.dark) {
        dark = c.dark;
        gl.uniform3fv(
          tint,
          (dark ? colors : inks).flatMap((h) =>
            [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255),
          ),
        );
        gl.blendFuncSeparate(
          gl.ONE,
          dark ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA,
          gl.ONE,
          gl.ONE_MINUS_SRC_ALPHA,
        );
      }
      gl.uniform3fv(pivot, c.pivot);
      gl.uniform4f(box, c.w, c.h, c.cx, c.cy);
      gl.uniform4f(rot, c.ca, c.sa, c.cb, c.sb);
      gl.uniform4f(mode, c.r, c.brain, c.dpr * (c.dark ? 1.36 : 1.1), c.amount);
      gl.uniform2f(light, c.dark ? 1 : 0.85, c.time);
      if (c.amount > 0.001) gl.drawArrays(gl.POINTS, 0, points.length / 9);
    },
    dispose() {
      gl.deleteBuffer(buf);
      gl.deleteProgram(program);
    },
  };
}
