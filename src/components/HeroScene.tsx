import { useRef, useMemo } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { Float } from '@react-three/drei'
import * as THREE from 'three'

function LayeredObject() {
  const groupRef = useRef<THREE.Group>(null)
  const layers = 24

  const layerData = useMemo(() => {
    return Array.from({ length: layers }, (_, i) => {
      const t = i / (layers - 1)
      const radius = 1.2 + Math.sin(t * Math.PI) * 0.6
      const segments = 6 + Math.floor(Math.sin(t * Math.PI * 2) * 2)
      return { t, radius, segments, y: (t - 0.5) * 3 }
    })
  }, [])

  useFrame(({ clock, pointer }) => {
    if (!groupRef.current) return
    groupRef.current.rotation.y = clock.getElapsedTime() * 0.15
    groupRef.current.rotation.x = pointer.y * 0.15
    groupRef.current.rotation.z = pointer.x * 0.08
  })

  return (
    <Float speed={1.5} rotationIntensity={0.2} floatIntensity={0.5}>
      <group ref={groupRef}>
        {layerData.map((layer, i) => (
          <mesh key={i} position={[0, layer.y, 0]}>
            <cylinderGeometry args={[layer.radius, layer.radius, 0.08, layer.segments]} />
            <meshStandardMaterial
              color={new THREE.Color().setHSL(0.08 + layer.t * 0.06, 0.7, 0.45 + layer.t * 0.15)}
              metalness={0.3}
              roughness={0.4}
              transparent
              opacity={0.7 + layer.t * 0.3}
            />
          </mesh>
        ))}

        {Array.from({ length: 60 }, (_, i) => {
          const angle = (i / 60) * Math.PI * 2
          const r = 2.2 + Math.sin(i * 0.5) * 0.3
          return (
            <mesh
              key={`p-${i}`}
              position={[
                Math.cos(angle) * r,
                (Math.sin(i * 0.8) - 0.5) * 2.5,
                Math.sin(angle) * r,
              ]}
            >
              <sphereGeometry args={[0.03, 8, 8]} />
              <meshStandardMaterial
                color="#e8a634"
                emissive="#e8a634"
                emissiveIntensity={2}
              />
            </mesh>
          )
        })}
      </group>
    </Float>
  )
}

function GridFloor() {
  return (
    <gridHelper
      args={[30, 30, '#2a2a30', '#1e1e22']}
      position={[0, -2.5, 0]}
      rotation={[0, 0, 0]}
    />
  )
}

export default function HeroScene() {
  return (
    <div className="absolute inset-0 opacity-80">
      <Canvas
        camera={{ position: [0, 0.5, 6], fov: 45 }}
        dpr={[1, 1.5]}
        gl={{ antialias: true, alpha: true }}
      >
        <ambientLight intensity={0.3} />
        <directionalLight position={[5, 5, 5]} intensity={1} color="#e8a634" />
        <directionalLight position={[-5, 3, -5]} intensity={0.5} color="#d4845a" />
        <pointLight position={[0, -3, 0]} intensity={0.8} color="#c95d3a" />
        <LayeredObject />
        <GridFloor />
        <fog attach="fog" args={['#0a0a0b', 6, 18]} />
      </Canvas>
    </div>
  )
}
