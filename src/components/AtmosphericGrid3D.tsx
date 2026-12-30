import React, { useMemo, useRef, useState, useEffect } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, Html, Line, Environment, Lightformer } from '@react-three/drei';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { Maximize2, RotateCcw, ZoomIn, SlidersHorizontal, Pencil, Ban, Layers } from 'lucide-react';
import { formatINR, formatSignedINR } from '../utils/currency';
import type { CategoryBreakdownItem, ThemeConfig, Transaction } from '../types';

export interface SpatialMotionState {
  pointerX: number;
  pointerY: number;
  scrollProgress: number;
}

interface ClusterGroup {
  category: string;
  color: string;
  type: 'income' | 'expense';
  pos: [number, number, number];
  total: number;
  transactions: Transaction[];
}

interface AtmosphericGrid3DProps {
  transactions: Transaction[];
  categoryBreakdown: CategoryBreakdownItem[];
  zoomThreshold: number;
  onZoomThresholdChange: (next: number) => void;
  selectedCategory: string | null;
  onSelectCategory: (cat: string | null) => void;
  onEditTransaction: (tx: Transaction) => void;
  onVoidTransaction: (tx: Transaction) => void;
  theme: ThemeConfig;
  netBalance: number;
  dailyPacePct: number;
  motionRef: React.MutableRefObject<SpatialMotionState>;
  showDock?: boolean;
}

const FLOOR_Y = -2.0;

function computeRectLatticeOffset(index: number, total: number): [number, number, number] {
  if (total <= 1) return [0, 0.55, 0];
  const cols = total <= 2 ? 2 : Math.min(3, Math.ceil(Math.sqrt(total)));
  const rows = Math.ceil(total / cols);
  const row = Math.floor(index / cols);
  const col = index % cols;
  const x = (col - (cols - 1) / 2) * 3.15;
  const y = ((rows - 1) / 2 - row) * 1.55 + 0.35;
  return [x, y, 0];
}

const TERRAIN_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec2 uPointer;
  uniform float uTimePhase;
  uniform vec2 uShockOrigin;
  uniform float uShockTime;
  varying vec3 vWorldPos;
  varying float vWave;
  varying float vCursorProximity;
  varying float vShockWave;

  void main() {
    vec3 pos = position;
    vec4 worldBase = modelMatrix * vec4(pos, 1.0);

    float distOrigin = length(worldBase.xz);
    float speedMult = 1.0 + uTimePhase * 0.45;
    float wave1 = sin(worldBase.x * 0.28 + uTime * 0.65 * speedMult) * cos(worldBase.z * 0.28 - uTime * 0.45 * speedMult) * 0.26;
    float wave2 = sin(distOrigin * 0.45 - uTime * 0.9 * speedMult) * 0.16;

    vec2 cursorWorld = vec2(uPointer.x * 13.0, -uPointer.y * 10.0);
    float dCursor = length(worldBase.xz - cursorWorld);
    float cursorLift = exp(-dCursor * dCursor * 0.04) * 0.68;

    float shockAge = max(0.0, uTime - uShockTime);
    float shockRadius = shockAge * 14.0;
    float dShock = abs(length(worldBase.xz - uShockOrigin) - shockRadius);
    float shockRing = exp(-dShock * dShock * 0.45) * exp(-shockAge * 1.15) * 0.65;

    float fadeEdge = smoothstep(26.0, 4.0, distOrigin);
    float displacement = (wave1 + wave2 + cursorLift + shockRing + uTimePhase * 0.35 * cos(distOrigin * 0.22)) * fadeEdge;

    pos.z += displacement;
    vec4 finalWorld = modelMatrix * vec4(pos, 1.0);
    vWorldPos = finalWorld.xyz;
    vWave = displacement;
    vCursorProximity = exp(-dCursor * 0.15);
    vShockWave = shockRing;

    gl_Position = projectionMatrix * viewMatrix * finalWorld;
  }
`;

const TERRAIN_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uAccent;
  uniform vec3 uAccentSecondary;
  uniform vec3 uBgColor;
  varying vec3 vWorldPos;
  varying float vWave;
  varying float vCursorProximity;
  varying float vShockWave;

  float gridFactor(vec2 coord, float scale, float width) {
    vec2 scaled = coord / scale;
    vec2 grid = abs(fract(scaled - 0.5) - 0.5) / (fwidth(scaled) * width);
    float line = min(grid.x, grid.y);
    return 1.0 - min(line, 1.0);
  }

  void main() {
    float dist = length(vWorldPos.xz);
    float radialFade = smoothstep(27.0, 5.5, dist);

    float majorGrid = gridFactor(vWorldPos.xz, 3.0, 1.15);
    float minorGrid = gridFactor(vWorldPos.xz, 1.0, 0.85) * 0.32;

    vec2 cell = abs(fract(vWorldPos.xz / 3.0 - 0.5) - 0.5);
    float nodeDot = smoothstep(0.06, 0.015, length(cell));

    vec3 baseCol = mix(uBgColor, uAccent * 0.28, clamp(vWave * 0.7 + 0.12, 0.0, 1.0));
    vec3 lineCol = mix(uAccent * 0.48, uAccentSecondary, vCursorProximity * 0.68);

    vec3 col = baseCol;
    col += lineCol * (minorGrid * 0.35 + majorGrid * 0.58);
    col += mix(uAccent, vec3(0.95), 0.35) * nodeDot * (0.35 + vCursorProximity * 0.65);
    col += uAccent * vCursorProximity * 0.22;
    col += mix(uAccent, vec3(1.0), 0.4) * vShockWave * 0.85;

    float alpha = radialFade * (0.28 + majorGrid * 0.42 + minorGrid * 0.2 + nodeDot * 0.35 + vCursorProximity * 0.24 + vShockWave * 0.45);
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.94));
  }
`;

// Interactive 4D GLSL Shader Topography Field reacting to time, phase scrubber, & cursor shockwaves
const FinancialWaveField: React.FC<{
  theme: ThemeConfig;
  motionRef: React.MutableRefObject<SpatialMotionState>;
  timePhase: number;
  shockRef: React.MutableRefObject<{ x: number; z: number; time: number }>;
}> = ({ theme, motionRef, timePhase, shockRef }) => {
  const matRef = useRef<THREE.ShaderMaterial>(null);
  const pointerSmooth = useRef(new THREE.Vector2(0, 0));

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPointer: { value: new THREE.Vector2(0, 0) },
      uTimePhase: { value: 0 },
      uShockOrigin: { value: new THREE.Vector2(0, 0) },
      uShockTime: { value: -20 },
      uAccent: { value: new THREE.Color(theme.accent) },
      uAccentSecondary: { value: new THREE.Color(theme.accentSecondary) },
      uBgColor: { value: new THREE.Color(theme.bgDeep) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    if (!matRef.current) return;
    matRef.current.uniforms.uAccent.value.set(theme.accent);
    matRef.current.uniforms.uAccentSecondary.value.set(theme.accentSecondary);
    matRef.current.uniforms.uBgColor.value.set(theme.bgDeep);
  }, [theme]);

  useFrame((state, delta) => {
    if (!matRef.current) return;
    const elapsed = state.clock.elapsedTime;
    matRef.current.uniforms.uTime.value = elapsed;
    const alpha = 1 - Math.exp(-delta * 6.5);
    pointerSmooth.current.x += (motionRef.current.pointerX - pointerSmooth.current.x) * alpha;
    pointerSmooth.current.y += (motionRef.current.pointerY - pointerSmooth.current.y) * alpha;
    matRef.current.uniforms.uPointer.value.copy(pointerSmooth.current);
    matRef.current.uniforms.uTimePhase.value += (timePhase - matRef.current.uniforms.uTimePhase.value) * alpha;
    matRef.current.uniforms.uShockOrigin.value.set(shockRef.current.x, shockRef.current.z);
    matRef.current.uniforms.uShockTime.value = shockRef.current.time;
  });

  return (
    <mesh
      position={[0, FLOOR_Y, 0]}
      rotation={[-Math.PI / 2, 0, 0]}
      onPointerDown={(e) => {
        shockRef.current = {
          x: e.point.x,
          z: e.point.z,
          time: performance.now() * 0.001,
        };
      }}
    >
      <planeGeometry args={[56, 56, 88, 88]} />
      <shaderMaterial
        ref={matRef}
        vertexShader={TERRAIN_VERTEX_SHADER}
        fragmentShader={TERRAIN_FRAGMENT_SHADER}
        uniforms={uniforms}
        transparent
        depthWrite={false}
      />
    </mesh>
  );
};

// GPU Instanced Particle Packets flowing along 3D Bezier curves between Capital Core and Categories
const PACKETS_PER_CLUSTER = 4;

const CapitalFlowSystem: React.FC<{
  clusters: ClusterGroup[];
  selectedCategory: string | null;
}> = ({ clusters, selectedCategory }) => {
  const instancedRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const pointTmp = useMemo(() => new THREE.Vector3(), []);
  const nextTmp = useMemo(() => new THREE.Vector3(), []);

  const flowPaths = useMemo(() => {
    const coreOrigin = new THREE.Vector3(0, FLOOR_Y + 0.9, 0);
    return clusters.map((cluster, idx) => {
      const target = new THREE.Vector3(cluster.pos[0], cluster.pos[1], cluster.pos[2]);
      const mid = coreOrigin.clone().lerp(target, 0.5);
      const archLift = 1.65 + (idx % 3) * 0.35;
      mid.y += archLift;
      const curve = new THREE.QuadraticBezierCurve3(coreOrigin, mid, target);
      const points = curve.getPoints(32).map((p) => [p.x, p.y, p.z] as [number, number, number]);
      return {
        cluster,
        curve,
        points,
        color: new THREE.Color(cluster.color),
      };
    });
  }, [clusters]);

  const totalPackets = flowPaths.length * PACKETS_PER_CLUSTER;

  useEffect(() => {
    const mesh = instancedRef.current;
    if (!mesh || totalPackets === 0) return;
    flowPaths.forEach((fp, cIdx) => {
      for (let p = 0; p < PACKETS_PER_CLUSTER; p++) {
        mesh.setColorAt(cIdx * PACKETS_PER_CLUSTER + p, fp.color);
      }
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [flowPaths, totalPackets]);

  useFrame((state) => {
    const mesh = instancedRef.current;
    if (!mesh || totalPackets === 0) return;
    const elapsed = state.clock.elapsedTime;

    flowPaths.forEach((fp, cIdx) => {
      const isIncome = fp.cluster.type === 'income';
      const speed = isIncome ? 0.24 : 0.19;
      for (let p = 0; p < PACKETS_PER_CLUSTER; p++) {
        const phase = (elapsed * speed + p / PACKETS_PER_CLUSTER + cIdx * 0.13) % 1;
        // Income packets travel inward toward core; expense flows travel outward to nodes
        const t = isIncome ? 1 - phase : phase;
        fp.curve.getPoint(t, pointTmp);
        fp.curve.getPoint(Math.min(1, Math.max(0, t + (isIncome ? -0.02 : 0.02))), nextTmp);

        const envelope = Math.sin(phase * Math.PI);
        const dimScale = selectedCategory && selectedCategory !== fp.cluster.category ? 0.35 : 1.0;

        dummy.position.copy(pointTmp);
        dummy.lookAt(nextTmp);
        dummy.scale.set(0.065 * envelope * dimScale, 0.065 * envelope * dimScale, 0.26 * envelope * dimScale);
        dummy.updateMatrix();
        mesh.setMatrixAt(cIdx * PACKETS_PER_CLUSTER + p, dummy.matrix);
      }
    });
    mesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <group>
      {flowPaths.map((fp) => {
        const isActive = !selectedCategory || selectedCategory === fp.cluster.category;
        return (
          <Line
            key={`arc-${fp.cluster.category}`}
            points={fp.points}
            color={fp.cluster.color}
            transparent
            opacity={selectedCategory === fp.cluster.category ? 0.65 : isActive ? 0.24 : 0.06}
            lineWidth={selectedCategory === fp.cluster.category ? 1.8 : 1.1}
          />
        );
      })}

      {totalPackets > 0 && (
        <instancedMesh ref={instancedRef} args={[undefined, undefined, totalPackets]} frustumCulled={false}>
          <boxGeometry args={[1, 1, 1]} />
          <meshBasicMaterial toneMapped={false} transparent opacity={0.92} />
        </instancedMesh>
      )}
    </group>
  );
};

// Subtle ambient floating dust motes for spatial depth
const AmbientMicroDust: React.FC<{ color: string }> = React.memo(({ color }) => {
  const pointsRef = useRef<THREE.Points>(null);

  const positions = useMemo(() => {
    const arr = new Float32Array(180 * 3);
    for (let i = 0; i < 180; i++) {
      const r = 4 + ((i * 73) % 21);
      const theta = ((i * 137.5) * Math.PI) / 180;
      arr[i * 3] = Math.cos(theta) * r;
      arr[i * 3 + 1] = FLOOR_Y + 0.5 + ((i * 19) % 90) * 0.08;
      arr[i * 3 + 2] = Math.sin(theta) * r;
    }
    return arr;
  }, []);

  useFrame((_, delta) => {
    if (pointsRef.current) {
      pointsRef.current.rotation.y += delta * 0.025;
    }
  });

  return (
    <points ref={pointsRef}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" count={positions.length / 3} array={positions} itemSize={3} />
      </bufferGeometry>
      <pointsMaterial size={0.075} color={color} transparent opacity={0.35} sizeAttenuation depthWrite={false} />
    </points>
  );
});

// Cursor-reactive studio key & rim light pair
const CursorStudioLight: React.FC<{
  motionRef: React.MutableRefObject<SpatialMotionState>;
  accentColor: string;
}> = ({ motionRef, accentColor }) => {
  const lightRef = useRef<THREE.PointLight>(null);
  const secondaryRef = useRef<THREE.PointLight>(null);

  useFrame((_, delta) => {
    const { pointerX, pointerY, scrollProgress } = motionRef.current;
    const alpha = 1 - Math.exp(-delta * 8);
    if (lightRef.current) {
      const tx = pointerX * 16;
      const ty = 7.0 + pointerY * 5;
      const tz = 11 - pointerY * 5;
      lightRef.current.position.lerp(new THREE.Vector3(tx, ty, tz), alpha);
      lightRef.current.intensity = 2.1 + Math.abs(pointerX) * 0.9 + scrollProgress * 0.6;
    }
    if (secondaryRef.current) {
      secondaryRef.current.position.lerp(new THREE.Vector3(-pointerX * 12, 4.5 - pointerY * 3, -11), alpha);
    }
  });

  return (
    <>
      <pointLight ref={lightRef} position={[0, 7, 11]} intensity={2.2} distance={50} color={accentColor} />
      <pointLight ref={secondaryRef} position={[-8, 4.5, -11]} intensity={1.25} distance={44} color="#e5ded2" />
    </>
  );
};

interface CameraRigProps {
  focusTarget: [number, number, number] | null;
  desiredDistance: number | null;
  onDistanceUpdate: (globalDist: number, activeDetailedCount: number) => void;
  clusters: ClusterGroup[];
  zoomThreshold: number;
  onClusterVisibilityChange: (visibleMap: Record<string, boolean>) => void;
  wheelZoomEnabled: boolean;
  motionRef: React.MutableRefObject<SpatialMotionState>;
  selectedCategory: string | null;
}

const CameraRig: React.FC<CameraRigProps> = ({
  focusTarget,
  desiredDistance,
  onDistanceUpdate,
  clusters,
  zoomThreshold,
  onClusterVisibilityChange,
  wheelZoomEnabled,
  motionRef,
  selectedCategory,
}) => {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const { camera, size } = useThree();
  const animatingRef = useRef(false);
  const userDraggingRef = useRef(false);
  const targetVec = useMemo(() => new THREE.Vector3(), []);
  const desiredCamPos = useMemo(() => new THREE.Vector3(), []);
  const scrollCamPos = useMemo(() => new THREE.Vector3(), []);
  const scrollTarget = useMemo(() => new THREE.Vector3(), []);
  const clusterVec = useMemo(() => new THREE.Vector3(), []);
  const lastReportRef = useRef(0);
  const lastVisSignatureRef = useRef('');

  useEffect(() => {
    if (focusTarget && desiredDistance !== null) {
      targetVec.set(focusTarget[0], focusTarget[1], focusTarget[2]);
      const dir = new THREE.Vector3(0, 0.43, 0.9).normalize();
      desiredCamPos.copy(targetVec).addScaledVector(dir, desiredDistance);
      animatingRef.current = true;
    }
  }, [focusTarget, desiredDistance, targetVec, desiredCamPos]);

  useFrame((state, delta) => {
    const controls = controlsRef.current;
    if (!controls) return;

    const { pointerX, pointerY, scrollProgress } = motionRef.current;

    if (animatingRef.current) {
      const alpha = 1 - Math.exp(-delta * 8.5);
      controls.target.lerp(targetVec, alpha);
      camera.position.lerp(desiredCamPos, alpha);
      controls.update();
      if (camera.position.distanceTo(desiredCamPos) < 0.08 && controls.target.distanceTo(targetVec) < 0.06) {
        animatingRef.current = false;
      }
    } else if (!userDraggingRef.current && !selectedCategory) {
      const isPortrait = size.width < 680;
      const baseRadius = isPortrait ? 35.8 : 27.6;
      const baseElevation = isPortrait ? 16.5 : 13.8;
      const baseTargetY = isPortrait ? 3.9 : 3.35;

      const angle = scrollProgress * Math.PI * 0.95 + pointerX * 0.14;
      const radius = baseRadius - Math.sin(scrollProgress * Math.PI) * 7.2;
      const elevation = baseElevation - scrollProgress * 6.4 + pointerY * 1.1;

      scrollCamPos.set(Math.sin(angle) * radius, Math.max(4.0, elevation), Math.cos(angle) * radius);
      scrollTarget.set(pointerX * 0.85, baseTargetY - scrollProgress * 2.9 + pointerY * 0.3, 0);

      const alpha = 1 - Math.exp(-delta * 7.5);
      controls.target.lerp(scrollTarget, alpha);
      camera.position.lerp(scrollCamPos, alpha);
      controls.update();
    }

    const now = state.clock.elapsedTime;
    if (now - lastReportRef.current > 0.08) {
      lastReportRef.current = now;
      const globalDist = camera.position.distanceTo(controls.target);

      const nextMap: Record<string, boolean> = {};
      let detailedCount = 0;

      for (const c of clusters) {
        clusterVec.set(c.pos[0], c.pos[1], c.pos[2]);
        const distToCluster = camera.position.distanceTo(clusterVec);
        const isDetailed = distToCluster <= zoomThreshold || globalDist <= zoomThreshold * 0.9;
        nextMap[c.category] = isDetailed;
        if (isDetailed) detailedCount += 1;
      }

      onDistanceUpdate(globalDist, detailedCount);

      const sig = clusters.map((c) => `${c.category}:${nextMap[c.category] ? 1 : 0}`).join('|');
      if (sig !== lastVisSignatureRef.current) {
        lastVisSignatureRef.current = sig;
        onClusterVisibilityChange(nextMap);
      }
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      enableZoom={wheelZoomEnabled}
      dampingFactor={0.08}
      rotateSpeed={0.75}
      zoomSpeed={1.05}
      minDistance={6}
      maxDistance={44}
      maxPolarAngle={Math.PI * 0.46}
      onStart={() => {
        animatingRef.current = false;
        userDraggingRef.current = true;
      }}
      onEnd={() => {
        userDraggingRef.current = false;
      }}
    />
  );
};

interface ClusterNodeProps {
  cluster: ClusterGroup;
  isDetailed: boolean;
  isSelected: boolean;
  onSelectCluster: (cluster: ClusterGroup) => void;
  onEditTransaction: (tx: Transaction) => void;
  onVoidTransaction: (tx: Transaction) => void;
  showHtmlLabels: boolean;
  timePhase: number;
}

const ClusterNode: React.FC<ClusterNodeProps> = ({
  cluster,
  isDetailed,
  isSelected,
  onSelectCluster,
  onEditTransaction,
  onVoidTransaction,
  showHtmlLabels,
  timePhase,
}) => {
  const coreRef = useRef<THREE.Mesh>(null);
  const gimbalRef = useRef<THREE.Mesh>(null);
  const outerHarmonicRef = useRef<THREE.Mesh>(null);
  const floatGroupRef = useRef<THREE.Group>(null);
  const [hovered, setHovered] = useState(false);

  const visibleTransactions = useMemo(() => cluster.transactions.slice(0, 9), [cluster.transactions]);
  const offsets = useMemo(
    () => visibleTransactions.map((_, idx) => computeRectLatticeOffset(idx, visibleTransactions.length)),
    [visibleTransactions]
  );

  const temporalYOffset = useMemo(() => {
    const rate = cluster.type === 'income' ? 1.45 : 0.85;
    return timePhase * rate;
  }, [timePhase, cluster.type]);

  useFrame((state, delta) => {
    const t = state.clock.elapsedTime;
    const speedBoost = 1 + Math.max(-0.5, timePhase * 0.75);
    if (floatGroupRef.current) {
      const targetY = cluster.pos[1] + temporalYOffset + Math.sin(t * 1.15 + cluster.pos[0]) * 0.14;
      floatGroupRef.current.position.y += (targetY - floatGroupRef.current.position.y) * (1 - Math.exp(-delta * 7));
    }
    if (coreRef.current) {
      coreRef.current.rotation.y += delta * (hovered ? 1.2 : 0.36) * speedBoost;
      const timeScale = 1 + timePhase * (cluster.type === 'income' ? 0.28 : 0.14);
      const targetScale = (isDetailed ? 0.54 : hovered || isSelected ? 1.24 : 1.0) * timeScale;
      const alpha = 1 - Math.exp(-delta * 10);
      coreRef.current.scale.lerp(new THREE.Vector3(targetScale, targetScale, targetScale), alpha);
    }
    if (gimbalRef.current) {
      gimbalRef.current.rotation.z += delta * (hovered ? 1.0 : 0.28) * speedBoost;
      gimbalRef.current.rotation.x += delta * 0.16;
    }
    if (outerHarmonicRef.current) {
      outerHarmonicRef.current.rotation.y -= delta * 0.24 * speedBoost;
      outerHarmonicRef.current.rotation.z += delta * 0.11;
    }
  });

  const sizeScale = Math.min(1.24, 0.72 + Math.log10(Math.max(10, cluster.total)) * 0.14);
  const projectedTotal = Math.max(0, Math.round(cluster.total * (1 + timePhase * (cluster.type === 'income' ? 0.65 : 0.35))));
  const columnHeight = Math.max(0.2, cluster.pos[1] + temporalYOffset - FLOOR_Y);

  return (
    <group>
      {/* Vertical optical tether + volumetric prism beam to floor reticle */}
      <mesh position={[cluster.pos[0], FLOOR_Y + columnHeight * 0.5, cluster.pos[2]]}>
        <cylinderGeometry args={[0.015, 0.032, columnHeight, 8]} />
        <meshBasicMaterial color={cluster.color} transparent opacity={hovered || isSelected ? 0.6 : 0.26} />
      </mesh>
      <mesh position={[cluster.pos[0], FLOOR_Y + columnHeight * 0.5, cluster.pos[2]]}>
        <cylinderGeometry args={[0.16 * sizeScale, 0.42 * sizeScale, columnHeight, 16, 1, true]} />
        <meshBasicMaterial
          color={cluster.color}
          transparent
          opacity={hovered || isSelected ? 0.16 : 0.045}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>

      {/* Floor calibration reticle rings */}
      <mesh position={[cluster.pos[0], FLOOR_Y + 0.02, cluster.pos[2]]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.38 * sizeScale, 0.45 * sizeScale, 32]} />
        <meshBasicMaterial color={cluster.color} transparent opacity={isSelected || hovered ? 0.85 : 0.35} />
      </mesh>
      <mesh position={[cluster.pos[0], FLOOR_Y + 0.025, cluster.pos[2]]} rotation={[-Math.PI / 2, 0, Math.PI / 4]}>
        <ringGeometry args={[0.16 * sizeScale, 0.21 * sizeScale, 4]} />
        <meshBasicMaterial color={cluster.color} transparent opacity={0.5} />
      </mesh>

      <group ref={floatGroupRef} position={cluster.pos}>
        {/* Dual counter-rotating orbital harmonic gimbals */}
        <mesh ref={gimbalRef} rotation={[Math.PI / 3, 0, 0]}>
          <torusGeometry args={[0.66 * sizeScale, 0.024, 12, 48]} />
          <meshStandardMaterial
            color="#d8dee9"
            metalness={0.88}
            roughness={0.18}
            emissive={cluster.color}
            emissiveIntensity={hovered || isSelected ? 0.48 : 0.15}
          />
        </mesh>
        <mesh ref={outerHarmonicRef} rotation={[-Math.PI / 4, Math.PI / 6, 0]}>
          <torusGeometry args={[0.84 * sizeScale, 0.012, 8, 48]} />
          <meshBasicMaterial color={cluster.color} transparent opacity={hovered || isSelected ? 0.55 : 0.22} />
        </mesh>

        {/* Physical coated prism instrument core */}
        <mesh
          ref={coreRef}
          onClick={(e) => {
            e.stopPropagation();
            onSelectCluster(cluster);
          }}
          onPointerOver={(e) => {
            e.stopPropagation();
            setHovered(true);
            document.body.style.cursor = 'pointer';
          }}
          onPointerOut={() => {
            setHovered(false);
            document.body.style.cursor = 'auto';
          }}
        >
          <octahedronGeometry args={[0.42 * sizeScale, 0]} />
          <meshPhysicalMaterial
            color={cluster.color}
            emissive={cluster.color}
            emissiveIntensity={isDetailed ? 0.38 : hovered || isSelected ? 1.15 : 0.52}
            roughness={0.14}
            metalness={0.28}
            clearcoat={1}
            clearcoatRoughness={0.08}
            reflectivity={0.95}
            envMapIntensity={1.6}
          />
        </mesh>

        {/* Orbiting micro-transaction markers in Cluster Overview */}
        {!isDetailed &&
          visibleTransactions.map((tx, idx) => {
            const angle = (idx / Math.max(1, visibleTransactions.length)) * Math.PI * 2;
            const r = 0.92 * sizeScale;
            return (
              <mesh key={tx.id} position={[Math.cos(angle) * r, 0, Math.sin(angle) * r]}>
                <octahedronGeometry args={[0.065, 0]} />
                <meshBasicMaterial color={tx.status === 'voided' ? '#64748b' : cluster.color} />
              </mesh>
            );
          })}

        {showHtmlLabels && !isDetailed && (
          <Html position={[0, 0.96 * sizeScale, 0]} center zIndexRange={[6, 0]}>
            <button
              type="button"
              onClick={() => onSelectCluster(cluster)}
              className={`cluster-pill ${isSelected ? 'cluster-pill-selected' : ''}`}
              style={{ borderLeftColor: cluster.color }}
            >
              <span className="cluster-tri" style={{ backgroundColor: cluster.color }} />
              <span className="cluster-pill-name">{cluster.category}</span>
              <span className="cluster-pill-meta">{formatINR(timePhase !== 0 ? projectedTotal : cluster.total)}</span>
            </button>
          </Html>
        )}

        {showHtmlLabels &&
          isDetailed &&
          visibleTransactions.map((tx, idx) => {
            const off = offsets[idx];
            return (
              <group key={tx.id}>
                <Line
                  points={[
                    [0, 0, 0],
                    [off[0], off[1], off[2]],
                  ]}
                  color={cluster.color}
                  transparent
                  opacity={0.35}
                  lineWidth={1}
                />
                <mesh position={off}>
                  <boxGeometry args={[0.1, 0.1, 0.1]} />
                  <meshBasicMaterial color={cluster.color} />
                </mesh>
                <Html position={off} center zIndexRange={[8, 0]}>
                  <div
                    className={`spatial-card ${tx.status === 'voided' ? 'spatial-card-voided' : ''}`}
                    style={{ borderLeftColor: cluster.color }}
                  >
                    <div className="spatial-card-top">
                      <span className="spatial-card-cat">{tx.category}</span>
                      <span className="spatial-card-date">{tx.occurred_at.slice(5)}</span>
                    </div>
                    <div className="spatial-card-title" title={tx.title}>
                      {tx.title}
                    </div>
                    <div className="spatial-card-bottom">
                      <span
                        className={`spatial-card-amount ${
                          tx.category === 'Savings Transfer'
                            ? 'text-reserve'
                            : tx.type === 'income'
                              ? 'text-income'
                              : 'text-expense'
                        }`}
                      >
                        {formatSignedINR(tx.amount, tx.type)}
                      </span>
                      <div className="spatial-card-actions">
                        {tx.status === 'posted' ? (
                          <>
                            <button
                              type="button"
                              title="Edit transaction"
                              onClick={(e) => {
                                e.stopPropagation();
                                onEditTransaction(tx);
                              }}
                            >
                              <Pencil size={10} />
                            </button>
                            <button
                              type="button"
                              title="Void transaction"
                              onClick={(e) => {
                                e.stopPropagation();
                                onVoidTransaction(tx);
                              }}
                            >
                              <Ban size={10} />
                            </button>
                          </>
                        ) : (
                          <span className="void-tag">VOID</span>
                        )}
                      </div>
                    </div>
                  </div>
                </Html>
              </group>
            );
          })}
      </group>
    </group>
  );
};

// Central Architectural Treasury Core with dual calibrated rings & glass monolith
const OriginTreasuryCore: React.FC<{
  theme: ThemeConfig;
  netBalance: number;
  dailyPacePct: number;
  showHtmlLabels: boolean;
}> = ({ theme, netBalance, dailyPacePct, showHtmlLabels }) => {
  const crystalRef = useRef<THREE.Mesh>(null);
  const outerRingRef = useRef<THREE.Mesh>(null);

  useFrame((_, delta) => {
    if (crystalRef.current) {
      crystalRef.current.rotation.y += delta * 0.25;
    }
    if (outerRingRef.current) {
      outerRingRef.current.rotation.z -= delta * 0.18;
    }
  });

  const paceColor = dailyPacePct >= 95 ? '#f87171' : dailyPacePct >= 80 ? '#fbbf24' : theme.accentSecondary;

  return (
    <group position={[0, FLOOR_Y + 0.04, 0]}>
      {/* Machined gunmetal pedestal */}
      <mesh position={[0, 0.1, 0]}>
        <cylinderGeometry args={[0.72, 0.9, 0.18, 8]} />
        <meshStandardMaterial color="#181c26" metalness={0.85} roughness={0.25} envMapIntensity={1.4} />
      </mesh>

      {/* Dual concentric floor calibration halo */}
      <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[1.18, 1.24, 48]} />
        <meshBasicMaterial color={theme.accent} transparent opacity={0.52} />
      </mesh>
      <mesh position={[0, 0.025, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[1.55, 1.58, 48]} />
        <meshBasicMaterial color={paceColor} transparent opacity={0.28} />
      </mesh>

      {/* Suspended orbital compass ring */}
      <mesh ref={outerRingRef} position={[0, 0.85, 0]} rotation={[Math.PI / 2.4, 0, 0]}>
        <torusGeometry args={[0.88, 0.026, 12, 48]} />
        <meshStandardMaterial color="#e2e8f0" metalness={0.9} roughness={0.15} envMapIntensity={1.6} />
      </mesh>

      {/* Frosted glass octahedral liquidity core */}
      <mesh ref={crystalRef} position={[0, 0.85, 0]}>
        <octahedronGeometry args={[0.52, 0]} />
        <meshPhysicalMaterial
          color={theme.accent}
          emissive={paceColor}
          emissiveIntensity={0.45}
          roughness={0.12}
          metalness={0.2}
          clearcoat={1}
          clearcoatRoughness={0.06}
          reflectivity={0.98}
          envMapIntensity={1.8}
        />
      </mesh>

      {showHtmlLabels && (
        <Html position={[0, -0.35, 0]} center zIndexRange={[5, 0]}>
          <div className="origin-badge">
            <span className="origin-label">NET LIQUIDITY</span>
            <span className="origin-val">{formatINR(netBalance, 2)}</span>
          </div>
        </Html>
      )}
    </group>
  );
};

export const AtmosphericGrid3D: React.FC<AtmosphericGrid3DProps> = ({
  transactions,
  categoryBreakdown,
  zoomThreshold,
  onZoomThresholdChange,
  selectedCategory,
  onSelectCategory,
  onEditTransaction,
  onVoidTransaction,
  theme,
  netBalance,
  dailyPacePct,
  motionRef,
  showDock = true,
}) => {
  const isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 680;
  const overviewTarget: [number, number, number] = useMemo(
    () => [0, isMobileViewport ? 3.9 : 3.35, 0],
    [isMobileViewport]
  );

  const [cameraDistance, setCameraDistance] = useState(isMobileViewport ? 35.8 : 26.2);
  const [detailedClusterCount, setDetailedClusterCount] = useState(0);
  const [visibleMap, setVisibleMap] = useState<Record<string, boolean>>({});
  const [focusTarget, setFocusTarget] = useState<[number, number, number] | null>(overviewTarget);
  const [desiredDistance, setDesiredDistance] = useState<number | null>(isMobileViewport ? 35.8 : 26.2);
  const [showThresholdSlider, setShowThresholdSlider] = useState(false);
  const [wheelZoomEnabled, setWheelZoomEnabled] = useState(false);
  const [timePhase, setTimePhase] = useState(0);
  const [autoPulse4D, setAutoPulse4D] = useState(false);
  const shockRef = useRef({ x: 0, z: 0, time: -20 });

  useEffect(() => {
    if (!autoPulse4D) return;
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = (now - start) * 0.001;
      setTimePhase(Number(Math.sin(t * 0.7).toFixed(2)));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [autoPulse4D]);

  const clusters: ClusterGroup[] = useMemo(() => {
    const byCat = new Map<string, Transaction[]>();
    for (const tx of transactions) {
      if (selectedCategory && tx.category !== selectedCategory) continue;
      const arr = byCat.get(tx.category) || [];
      arr.push(tx);
      byCat.set(tx.category, arr);
    }

    return categoryBreakdown
      .filter((c) => (!selectedCategory || c.category === selectedCategory) && (byCat.get(c.category)?.length ?? 0) > 0)
      .map((c) => {
        const txs = byCat.get(c.category) || [];
        const total = txs.filter((t) => t.status === 'posted').reduce((s, t) => s + t.amount, 0);
        return {
          category: c.category,
          color: c.color,
          type: c.type,
          pos: c.clusterPos,
          total,
          transactions: txs,
        };
      });
  }, [transactions, categoryBreakdown, selectedCategory]);

  useEffect(() => {
    if (!selectedCategory) {
      setFocusTarget(overviewTarget);
      setDesiredDistance(Math.max(26.2, zoomThreshold + 8.2));
    }
  }, [overviewTarget, selectedCategory, zoomThreshold]);

  useEffect(() => {
    if (selectedCategory) {
      const found = clusters.find((c) => c.category === selectedCategory);
      if (found) {
        setFocusTarget([found.pos[0], found.pos[1] + 0.15, found.pos[2]]);
        setDesiredDistance(Math.max(9.2, zoomThreshold * 0.64));
      }
    }
  }, [selectedCategory, clusters, zoomThreshold]);

  const handleSelectCluster = (cluster: ClusterGroup) => {
    onSelectCategory(cluster.category);
  };

  const handleResetView = () => {
    onSelectCategory(null);
    setFocusTarget(overviewTarget);
    const minDist = window.innerWidth < 680 ? 35.8 : 26.2;
    setDesiredDistance(Math.max(minDist, zoomThreshold + 8.2));
  };

  const handleZoomIntoCards = () => {
    const sorted = [...clusters].sort((a, b) => b.transactions.length - a.transactions.length);
    const chosen = (selectedCategory ? clusters.find((c) => c.category === selectedCategory) : sorted[0]) || null;
    if (chosen) {
      onSelectCategory(chosen.category);
    } else {
      setFocusTarget(overviewTarget);
      setDesiredDistance(Math.max(9.5, zoomThreshold * 0.65));
    }
  };

  const inCardMode = detailedClusterCount > 0 || cameraDistance <= zoomThreshold;

  return (
    <div className="viewport-3d-shell" style={{ touchAction: wheelZoomEnabled ? 'none' : 'pan-y' }}>
      <Canvas
        camera={{ position: [0, isMobileViewport ? 16.5 : 13.8, isMobileViewport ? 35.8 : 27.6], fov: isMobileViewport ? 48 : 44 }}
        dpr={[1, 1.75]}
        gl={{ antialias: true, powerPreference: 'high-performance', toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.15 }}
      >
        <color attach="background" args={[theme.bgDeep]} />
        <fog attach="fog" args={[theme.fogColor, 22, 60]} />

        {/* Procedural Studio Environment for crisp metallic & coated glass reflections */}
        <Environment resolution={128}>
          <Lightformer form="rect" intensity={2.2} color="#ffffff" position={[0, 10, 8]} scale={[18, 4, 1]} target={[0, 0, 0]} />
          <Lightformer form="rect" intensity={1.6} color={theme.accent} position={[-12, 4, -8]} scale={[12, 4, 1]} target={[0, 0, 0]} />
          <Lightformer form="ring" intensity={1.1} color={theme.accentSecondary} position={[12, 6, -6]} scale={8} target={[0, 0, 0]} />
        </Environment>

        <ambientLight intensity={0.35} />
        <directionalLight position={[12, 20, 14]} intensity={1.1} color="#f5f3ef" />
        <CursorStudioLight motionRef={motionRef} accentColor={theme.accent} />

        <FinancialWaveField theme={theme} motionRef={motionRef} timePhase={timePhase} shockRef={shockRef} />
        <AmbientMicroDust color={theme.accent} />
        <CapitalFlowSystem clusters={clusters} selectedCategory={selectedCategory} />

        <OriginTreasuryCore
          theme={theme}
          netBalance={netBalance}
          dailyPacePct={dailyPacePct}
          showHtmlLabels={showDock}
        />

        {clusters.map((cluster) => (
          <ClusterNode
            key={cluster.category}
            cluster={cluster}
            isDetailed={Boolean(visibleMap[cluster.category])}
            isSelected={selectedCategory === cluster.category}
            onSelectCluster={handleSelectCluster}
            onEditTransaction={onEditTransaction}
            onVoidTransaction={onVoidTransaction}
            showHtmlLabels={showDock}
            timePhase={timePhase}
          />
        ))}

        <CameraRig
          focusTarget={focusTarget}
          desiredDistance={desiredDistance}
          onDistanceUpdate={(dist, count) => {
            setCameraDistance(dist);
            setDetailedClusterCount(count);
          }}
          clusters={clusters}
          zoomThreshold={zoomThreshold}
          onClusterVisibilityChange={setVisibleMap}
          wheelZoomEnabled={wheelZoomEnabled}
          motionRef={motionRef}
          selectedCategory={selectedCategory}
        />
      </Canvas>

      {showDock && (
        <div className="spatial-dock">
          <div className="dock-row-main">
            <div className={`lod-indicator ${inCardMode ? 'lod-cards' : ''}`}>
              <Layers size={13} />
              <span>{inCardMode ? 'Card Matrix' : 'Cluster View'}</span>
              <span className="lod-metrics">
                {cameraDistance.toFixed(1)}u / {zoomThreshold}u
              </span>
            </div>

            <div className="dock-divider" />

            <button type="button" className="dock-btn" onClick={handleZoomIntoCards}>
              <ZoomIn size={13} />
              <span>Inspect Cards</span>
            </button>
            <button type="button" className="dock-btn" onClick={handleResetView}>
              <RotateCcw size={13} />
              <span>Reset</span>
            </button>
            <button
              type="button"
              className={`dock-btn ${wheelZoomEnabled ? 'dock-btn-active' : ''}`}
              onClick={() => setWheelZoomEnabled((v) => !v)}
              title="Toggle mouse-wheel 3D zoom"
            >
              <span>{wheelZoomEnabled ? 'Wheel: 3D Zoom' : 'Wheel: Scroll'}</span>
            </button>
            <button
              type="button"
              className={`dock-btn ${showThresholdSlider ? 'dock-btn-active' : ''}`}
              onClick={() => setShowThresholdSlider((v) => !v)}
            >
              <SlidersHorizontal size={13} />
              <span>4D Controls</span>
            </button>
            <button
              type="button"
              className={`dock-btn ${autoPulse4D ? 'dock-btn-active' : ''}`}
              onClick={() => {
                setAutoPulse4D((v) => !v);
                if (autoPulse4D) setTimePhase(0);
              }}
              title="Toggle continuous 4D temporal breathing mode"
            >
              <span>{autoPulse4D ? '4D Auto: On' : '4D Pulse'}</span>
            </button>
          </div>

          <div className="dock-cats">
            <button
              type="button"
              className={`cat-chip ${selectedCategory === null ? 'cat-chip-active' : ''}`}
              onClick={handleResetView}
            >
              <Maximize2 size={11} />
              <span>All</span>
            </button>
            {categoryBreakdown
              .filter((c) => c.count > 0)
              .slice(0, 6)
              .map((cat) => (
                <button
                  key={cat.category}
                  type="button"
                  className={`cat-chip ${selectedCategory === cat.category ? 'cat-chip-active' : ''}`}
                  onClick={() => onSelectCategory(selectedCategory === cat.category ? null : cat.category)}
                >
                  <span className="cluster-tri" style={{ backgroundColor: cat.color }} />
                  <span>{cat.category}</span>
                </button>
              ))}
          </div>

          {showThresholdSlider && (
            <div className="threshold-popover">
              <div className="threshold-header">
                <span>4D Time Horizon</span>
                <strong>{timePhase === 0 ? 'Live Now' : timePhase > 0 ? `+${Math.round(timePhase * 10)}Y` : `${Math.round(timePhase * 14)}D`}</strong>
              </div>
              <input
                type="range"
                min={-1}
                max={1}
                step={0.05}
                value={timePhase}
                onChange={(e) => {
                  setAutoPulse4D(false);
                  setTimePhase(Number(e.target.value));
                }}
              />
              <div className="threshold-scale" style={{ marginBottom: 10 }}>
                <span>-14D Past</span>
                <span>Live</span>
                <span>+10Y Horizon</span>
              </div>

              <div className="threshold-header">
                <span>Zoom Threshold</span>
                <strong>{zoomThreshold}u</strong>
              </div>
              <input
                type="range"
                min={10}
                max={28}
                step={1}
                value={zoomThreshold}
                onChange={(e) => onZoomThresholdChange(Number(e.target.value))}
              />
              <div className="threshold-scale">
                <span>10u close</span>
                <span>28u early</span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
