import {
    DirectionalLight,
    HemisphereLight,
    type Material,
    type Mesh,
    PerspectiveCamera,
    Scene,
    Vector3,
    WebGLRenderer
} from "three"
import { patchSeed, rng, withSeed } from "../math/random"
import { randomLook } from "../meeple/look"
import MeepleCrowd, { headHeight, MEEPLE_MODELS, MEEPLE_SCALE, type MeepleLook } from "../meeple/Meeple3D"
import { HEAD_RADIUS } from "../meeple/meepleParts"
import { loadModels } from "../render/scene3d"
import { el } from "./dom"

/*
 * Portraits of meeples rendered offscreen into images: head and shoulders on their height gradient, and small floating
 * heads
 */

/**
 * Size of the portrait images in pixels
 */
const SIZE = 192

/**
 * Head turns a portrait shows: half left, frontal, half right
 */
const FACINGS = [-Math.PI / 4, 0, Math.PI / 4]

const FOV = 24

/**
 * Distance of the camera from the head and how far above the head center it looks, in world units. Frames the head
 * a bit below the middle, with room for the hair, and the upper part of the body.
 */
const DISTANCE = 0.72
const LOOK_ABOVE = 0.01

/**
 * Size of the images of floating heads in pixels and the distance of their camera, which gets closer as there is nothing
 * but the head and hair to show
 */
const HEAD_SIZE = 96
const HEAD_DISTANCE = 0.62

/**
 * Colors of the background gradient at the feet and at the top of the head of the tallest meeple. The portraits only
 * show the upper part of it, which sits lower behind smaller meeples.
 */
const GRADIENT_LOW = "#303030"
const GRADIENT_HIGH = "#e4e4e4"

/**
 * Color and width in pixels of the line marking the top of the tallest meeple
 */
const MARK_COLOR = "#303030"
const MARK_WIDTH = 3.5

/**
 * Mixed into the campaign seed for the looks of explorers
 */
const LOOK_SALT = 0x100c


export interface Sitter
{
    look: MeepleLook
    /** rotation of the meeple around the y axis, 0 faces the camera */
    facing: number
}


/**
 * Returns the look and the head turn of an explorer or hero. Both follow from the seed and the id, so they don't
 * need to be saved.
 */
export function meepleSitter(seed: number, id: number): Sitter
{
    return withSeed(patchSeed(seed ^ LOOK_SALT, id, 0), () => ({
        look: randomLook(),
        facing: FACINGS[rng.nextInt(0, FACINGS.length - 1)]
    }))
}


/**
 * Returns the y pixel of a point at the given height on the meeple's axis
 */
function screenY(camera: PerspectiveCamera, y: number): number
{
    return (1 - new Vector3(0, y, 0).project(camera).y) / 2 * SIZE
}


/**
 * Puts the rendered meeple onto the height gradient. The gradient stands behind the meeple in the scene, from the feet
 * to the top of the head of a meeple of height 1, which a dark line marks. The shot is taken at the real head height,
 * so it shows how tall the meeple is: the tallest meeple's head reaches the line at the light end, smaller ones stay
 * lower and darker.
 */
function withBackground(rendered: HTMLCanvasElement, camera: PerspectiveCamera, look: MeepleLook): string
{
    const canvas = document.createElement("canvas")
    canvas.width = canvas.height = SIZE
    const ctx = canvas.getContext("2d")!

    const top = screenY(camera, headHeight({ ...look, height: 1 }) + HEAD_RADIUS * MEEPLE_SCALE)
    const gradient = ctx.createLinearGradient(0, top, 0, screenY(camera, 0))
    gradient.addColorStop(0, GRADIENT_HIGH)
    gradient.addColorStop(1, GRADIENT_LOW)
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, SIZE, SIZE)

    // a line at the top of the tallest meeple's head, the mark smaller meeples stay below
    ctx.fillStyle = MARK_COLOR
    ctx.fillRect(0, top - MARK_WIDTH / 2, SIZE, MARK_WIDTH)

    ctx.drawImage(rendered, 0, 0)
    return canvas.toDataURL()
}


/**
 * Renders portraits on demand and keeps them by key. Rendering waits for the meeple models; onReady is called
 * whenever a portrait has been added.
 */
export default class Portraits
{
    private readonly images = new Map<string, string | null>()
    private readonly models = loadModels(MEEPLE_MODELS)
    private renderer: WebGLRenderer | null = null
    private failed = false

    constructor(private readonly onReady: () => void)
    {
    }

    /**
     * Returns the portrait as image url, null while it is being rendered or where there is no WebGL
     */
    get(key: string, sitter: () => Sitter, headOnly = false): string | null
    {
        if (!this.images.has(key))
        {
            this.images.set(key, null)
            this.models.then(() => {
                const image = this.render(sitter(), headOnly)
                if (image)
                {
                    this.images.set(key, image)
                    this.onReady()
                }
            })
        }
        return this.images.get(key)!
    }

    /**
     * Returns the small floating head as image url with a transparent background, null while it is being rendered or where
     * there is no WebGL
     */
    getHead(key: string, sitter: () => Sitter): string | null
    {
        return this.get(key + "/head", sitter, true)
    }

    private render({ look, facing }: Sitter, headOnly: boolean): string | null
    {
        if (this.failed)
        {
            return null
        }
        if (!this.renderer)
        {
            try
            {
                this.renderer = new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
                this.renderer.setClearColor(0x000000, 0)
            }
            catch (e)
            {
                console.error("No portraits", e)
                this.failed = true
                return null
            }
        }

        const size = headOnly ? HEAD_SIZE : SIZE
        this.renderer.setSize(size, size, false)

        const scene = new Scene()
        scene.add(new HemisphereLight("#dfefff", "#5c6e3c", 1.6))
        const light = new DirectionalLight("#fff4e0", 2)
        light.position.set(-1, 1.5, 2)
        scene.add(light)

        const head = headHeight(look)
        const camera = new PerspectiveCamera(FOV, 1, 0.01, 10)
        camera.position.set(0, head, headOnly ? HEAD_DISTANCE : DISTANCE)
        camera.lookAt(new Vector3(0, head + LOOK_ABOVE, 0))

        // no items, and the head neither tilted nor leaning, since the camera is at head height
        const crowd = new MeepleCrowd(1)
        crowd.headTilt = 0
        crowd.add({ position: new Vector3(), facing, look, phase: 0, name: "", gait: 0.5 })
        crowd.update(camera, 0)
        if (headOnly)
        {
            crowd.hideBodies()
        }
        scene.add(crowd.group)

        this.renderer.render(scene, camera)
        const image = headOnly ? this.renderer.domElement.toDataURL() : withBackground(this.renderer.domElement, camera, look)

        crowd.group.traverse(obj => {
            const mesh = obj as Mesh
            if (mesh.isMesh)
            {
                mesh.geometry.dispose()
                ;([] as Material[]).concat(mesh.material).forEach(m => m.dispose())
            }
        })
        return image
    }
}


/**
 * Returns the portrait of a meeple of the campaign with the given seed, an empty frame until it is rendered
 */
export function portraitImage(portraits: Portraits, seed: number, { id, name }: { id: number, name: string }): HTMLElement
{
    const src = portraits.get(seed + "/" + id, () => meepleSitter(seed, id))
    return src
        ? el("img", { className: "portrait", src, alt: name })
        : el("span", { className: "portrait" })
}


/**
 * Returns the small floating head of a meeple of the campaign with the given seed, with their name to hover over
 */
export function headImage(portraits: Portraits, seed: number, { id, name }: { id: number, name: string }, className = "head"): HTMLElement
{
    const src = portraits.getHead(seed + "/" + id, () => meepleSitter(seed, id))
    return src
        ? el("img", { className, src, alt: name, title: name })
        : el("span", { className, title: name })
}
