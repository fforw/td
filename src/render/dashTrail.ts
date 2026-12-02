import {
    type Camera,
    Color,
    Group,
    Mesh,
    MeshBasicMaterial,
    OrthographicCamera,
    PlaneGeometry,
    Scene,
    ShaderMaterial,
    Vector2,
    Vector3,
    type WebGLRenderer,
    WebGLRenderTarget
} from "three"

import type MeepleCrowd from "../meeple/Meeple3D"
import { LEVEL_MEEPLE_SCALE, type Meeple } from "../meeple/Meeple3D"

/**
 * Height of the middle of the streak over the floor, about where the weight of a meeple is, and half its width, in meeple
 * units. It covers about 40% of the height of the meeple, so that it reads as one stroke along the dash.
 */
const STREAK_HEIGHT = 0.5
const STREAK_HALF_WIDTH = 0.24

/**
 * How far behind the middle of the hero the streak ends in meeple units, so that it doesn't run through them
 */
const STREAK_GAP = 0.2

/**
 * Where along the dash the outlines of the hero stay behind, from 0 at its start to 1 at its end, how visible they are,
 * and when they start fading as a share of FADE, each for GHOST_FADE of it. The oldest one goes first, so that the
 * trail fades from its end.
 */
const GHOSTS = [0, 0.45]
const GHOST_OPACITY = [0.45, 0.7]
const GHOST_FADE_START = [0, 0.4]
const GHOST_FADE = 0.6

/**
 * How far the outline is cut out of itself in the direction of the dash, in meeple units, which is how thick it gets
 * where it faces that way
 */
const GHOST_CUT = 0.11

/**
 * Height of the middle of the shape of the hero over the floor and half the size of the square it is drawn into, in
 * meeple units, which holds the tallest meeple with curly hair
 */
const MASK_HEIGHT = 0.65
const MASK_HALF_SIZE = 0.8

/**
 * Pixels on a side of the shape of the hero
 */
const MASK_PIXELS = 256

/**
 * Seconds the streak and the outlines take to fade once the dash is over. Until then, they stay as they are.
 */
const FADE = 0.3

/**
 * Shortest dash in world units that shows
 */
const MIN_LENGTH = 0.01

const COLOR = new Color("#fff4d8")


const STREAK_VERTEX = /* glsl */ `
uniform vec3 tail;
uniform vec3 head;
uniform float halfWidth;

varying vec2 vSpot;

void main()
{
    // a ribbon from the tail to the head that always faces the camera
    vec4 from = viewMatrix * vec4(tail, 1.0);
    vec4 to = viewMatrix * vec4(head, 1.0);
    vec2 along = to.xy - from.xy;
    float size = length(along);
    vec2 direction = size > 1e-4 ? along / size : vec2(1.0, 0.0);
    float u = position.x + 0.5;
    vec4 point = mix(from, to, u);
    point.xy += vec2(-direction.y, direction.x) * position.y * halfWidth;
    vSpot = vec2(u, position.y);
    gl_Position = projectionMatrix * point;
}
`

const STREAK_FRAGMENT = /* glsl */ `
uniform vec3 color;
uniform float opacity;

varying vec2 vSpot;

float line(float v, float center, float halfWidth)
{
    float soft = fwidth(v);
    return 1.0 - smoothstep(halfWidth - soft, halfWidth + soft, abs(v - center));
}

float span(float u, float from, float to)
{
    return smoothstep(from, from + 0.12, u) * (1.0 - smoothstep(to - 0.06, to, u));
}

void main()
{
    float u = vSpot.x, v = vSpot.y;

    // one fat line, a thin point at the tail and full at the head, brighter in the middle
    float bandWidth = mix(0.08, 0.5, smoothstep(0.0, 1.0, u));
    float band = line(v, 0.0, bandWidth) * (0.55 + 0.45 * line(v, 0.0, bandWidth * 0.35));
    band *= span(u, 0.0, 1.0);

    // and two thinner lines close beside it, staggered
    float lines = line(v, 0.8, 0.07) * span(u, 0.2, 0.94)
        + line(v, -0.78, 0.055) * span(u, 0.4, 0.84);

    float alpha = max(band * 0.5, lines * 0.75) * opacity;
    if (alpha <= 0.0) discard;
    gl_FragColor = vec4(color, alpha);
}
`

const GHOST_VERTEX = /* glsl */ `
uniform vec3 base;
uniform float halfSize;

varying vec2 vUv;

void main()
{
    // faces the camera, like the shape of the hero was drawn from it
    vec4 point = viewMatrix * vec4(base, 1.0);
    point.xy += position.xy * 2.0 * halfSize;
    vUv = uv;
    gl_Position = projectionMatrix * point;
}
`

const GHOST_FRAGMENT = /* glsl */ `
uniform vec3 color;
uniform float opacity;
uniform sampler2D mask;
uniform vec2 cut;

varying vec2 vUv;

float inside(vec2 uv)
{
    return smoothstep(0.3, 0.7, texture2D(mask, uv).r);
}

void main()
{
    // the edge facing the dash: the shape without itself moved back against it
    float alpha = inside(vUv) * (1.0 - inside(vUv + cut)) * opacity;
    if (alpha <= 0.0) discard;
    gl_FragColor = vec4(color, alpha);
}
`

function createMaterial(vertexShader: string, fragmentShader: string, uniforms: Record<string, { value: unknown }>): ShaderMaterial
{
    return new ShaderMaterial({
        uniforms: { color: { value: COLOR }, opacity: { value: 1 }, ...uniforms },
        vertexShader,
        fragmentShader,
        transparent: true,
        depthWrite: false,
        toneMapped: false
    })
}


const forward = new Vector3()
const along = new Vector3()

/**
 * Shows a dash of the hero under control, which is over too quickly to see where it went: a bright streak along it, and
 * the outlines of the hero left behind on the way, only the edges that face where they dashed to.
 *
 * The outlines come from the shape of the hero as the camera sees it when the dash starts, body, head and hair, drawn
 * into a mask once.
 */
export default class DashTrail
{
    readonly group = new Group()

    private readonly streak: Mesh<PlaneGeometry, ShaderMaterial>
    private readonly ghosts: Mesh<PlaneGeometry, ShaderMaterial>[]

    private readonly mask = new WebGLRenderTarget(MASK_PIXELS, MASK_PIXELS)
    private readonly maskScene = new Scene()
    private readonly maskCamera: OrthographicCamera
    private readonly maskMaterial = new MeshBasicMaterial({ color: "#fff" })

    private readonly start = new Vector3()
    private readonly end = new Vector3()
    /** where the hero was in the frame before, as they have already moved on in the frame a dash starts */
    private readonly last = new Vector3()
    private dashing = false
    /** when the last dash ended in seconds */
    private endedAt = -Infinity

    constructor(private readonly renderer: WebGLRenderer)
    {
        const half = MASK_HALF_SIZE * LEVEL_MEEPLE_SCALE
        this.maskCamera = new OrthographicCamera(-half, half, half, -half, 0.01, 10)

        this.streak = new Mesh(new PlaneGeometry(1, 2), createMaterial(STREAK_VERTEX, STREAK_FRAGMENT, {
            tail: { value: new Vector3() },
            head: { value: new Vector3() },
            halfWidth: { value: STREAK_HALF_WIDTH * LEVEL_MEEPLE_SCALE }
        }))
        const quad = new PlaneGeometry(1, 1)
        this.ghosts = GHOSTS.map(() => new Mesh(quad, createMaterial(GHOST_VERTEX, GHOST_FRAGMENT, {
            base: { value: new Vector3() },
            halfSize: { value: half },
            mask: { value: this.mask.texture },
            cut: { value: new Vector2() }
        })))
        for (const mesh of [this.streak, ...this.ghosts])
        {
            // the vertex shaders place them
            mesh.frustumCulled = false
            mesh.visible = false
        }
        this.group.add(...this.ghosts, this.streak)
    }

    /**
     * Follows the hero
     *
     * @param crowd     the crowd the hero is in, updated for this frame
     * @param hero      the meeple of the hero
     * @param dashing   whether they dash right now
     * @param camera    the camera the level is seen with
     * @param time      time in seconds
     */
    update(crowd: MeepleCrowd, hero: Meeple, dashing: boolean, camera: Camera, time: number): void
    {
        const { start, end, streak, ghosts } = this
        const { position } = hero
        if (dashing && !this.dashing)
        {
            start.copy(this.last)
            this.drawMask(crowd, hero, camera)
        }
        if (dashing || this.dashing)
        {
            // the frame a dash ends in still moves on from it
            end.copy(position)
        }
        if (!dashing && this.dashing)
        {
            this.endedAt = time
        }
        this.dashing = dashing
        this.last.copy(position)

        const share = dashing ? 0 : (time - this.endedAt) / FADE
        const dx = end.x - start.x, dz = end.z - start.z
        const length = Math.hypot(dx, dz)
        const visible = share < 1 && length > MIN_LENGTH
        streak.visible = visible
        for (const ghost of ghosts)
        {
            ghost.visible = visible
        }
        if (!visible)
        {
            return
        }

        const fade = 1 - share
        const x = dx / length, z = dz / length
        const height = STREAK_HEIGHT * LEVEL_MEEPLE_SCALE
        const gap = Math.min(length, STREAK_GAP * LEVEL_MEEPLE_SCALE)
        const { uniforms } = streak.material
        uniforms.tail.value.set(start.x, start.y + height, start.z)
        uniforms.head.value.set(end.x - x * gap, end.y + height, end.z - z * gap)
        uniforms.opacity.value = fade
        // the dash as it shows on the screen, in the texture coordinates of the mask
        along.set(x, 0, z).transformDirection(camera.matrixWorldInverse)
        const across = Math.hypot(along.x, along.y)
        const cut = across > 1e-4 ? GHOST_CUT / (2 * MASK_HALF_SIZE * across) : 0
        ghosts.forEach(({ material: { uniforms } }, i) => {
            uniforms.base.value.lerpVectors(start, end, GHOSTS[i]).y += MASK_HEIGHT * LEVEL_MEEPLE_SCALE
            uniforms.cut.value.set(along.x * cut, along.y * cut)
            uniforms.opacity.value = GHOST_OPACITY[i] * Math.min(1, Math.max(0, 1 - (share - GHOST_FADE_START[i]) / GHOST_FADE))
        })
    }

    /**
     * Draws the shape of the hero as the camera sees it into the mask, with them in the middle
     */
    private drawMask(crowd: MeepleCrowd, hero: Meeple, camera: Camera): void
    {
        const { renderer, mask, maskScene, maskCamera } = this
        maskScene.clear()
        maskScene.add(...crowd.posedParts(hero, this.maskMaterial))

        // the same view as the camera, without its perspective
        camera.getWorldDirection(forward)
        maskCamera.position.copy(hero.position)
        maskCamera.position.y += MASK_HEIGHT * LEVEL_MEEPLE_SCALE
        maskCamera.position.addScaledVector(forward, -1)
        maskCamera.quaternion.copy(camera.quaternion)
        maskCamera.updateMatrixWorld()

        const target = renderer.getRenderTarget()
        const clearColor = renderer.getClearColor(new Color())
        const clearAlpha = renderer.getClearAlpha()
        renderer.setRenderTarget(mask)
        renderer.setClearColor(0x000000, 1)
        renderer.clear()
        renderer.render(maskScene, maskCamera)
        renderer.setRenderTarget(target)
        renderer.setClearColor(clearColor, clearAlpha)
    }
}
