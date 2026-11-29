import { type PerspectiveCamera, Plane, Raycaster, Vector2, Vector3 } from "three"
import { FIGURE_SCALE } from "../meeple/figureScale"
import type { PadInput } from "./gamepad"
import { type HeroOrders, NO_ORDERS } from "./heroControl"
import type { KeyInput } from "./keySteer"

/**
 * Closest the pointer gets to the hero in world units and still tells them where to look. Any closer, and the smallest
 * movement would spin them around.
 */
const POINTER_AIM_REACH = 0.15 * FIGURE_SCALE

/**
 * How far from the hero on the screen a direction of a stick or the keys points, in device coordinates of the height of
 * the view. It only needs to be far enough for a precise direction, and near enough to stay on the floor.
 */
const SCREEN_REACH = 0.1

const FLOOR = new Plane(new Vector3(0, 1, 0), 0)

const hit = new Vector3()
/** a direction on the floor, x for x and y for z */
const way = new Vector2()

/**
 * Turns what a controller or keyboard and mouse point at on the screen into orders for a hero on the floor of a level, as
 * seen by a tilted camera
 */
export default class ScreenOrders
{
    private readonly raycaster = new Raycaster()
    private readonly pointer = new Vector2()
    /** given out each time, as the hero follows them right away */
    private readonly orders: HeroOrders = { ...NO_ORDERS }

    /**
     * @param camera    the camera of the view
     * @param canvas    where the view is shown
     * @param heading   returns the angle around the up axis the camera looks from, see OrbitControls.getAzimuthalAngle()
     */
    constructor(
        private readonly camera: PerspectiveCamera,
        private readonly canvas: HTMLElement,
        private readonly heading: () => number
    )
    {
    }

    /**
     * Returns what a controller's input tells a hero to do, with the directions turned from the screen into the world
     */
    fromPad({ moveX, moveY, aimX, aimY, dash, attack, block, use }: PadInput, position: Vector3): HeroOrders
    {
        const { orders } = this
        this.moveOrders(moveX, moveY, position)
        this.stickAim(aimX, aimY, position)
        orders.dash = dash
        orders.attack = attack
        orders.block = block
        orders.use = use
        return orders
    }

    /**
     * Returns what keyboard and mouse tell a hero to do: to go where the keys point on the screen, and to look at the floor
     * under the pointer
     */
    fromKeys({ moveX, moveY, dash, attack, block, use, pointerX, pointerY }: KeyInput, position: Vector3): HeroOrders
    {
        const { orders } = this
        this.moveOrders(moveX, moveY, position)
        orders.aimX = 0
        orders.aimZ = 0
        if (pointerX !== null && pointerY !== null)
        {
            const rect = this.canvas.getBoundingClientRect()
            this.pointer.set(
                (pointerX - rect.left) / rect.width * 2 - 1,
                -(pointerY - rect.top) / rect.height * 2 + 1
            )
            this.raycaster.setFromCamera(this.pointer, this.camera)
            if (this.raycaster.ray.intersectPlane(FLOOR, hit))
            {
                const dx = hit.x - position.x
                const dz = hit.z - position.z
                if (Math.hypot(dx, dz) > POINTER_AIM_REACH)
                {
                    orders.aimX = dx
                    orders.aimZ = dz
                }
            }
        }
        orders.dash = dash
        orders.attack = attack
        orders.block = block
        orders.use = use
        return orders
    }

    /**
     * Sets where the orders tell to look, from the right stick pointing the way on the screen
     */
    private stickAim(aimX: number, aimY: number, position: Vector3): void
    {
        const { orders } = this
        orders.aimX = 0
        orders.aimZ = 0
        if (this.floorWay(aimX, aimY, position))
        {
            orders.aimX = way.x
            orders.aimZ = way.y
        }
    }

    /**
     * Sets where the orders tell to go, from a direction on the screen, as fast as the stick is pushed
     */
    private moveOrders(moveX: number, moveY: number, position: Vector3): void
    {
        const { orders } = this
        orders.moveX = 0
        orders.moveZ = 0
        if (this.floorWay(moveX, moveY, position))
        {
            const length = Math.hypot(moveX, moveY)
            orders.moveX = way.x * length
            orders.moveZ = way.y * length
        }
    }

    /**
     * Sets `way` to the direction on the floor that a direction on the screen points to from the given place: the floor
     * seen that way from it. The tilted view squashes depth, so that the same angle on the floor would go beside what
     * the stick or the keys point at.
     *
     * @param x         rightward on the screen
     * @param y         downward on the screen
     * @return whether there is a direction, false for none on the screen
     */
    private floorWay(x: number, y: number, position: Vector3): boolean
    {
        const length = Math.hypot(x, y)
        if (length === 0)
        {
            return false
        }
        const { camera } = this
        hit.copy(position).project(camera)
        const reach = SCREEN_REACH / length
        this.pointer.set(hit.x + x * reach / camera.aspect, hit.y - y * reach)
        this.raycaster.setFromCamera(this.pointer, camera)
        if (this.raycaster.ray.intersectPlane(FLOOR, hit))
        {
            way.set(hit.x - position.x, hit.z - position.z)
        }
        else
        {
            // above the horizon, so the way the camera faces will do
            const heading = this.heading()
            const cos = Math.cos(heading), sin = Math.sin(heading)
            way.set(x * cos + y * sin, -x * sin + y * cos)
        }
        way.normalize()
        return true
    }
}
