// The 3D view: the avatar's own meshes, with the drawing shown on one of them
// through that mesh's own UVs. The canvas covers a rectangle of UV space
// (printRect), the same rectangle the avatar's material uses, so a pixel lands
// on the same spot of the model here as it does in VRChat.
//
//   const view = createModelView(canvasElement, printCanvas, { modelUrl, printRect, bodyColor, handlers });
//   view.ready.then(() => view.traceIslands(context2d, width, height));
//
// handlers.paintStart(pixel)   pointer went down on the print ({x, y} in canvas pixels)
// handlers.paintMove(pixel)    pointer moved while painting (null when off the print);
//                              pixel.jump is true when the pointer crossed a seam, so the
//                              new spot is somewhere else on the canvas and no line should join them
// handlers.paintEnd()
// handlers.hover(pixel)        pointer moved without painting (null when off the print)

import * as THREE from 'three';
import { W, H } from './config.js';

// Reads the file written by tools/build-model.mjs.
async function loadModel(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url} (${response.status})`);
  const file = await response.arrayBuffer();
  const view = new DataView(file);
  if (new TextDecoder('latin1').decode(new Uint8Array(file, 0, 4)) !== 'SOM1') throw new Error(`${url} is not a model file`);
  const headerLength = view.getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 8, headerLength)));
  const data = 8 + headerLength;
  const scale = header.scale ?? 0.01; // metres per unit of the file

  return header.meshes.map((mesh) => {
    const packedPosition = new Uint16Array(file, data + mesh.position, mesh.vertices * 4);
    const packedNormal = new Int8Array(file, data + mesh.normal, mesh.vertices * 4);
    const packedUv = new Uint16Array(file, data + mesh.uv, mesh.vertices * 2);
    const position = new Float32Array(mesh.vertices * 3);
    const normal = new Float32Array(mesh.vertices * 3);
    const uv = new Float32Array(mesh.vertices * 2);
    for (let v = 0; v < mesh.vertices; v++) {
      for (let axis = 0; axis < 3; axis++) {
        position[v * 3 + axis] = (mesh.min[axis] + (packedPosition[v * 4 + axis] / 65535) * mesh.size[axis]) * scale;
        normal[v * 3 + axis] = packedNormal[v * 4 + axis] / 127;
      }
      uv[v * 2] = packedUv[v * 2] / 65535;
      uv[v * 2 + 1] = packedUv[v * 2 + 1] / 65535;
    }
    const Index = mesh.indexBytes === 4 ? Uint32Array : Uint16Array;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setIndex(new THREE.BufferAttribute(new Index(file, data + mesh.index, mesh.indices), 1));
    return { name: mesh.name, paint: mesh.paint, geometry };
  });
}

// Where the painted surface sits on the model, and how much room it takes.
//
// Other parts of a mesh can share the same stretch of UV space as the canvas,
// so this goes by where most of the surface is (the middle by area, and the
// spread that holds nearly all of it) rather than by a box around everything.
function findFrame(geometry, rect) {
  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  const index = geometry.getIndex();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const patches = [];
  let total = 0;
  for (let i = 0; i < index.count; i += 3) {
    const ia = index.getX(i);
    const ib = index.getX(i + 1);
    const ic = index.getX(i + 2);
    const u = (uv.getX(ia) + uv.getX(ib) + uv.getX(ic)) / 3;
    const v = (uv.getY(ia) + uv.getY(ib) + uv.getY(ic)) / 3;
    if (u < rect[0] || u > rect[0] + rect[2] || v < rect[1] || v > rect[1] + rect[3]) continue;
    a.fromBufferAttribute(position, ia);
    b.fromBufferAttribute(position, ib);
    c.fromBufferAttribute(position, ic);
    const area = b.clone().sub(a).cross(c.clone().sub(a)).length() / 2;
    if (!area) continue;
    patches.push({ area, center: a.clone().add(b).add(c).divideScalar(3) });
    total += area;
  }
  if (!patches.length) return null;

  // The value below which the given share of the surface lies.
  const quantile = (values, share) => {
    const sorted = values.map((value, i) => [value, patches[i].area]).sort((p, q) => p[0] - q[0]);
    let seen = 0;
    for (const [value, area] of sorted) {
      seen += area;
      if (seen >= total * share) return value;
    }
    return sorted.at(-1)[0];
  };
  const center = new THREE.Vector3(...['x', 'y', 'z'].map((axis) => quantile(patches.map((patch) => patch.center[axis]), 0.5)));
  return {
    center,
    halfWidth: quantile(patches.map((patch) => Math.abs(patch.center.x - center.x)), 0.98),
    halfHeight: quantile(patches.map((patch) => Math.abs(patch.center.y - center.y)), 0.98),
  };
}

export function createModelView(canvas, printCanvas, { modelUrl, printRect, bodyColor, handlers }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 30);

  scene.add(new THREE.HemisphereLight(0xffffff, 0xb9b2a6, 1.5));
  const sun = new THREE.DirectionalLight(0xffffff, 1.9);
  sun.position.set(1.4, 2.2, 3);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xffffff, 0.5);
  fill.position.set(-2, 0.5, -2.5);
  scene.add(fill);

  // The pivot sits at the height of the painted surface, so turning keeps it in view.
  const model = new THREE.Group();
  const pivot = new THREE.Group();
  pivot.add(model);
  scene.add(pivot);

  // The print canvas, stretched over the print rectangle: uv * repeat + offset runs 0..1 across it.
  const texture = new THREE.CanvasTexture(printCanvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.premultiplyAlpha = true;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  texture.repeat.set(1 / printRect[2], 1 / printRect[3]);
  texture.offset.set(-printRect[0] / printRect[2], -printRect[1] / printRect[3]);

  const paintMaterial = new THREE.MeshStandardMaterial({ color: new THREE.Color(bodyColor), roughness: 0.85, map: texture });
  paintMaterial.onBeforeCompile = (shader) => {
    // Lay the print over the body colour, and only inside the rectangle.
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
      #ifdef USE_MAP
        vec4 printColor = texture2D( map, vMapUv );
        float insidePrint = step( 0.0, vMapUv.x ) * step( vMapUv.x, 1.0 ) * step( 0.0, vMapUv.y ) * step( vMapUv.y, 1.0 );
        diffuseColor.rgb = diffuseColor.rgb * ( 1.0 - printColor.a * insidePrint ) + printColor.rgb * insidePrint;
      #endif
    `);
  };
  const otherMaterial = new THREE.MeshStandardMaterial({ color: new THREE.Color(bodyColor), roughness: 0.7 });

  let paintMesh = null;
  let yaw = 0;
  let pitch = 0.04;
  let frame = { halfWidth: 0.5, halfHeight: 0.5 }; // what has to fit in view; set once the model is in
  let zoom = 1;
  let dirty = true;
  let scheduled = false;

  function render() {
    scheduled = false;
    if (!dirty) return;
    dirty = false;
    pivot.rotation.set(pitch, yaw, 0);
    // Far enough back to fit the painted surface both ways, with some room around it.
    const half = Math.max(frame.halfHeight, frame.halfWidth / camera.aspect) * 1.3;
    const distance = (half / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) * zoom;
    // Aim a little low, which lifts the model clear of the hint along the bottom edge.
    const drop = half * zoom * 0.14;
    camera.position.set(0, -drop, distance);
    camera.lookAt(0, -drop, 0);
    renderer.render(scene, camera);
  }

  function invalidate() {
    dirty = true;
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(render);
    }
  }

  function resize() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    invalidate();
  }

  const ready = loadModel(modelUrl).then((meshes) => {
    for (const { paint, geometry } of meshes) {
      const mesh = new THREE.Mesh(geometry, paint ? paintMaterial : otherMaterial);
      model.add(mesh);
      if (paint) paintMesh = mesh;
    }
    if (paintMesh) {
      const found = findFrame(paintMesh.geometry, printRect);
      if (found) {
        frame = found;
        // Turn around the body's middle line at that height, not around the surface itself.
        model.position.set(0, -found.center.y, 0);
      }
    }
    canvas.classList.add('loaded');
    invalidate();
  });
  ready.catch((error) => {
    console.error(error);
    canvas.classList.add('failed');
  });

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

  function pick(event) {
    if (!paintMesh) return null;
    const box = canvas.getBoundingClientRect();
    pointer.set(((event.clientX - box.left) / box.width) * 2 - 1, -((event.clientY - box.top) / box.height) * 2 + 1);
    pivot.rotation.set(pitch, yaw, 0);
    pivot.updateMatrixWorld(true);
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(model.children, false);
    // Only the nearest surface counts, so nothing can be painted through the body.
    if (!hits.length || hits[0].object !== paintMesh || !hits[0].uv) return null;
    const u = (hits[0].uv.x - printRect[0]) / printRect[2];
    const v = (hits[0].uv.y - printRect[1]) / printRect[3];
    if (u < 0 || u > 1 || v < 0 || v > 1) return null;
    return {
      x: Math.min(W - 1, Math.floor(u * W)),
      y: Math.min(H - 1, Math.floor((1 - v) * H)),
      point: paintMesh.worldToLocal(hits[0].point.clone()),
      pixelSize: pixelSizeAt(hits[0].face),
    };
  }

  // How many metres of surface one canvas pixel covers on the given triangle.
  const corners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  function pixelSizeAt(face) {
    const position = paintMesh.geometry.getAttribute('position');
    const uv = paintMesh.geometry.getAttribute('uv');
    const [a, b, c] = [face.a, face.b, face.c];
    corners[0].fromBufferAttribute(position, a);
    corners[1].fromBufferAttribute(position, b).sub(corners[0]);
    corners[2].fromBufferAttribute(position, c).sub(corners[0]);
    const area = corners[1].cross(corners[2]).length();
    const uvArea = Math.abs((uv.getX(b) - uv.getX(a)) * (uv.getY(c) - uv.getY(a)) - (uv.getX(c) - uv.getX(a)) * (uv.getY(b) - uv.getY(a)));
    return uvArea ? Math.sqrt(area / uvArea) * Math.max(printRect[2] / W, printRect[3] / H) : 0;
  }

  // Neighbouring spots on the model can be far apart on the canvas: the mesh is
  // cut into pieces that are laid out separately. A step that covers much more
  // canvas than the surface it crossed has gone over such a cut.
  let lastPick = null;
  function markJump(pixel) {
    if (pixel && lastPick && pixel.pixelSize) {
      const expected = pixel.point.distanceTo(lastPick.point) / pixel.pixelSize;
      pixel.jump = Math.hypot(pixel.x - lastPick.x, pixel.y - lastPick.y) > expected * 2.5 + 3;
    }
    lastPick = pixel;
    return pixel;
  }

  let mode = null; // 'paint' | 'turn'
  let lastX = 0;
  let lastY = 0;

  canvas.addEventListener('pointerdown', (event) => {
    // The right mouse button always turns the model, also over the painted surface.
    const turnOnly = event.pointerType === 'mouse' && event.button === 2;
    if (event.pointerType === 'mouse' && event.button !== 0 && !turnOnly) return;
    canvas.setPointerCapture(event.pointerId);
    const pixel = turnOnly ? null : pick(event);
    if (pixel) {
      mode = 'paint';
      lastPick = pixel;
      handlers.paintStart(pixel);
    } else {
      mode = 'turn';
      lastX = event.clientX;
      lastY = event.clientY;
      canvas.classList.add('turning');
    }
  });

  canvas.addEventListener('pointermove', (event) => {
    if (mode === 'paint') {
      handlers.paintMove(markJump(pick(event)));
    } else if (mode === 'turn') {
      yaw += (event.clientX - lastX) * 0.01;
      pitch = THREE.MathUtils.clamp(pitch + (event.clientY - lastY) * 0.006, -0.6, 0.7);
      lastX = event.clientX;
      lastY = event.clientY;
      invalidate();
    } else if (event.pointerType === 'mouse') {
      const pixel = pick(event);
      canvas.classList.toggle('over-print', Boolean(pixel));
      handlers.hover(pixel);
    }
  });

  function release() {
    if (mode === 'paint') handlers.paintEnd();
    mode = null;
    canvas.classList.remove('turning');
  }
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', () => {
    if (!mode) handlers.hover(null);
  });

  canvas.addEventListener('contextmenu', (event) => event.preventDefault());

  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    zoom = THREE.MathUtils.clamp(zoom * Math.exp(event.deltaY * 0.0012), 0.3, 2.6);
    invalidate();
  }, { passive: false });

  new ResizeObserver(resize).observe(canvas);
  resize();

  return {
    // Settles once the model is in.
    ready,
    // Adds the outline of every painted triangle, laid flat in the canvas's
    // own space (width x height), to a 2D context's current path.
    traceIslands(context, width, height) {
      if (!paintMesh) return;
      const uv = paintMesh.geometry.getAttribute('uv');
      const index = paintMesh.geometry.getIndex();
      const x = (i) => ((uv.getX(i) - printRect[0]) / printRect[2]) * width;
      const y = (i) => (1 - (uv.getY(i) - printRect[1]) / printRect[3]) * height;
      for (let i = 0; i < index.count; i += 3) {
        const [ia, ib, ic] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
        context.moveTo(x(ia), y(ia));
        context.lineTo(x(ib), y(ib));
        context.lineTo(x(ic), y(ic));
        context.closePath();
      }
    },
    // Call after the print canvas has been redrawn.
    printChanged() {
      texture.needsUpdate = true;
      invalidate();
    },
    faceFront() {
      yaw = 0;
      pitch = 0.04;
      zoom = 1;
      invalidate();
    },
    resize,
  };
}
