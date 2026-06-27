import type { TextureDataType, Group, Camera, Scene } from 'three'
import { HalfFloatType, NoToneMapping, UnsignedByteType, Vector2, type WebGLRenderer } from 'three'
import {
  type JSX,
  memo,
  forwardRef,
  useMemo,
  useEffect,
  useLayoutEffect,
  createContext,
  useRef,
  useImperativeHandle,
  useState,
  Children,
  isValidElement,
  type ReactNode,
} from 'react'
import { useThree, useFrame, type Instance } from '@react-three/fiber'
import {
  EffectComposer as EffectComposerImpl,
  RenderPass,
  EffectPass,
  NormalPass,
  DepthDownsamplingPass,
  Effect,
  Pass,
  EffectAttribute,
  SSAOEffect,
} from 'postprocessing'

export const EffectComposerContext = /* @__PURE__ */ createContext<{
  composer: EffectComposerImpl
  normalPass: NormalPass | null
  downSamplingPass: DepthDownsamplingPass | null
  camera: Camera
  scene: Scene
  resolutionScale?: number
}>(null!)

export type EffectComposerProps = {
  enabled?: boolean
  children: JSX.Element | JSX.Element[]
  depthBuffer?: boolean
  /** Only used for SSGI currently, leave it disabled for everything else unless it's needed */
  enableNormalPass?: boolean
  stencilBuffer?: boolean
  autoClear?: boolean
  resolutionScale?: number
  multisampling?: number
  frameBufferType?: TextureDataType
  renderPriority?: number
  camera?: Camera
  scene?: Scene
}

const isConvolution = (effect: Effect): boolean =>
  (effect.getAttributes() & EffectAttribute.CONVOLUTION) === EffectAttribute.CONVOLUTION

const needsDepthBuffer = (effect: Effect): boolean =>
  (effect.getAttributes() & EffectAttribute.DEPTH) === EffectAttribute.DEPTH

const needsNormalPassEffect = (effect: Effect): boolean => effect instanceof SSAOEffect

function reactChildrenNeedNormalPass(children: ReactNode): boolean {
  const walk = (nodes: ReactNode): boolean => {
    for (const node of Children.toArray(nodes)) {
      if (!isValidElement(node)) continue
      const type = node.type as { name?: string; displayName?: string }
      const name = type?.displayName ?? type?.name ?? ''
      if (name === 'SSAO') return true
      const nested = (node.props as { children?: ReactNode }).children
      if (nested && walk(nested)) return true
    }
    return false
  }
  return walk(children)
}

function collectEffectsFromGroup(groupInstance: Instance<Group> | undefined): Effect[] {
  if (!groupInstance) return []
  const effects: Effect[] = []
  const children = groupInstance.children
  for (let i = 0; i < children.length; i++) {
    const child = children[i].object
    if (child instanceof Effect) {
      effects.push(child)
      if (!isConvolution(child)) {
        let next: unknown = null
        while ((next = children[i + 1]?.object) instanceof Effect) {
          if (isConvolution(next)) break
          effects.push(next)
          i++
        }
      }
    }
  }
  return effects
}

function isExpoOrReactNative() {
  if (typeof document === 'undefined') return true
  return (navigator as { product?: string }).product === 'ReactNative'
}

function sanitizeComposerOptions(
  gl: WebGLRenderer,
  {
    multisampling,
    frameBufferType,
    depthBuffer,
  }: { multisampling: number; frameBufferType: TextureDataType; depthBuffer?: boolean }
) {
  let ms = multisampling
  let fbType = frameBufferType
  let depth = depthBuffer
  const ctx = gl.getContext()

  if (isExpoOrReactNative()) {
    if (ms > 0) ms = 0
    if (fbType === HalfFloatType && !ctx.getExtension('EXT_color_buffer_half_float')) {
      fbType = UnsignedByteType
    }
    if (depth && !ctx.getExtension('WEBGL_depth_texture') && !(ctx instanceof WebGL2RenderingContext)) {
      depth = false
    }
  }

  return { multisampling: ms, frameBufferType: fbType, depthBuffer: depth }
}

export const EffectComposer = /* @__PURE__ */ memo(
  /* @__PURE__ */ forwardRef<EffectComposerImpl, EffectComposerProps>(
    (
      {
        children,
        camera: _camera,
        scene: _scene,
        resolutionScale,
        enabled = true,
        renderPriority = 1,
        autoClear = true,
        depthBuffer,
        enableNormalPass,
        stencilBuffer,
        multisampling = 8,
        frameBufferType = HalfFloatType,
      },
      ref
    ) => {
      const { gl, scene: defaultScene, camera: defaultCamera, size } = useThree()
      const scene = _scene || defaultScene
      const camera = _camera || defaultCamera
      const group = useRef<Group>(null!)
      const [inferredDepthBuffer, setInferredDepthBuffer] = useState(depthBuffer ?? true)
      const [inferredEnableNormalPass, setInferredEnableNormalPass] = useState(
        enableNormalPass ?? reactChildrenNeedNormalPass(children)
      )

      const effectiveDepthBuffer = depthBuffer ?? inferredDepthBuffer
      const effectiveEnableNormalPass = enableNormalPass ?? inferredEnableNormalPass

      const safeOptions = useMemo(
        () =>
          sanitizeComposerOptions(gl, {
            multisampling,
            frameBufferType,
            depthBuffer: effectiveDepthBuffer,
          }),
        [gl, multisampling, frameBufferType, effectiveDepthBuffer]
      )

      const [composer, normalPass, downSamplingPass] = useMemo(() => {
        // Initialize composer
        const effectComposer = new EffectComposerImpl(gl, {
          depthBuffer: safeOptions.depthBuffer,
          stencilBuffer,
          multisampling: safeOptions.multisampling,
          frameBufferType: safeOptions.frameBufferType,
        })

        // Add render pass
        effectComposer.addPass(new RenderPass(scene, camera))

        // Create normal pass
        let downSamplingPass = null
        let normalPass = null
        if (effectiveEnableNormalPass) {
          normalPass = new NormalPass(scene, camera)
          normalPass.enabled = false
          effectComposer.addPass(normalPass)
          if (resolutionScale !== undefined) {
            downSamplingPass = new DepthDownsamplingPass({ normalBuffer: normalPass.texture, resolutionScale })
            downSamplingPass.enabled = false
            effectComposer.addPass(downSamplingPass)
          }
        }

        return [effectComposer, normalPass, downSamplingPass]
      }, [
        camera,
        gl,
        safeOptions.depthBuffer,
        stencilBuffer,
        safeOptions.multisampling,
        safeOptions.frameBufferType,
        scene,
        effectiveEnableNormalPass,
        resolutionScale,
      ])

      useEffect(() => {
        if (!composer) return
        const drawingBufferSize = new Vector2()
        gl.getDrawingBufferSize(drawingBufferSize)
        composer.setSize(drawingBufferSize.x || size.width, drawingBufferSize.y || size.height)
      }, [composer, gl, size.width, size.height])

      useEffect(() => {
        return () => {
          composer?.dispose()
        }
      }, [composer])

      useFrame(
        (_, delta) => {
          if (enabled && composer.passes.length > 0) {
            const currentAutoClear = gl.autoClear
            gl.autoClear = autoClear
            if (stencilBuffer && !autoClear) gl.clearStencil()
            composer.render(delta)
            gl.autoClear = currentAutoClear
          }
        },
        enabled ? renderPriority : 0
      )

      useLayoutEffect(() => {
        const groupInstance = (group.current as Group & { __r3f: Instance<Group> }).__r3f
        const effects = collectEffectsFromGroup(groupInstance)

        if (depthBuffer === undefined) {
          const needsDepth = effects.some(needsDepthBuffer)
          setInferredDepthBuffer(needsDepth || effects.length === 0)
        }

        if (enableNormalPass === undefined) {
          setInferredEnableNormalPass(
            effects.some(needsNormalPassEffect) || reactChildrenNeedNormalPass(children)
          )
        }
      }, [children, depthBuffer, enableNormalPass])

      useLayoutEffect(() => {
        const passes: Pass[] = []

        // TODO: rewrite all of this with R3F v9
        const groupInstance = (group.current as Group & { __r3f: Instance<Group> }).__r3f

        if (groupInstance && composer) {
          const children = groupInstance.children

          for (let i = 0; i < children.length; i++) {
            const child = children[i].object

            if (child instanceof Effect) {
              const effects: Effect[] = [child]

              if (!isConvolution(child)) {
                let next: unknown = null
                while ((next = children[i + 1]?.object) instanceof Effect) {
                  if (isConvolution(next)) break
                  effects.push(next)
                  i++
                }
              }

              const pass = new EffectPass(camera, ...effects)
              passes.push(pass)
            } else if (child instanceof Pass) {
              passes.push(child)
            }
          }

          for (const pass of passes) composer?.addPass(pass)

          if (normalPass) normalPass.enabled = true
          if (downSamplingPass) downSamplingPass.enabled = true
        }

        return () => {
          for (const pass of passes) composer?.removePass(pass)
          if (normalPass) normalPass.enabled = false
          if (downSamplingPass) downSamplingPass.enabled = false
        }
      }, [composer, children, camera, normalPass, downSamplingPass])

      // Disable tone mapping because threejs disallows tonemapping on render targets
      useEffect(() => {
        const currentTonemapping = gl.toneMapping
        gl.toneMapping = NoToneMapping
        return () => {
          gl.toneMapping = currentTonemapping
        }
      }, [gl])

      // Memoize state, otherwise it would trigger all consumers on every render
      const state = useMemo(
        () => ({ composer, normalPass, downSamplingPass, resolutionScale, camera, scene }),
        [composer, normalPass, downSamplingPass, resolutionScale, camera, scene]
      )

      // Expose the composer
      useImperativeHandle(ref, () => composer, [composer])

      return (
        <EffectComposerContext.Provider value={state}>
          <group ref={group}>{children}</group>
        </EffectComposerContext.Provider>
      )
    }
  )
)
