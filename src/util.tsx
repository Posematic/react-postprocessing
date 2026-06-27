import React, { RefObject } from 'react'
import { Vector2 } from 'three'
import * as THREE from 'three'
import { type ReactThreeFiber, type ThreeElement, extend, useThree } from '@react-three/fiber'
import type { Effect, Pass, BlendFunction } from 'postprocessing'

export const resolveRef = <T,>(ref: T | React.RefObject<T>) =>
  typeof ref === 'object' && ref != null && 'current' in ref ? ref.current : ref

export type EffectConstructor = new (...args: any[]) => Effect | Pass

export type EffectProps<T extends EffectConstructor> = ThreeElement<T> &
  ConstructorParameters<T>[0] & {
    blendFunction?: BlendFunction
    opacity?: number
  }

let i = 0
const components = new WeakMap<EffectConstructor, React.ExoticComponent<any> | string>()

/** Stable memo key for effect props (Three.js objects are not JSON-serializable). */
function serializeEffectProps(props: Record<string, unknown>): string {
  const parts: string[] = []
  for (const key of Object.keys(props).sort()) {
    const value = props[key]
    if (value === null || value === undefined) {
      parts.push(`${key}:null`)
    } else if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string') {
      parts.push(`${key}:${value}`)
    } else if (value instanceof THREE.Vector2) {
      parts.push(`${key}:v2(${value.x},${value.y})`)
    } else if (value instanceof THREE.Vector3) {
      parts.push(`${key}:v3(${value.x},${value.y},${value.z})`)
    } else if (value instanceof THREE.Color) {
      parts.push(`${key}:c(${value.r},${value.g},${value.b})`)
    } else if (Array.isArray(value)) {
      try {
        parts.push(`${key}:${JSON.stringify(value)}`)
      } catch {
        parts.push(`${key}:arr`)
      }
    } else if (typeof value === 'object') {
      try {
        parts.push(`${key}:${JSON.stringify(value)}`)
      } catch {
        parts.push(`${key}:obj`)
      }
    } else {
      parts.push(`${key}:${String(value)}`)
    }
  }
  return parts.join(';')
}

export const wrapEffect = <T extends EffectConstructor>(effect: T, defaults?: EffectProps<T>) =>
  /* @__PURE__ */ function Effect({ blendFunction = defaults?.blendFunction, opacity = defaults?.opacity, ...props }) {
    let Component = components.get(effect)
    if (!Component) {
      const key = `@react-three/postprocessing/${effect.name}-${i++}`
      extend({ [key]: effect })
      components.set(effect, (Component = key))
    }

    const camera = useThree((state) => state.camera)
    const serializedProps = serializeEffectProps(props)
    const args = React.useMemo(
      () => [...(defaults?.args ?? []), ...(props.args ?? [{ ...defaults, ...props }])],
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [serializedProps]
    )

    return (
      <Component
        camera={camera}
        blendMode-blendFunction={blendFunction}
        blendMode-opacity-value={opacity}
        {...props}
        args={args}
      />
    )
  }

export const useVector2 = (props: Record<string, unknown>, key: string): THREE.Vector2 => {
  const value = props[key] as ReactThreeFiber.Vector2 | undefined
  return React.useMemo(() => {
    if (typeof value === 'number') return new THREE.Vector2(value, value)
    else if (value) return new THREE.Vector2(...(value as THREE.Vector2Tuple))
    else return new THREE.Vector2()
  }, [value])
}
