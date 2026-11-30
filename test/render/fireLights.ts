import { assert, describe, it } from "vitest"
import type { FireDrop } from "../../src/monster/fireRain"
import type { MovingLight } from "../../src/render/dungeonLighting"
import { addFireLights } from "../../src/render/fireLights"
import { FIRE_FADE } from "../../src/render/fireTiming"


function drop(x: number, age: number, cast: number): FireDrop
{
    return { x, z: 0, radius: 0.1, damage: 1, age, random: 0, cast }
}

function lightsOf(drops: FireDrop[]): MovingLight[]
{
    const out: MovingLight[] = []
    addFireLights(drops, out)
    return out
}


describe("addFireLights", () => {

    it("has no light before the fire strikes", () => {

        assert.lengthOf(lightsOf([drop(0, -0.5, 1), drop(1, -0.2, 1)]), 0)
    })

    it("gives one light per cast, near the drops that struck last", () => {

        const lights = lightsOf([
            drop(0, 0.6, 2), drop(1, 0.3, 2), drop(2, 0, 2),
            drop(10, 0, 3)
        ])
        assert.lengthOf(lights, 2)
        const [line, other] = lights[0].x < 5 ? lights : [lights[1], lights[0]]
        assert.isAbove(line.x, 1)
        assert.isBelow(line.x, 2)
        assert.equal(other.x, 10)
    })

    it("fades with the freshest drop and goes off before it is gone", () => {

        const fresh = lightsOf([drop(0, 0, 4)])[0].color.r
        const older = lightsOf([drop(0, FIRE_FADE / 4, 4)])[0].color.r
        assert.isBelow(older, fresh)
        assert.lengthOf(lightsOf([drop(0, FIRE_FADE * 0.9, 4)]), 0)
    })
})
