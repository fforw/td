import { assert, describe, it } from "vitest"

import { nearestOfKind, safeFaceNear } from "../../src/game/godFind"
import type { Monster, MonsterKind } from "../../src/monster/monsters"
import { MONSTER_TYPES, SPAWN_GROUPS, LIMITED_GROUPS } from "../../src/monster/spawns"


function monster(kind: MonsterKind, x: number, z: number): Monster
{
    return { kind, face: 0, x, z } as Monster
}


describe("MONSTER_TYPES", () => {
    it("has every kind of the groups once", () => {
        const kinds = new Set([...SPAWN_GROUPS, ...LIMITED_GROUPS].flatMap(({ members }) => members.map(({ kind }) => kind)))
        assert.sameMembers(MONSTER_TYPES.map(({ kind }) => kind), [...kinds])
    })
})

describe("nearestOfKind", () => {
    const [a, b] = MONSTER_TYPES.map(({ kind }) => kind)

    it("takes the closest of the kind", () => {
        const far = monster(a, 10, 0), near = monster(a, 3, 0), other = monster(b, 1, 0)
        assert.strictEqual(nearestOfKind([far, other, near], a, 0, 0), near)
    })

    it("gives null without one of the kind", () => {
        assert.isNull(nearestOfKind([monster(b, 1, 0)], a, 0, 0))
    })
})

describe("safeFaceNear", () => {
    // faces 0 to 9 in a row
    const row = (face: number) => [face - 1, face + 1].filter(next => next >= 0 && next < 10)

    it("takes the safe face with the fewest steps", () => {
        assert.strictEqual(safeFaceNear(5, row, face => face === 2 || face === 7 || face === 9), 7)
    })

    it("takes the start if it is safe", () => {
        assert.strictEqual(safeFaceNear(5, row, () => true), 5)
    })

    it("gives null if nothing it gets to is safe", () => {
        assert.isNull(safeFaceNear(5, face => face < 7 ? row(face) : [], face => face === 9))
    })
})
