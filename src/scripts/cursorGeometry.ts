import * as THREE from 'three';

export interface CursorRig {
  group: THREE.Group;
  bodyGroup: THREE.Group;
  tipGlow: THREE.Mesh;
  tipGlowMat: THREE.MeshStandardMaterial;
  nozzleLight: THREE.PointLight;
  dispose: () => void;
}

/**
 * Generates the exact sleek rounded-delta pointer silhouette: smooth rounded tip,
 * taut clean flanks, rounded wingtips, and a gentle graceful concave back curve.
 * Oriented nose-up (+Y). This is the ONLY true 3D object on the entire website,
 * tuned strictly to the 3-color palette:
 * - Snow (#f5f3f0) satin porcelain face plates
 * - Subtle light black (#262529) extruded dark-chrome slab casing & rim
 * - Subtle red (#c8433b) signature nose edge glint & combustion bounce light
 */
function createCursorShape(scale = 1): THREE.Shape {
  const s = new THREE.Shape();
  const k = scale;

  s.moveTo(0.24 * k, 1.24 * k);
  s.quadraticCurveTo(0 * k, 1.56 * k, -0.24 * k, 1.24 * k);
  s.bezierCurveTo(-0.60 * k, 0.62 * k, -0.96 * k, -0.06 * k, -1.16 * k, -0.58 * k);
  s.quadraticCurveTo(-1.30 * k, -0.96 * k, -0.92 * k, -0.82 * k);
  s.bezierCurveTo(-0.46 * k, -0.62 * k, -0.20 * k, -0.44 * k, 0 * k, -0.44 * k);
  s.bezierCurveTo(0.20 * k, -0.44 * k, 0.46 * k, -0.62 * k, 0.92 * k, -0.82 * k);
  s.quadraticCurveTo(1.30 * k, -0.96 * k, 1.16 * k, -0.58 * k);
  s.bezierCurveTo(0.96 * k, -0.06 * k, 0.60 * k, 0.62 * k, 0.24 * k, 1.24 * k);

  return s;
}

export function createCursorRig(isSoftwareGl: boolean): CursorRig {
  const disposables: Array<{ dispose: () => void }> = [];
  const group = new THREE.Group();
  const bodyGroup = new THREE.Group();
  group.add(bodyGroup);

  // 1. Thick solid subtle-black extruded dark-chrome outer casing
  const casingShape = createCursorShape(1.0);
  const casingDepth = 0.44;
  const casingGeo = new THREE.ExtrudeGeometry(casingShape, {
    depth: casingDepth,
    bevelEnabled: true,
    bevelThickness: 0.068,
    bevelSize: 0.062,
    bevelSegments: isSoftwareGl ? 6 : 12,
    curveSegments: isSoftwareGl ? 12 : 28,
  });
  casingGeo.translate(0, 0, -casingDepth / 2);
  casingGeo.computeVertexNormals();

  const casingMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#262529'),
    metalness: 0.92,
    roughness: 0.09,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 2.15,
  });
  const casingMesh = new THREE.Mesh(casingGeo, casingMat);
  bodyGroup.add(casingMesh);
  disposables.push(casingGeo, casingMat);

  // 2. Crisp tubular glossy dark-chrome bevel rim catching snow reflections
  const rimPts3D = createCursorShape(1.0).getSpacedPoints(180).map((p) => new THREE.Vector3(p.x, p.y, 0));
  rimPts3D.pop();
  const rimCurve = new THREE.CatmullRomCurve3(rimPts3D, true, 'centripetal');
  const rimGeo = new THREE.TubeGeometry(rimCurve, isSoftwareGl ? 88 : 150, 0.044, isSoftwareGl ? 8 : 14, true);
  const rimMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#262529'),
    metalness: 0.96,
    roughness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.025,
    envMapIntensity: 2.45,
  });
  const frontRim = new THREE.Mesh(rimGeo, rimMat);
  frontRim.position.z = casingDepth / 2 + 0.045;
  const backRim = new THREE.Mesh(rimGeo, rimMat);
  backRim.position.z = -(casingDepth / 2 + 0.045);
  bodyGroup.add(frontRim, backRim);
  disposables.push(rimGeo, rimMat);

  // 3. Satin-gloss snow porcelain front & back face plates cleanly inset inside the rim
  const faceShape = createCursorShape(0.945);
  const faceGeo = new THREE.ExtrudeGeometry(faceShape, {
    depth: 0.026,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.01,
    bevelSegments: 5,
    curveSegments: isSoftwareGl ? 12 : 28,
  });
  faceGeo.translate(0, 0, -0.013);
  faceGeo.computeVertexNormals();

  const faceMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#f5f3f0'),
    metalness: 0.02,
    roughness: 0.17,
    clearcoat: 0.68,
    clearcoatRoughness: 0.11,
    envMapIntensity: 0.6,
  });
  const frontFace = new THREE.Mesh(faceGeo, faceMat);
  frontFace.position.z = casingDepth / 2 + 0.064;
  const backFace = new THREE.Mesh(faceGeo, faceMat);
  backFace.position.z = -(casingDepth / 2 + 0.064);
  bodyGroup.add(frontFace, backFace);
  disposables.push(faceGeo, faceMat);

  // 4. Subtle red edge glint on the dark-chrome chamfer near the nose tip
  const tipGlowGeo = new THREE.CapsuleGeometry(0.014, 0.24, 6, 12);
  const tipGlowMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#c8433b'),
    emissive: new THREE.Color('#c8433b'),
    emissiveIntensity: 0.9,
    roughness: 0.2,
    metalness: 0.12,
  });
  const tipGlow = new THREE.Mesh(tipGlowGeo, tipGlowMat);
  tipGlow.position.set(-0.32, 1.06, casingDepth / 2 + 0.056);
  tipGlow.rotation.z = -0.49;
  bodyGroup.add(tipGlow);
  disposables.push(tipGlowGeo, tipGlowMat);

  // 5. Dynamic subtle-red combustion PointLight bouncing crisp red reflections onto the 3D dark-chrome flanks
  const nozzleLight = new THREE.PointLight('#c8433b', 0, 26, 1.45);
  nozzleLight.position.set(0, -0.78, 0.95);
  bodyGroup.add(nozzleLight);

  return {
    group,
    bodyGroup,
    tipGlow,
    tipGlowMat,
    nozzleLight,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
