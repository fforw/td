import { assert, describe, it } from "vitest"

import { createCampaign } from "../../src/game/campaign"
import { KEY_HINTS } from "../../src/game/keySteer"
import { keyHints, type Near, padPrompts } from "../../src/game/padPrompts"


const NOWHERE: Near = { chest: false, switch: false, stranger: false, exit: false }

function labels(view: Parameters<typeof padPrompts>[0]): string[]
{
    return padPrompts(view).map(({ label }) => label)
}


describe("Pad prompts", () => {

    it("offers what a steered hero is near, and the map only out of fights", () => {

        const hero = createCampaign(1).heroes[0]
        const near = labels({ kind: "steer", hero, near: { ...NOWHERE, stranger: true, exit: true }, fighting: false })
        assert.includeMembers(near, ["Move", "Aim", "Dash", "Talk", "Leave", "Light", "Map", "Options"])
        assert.notInclude(near, "Open")

        const fighting = labels({ kind: "steer", hero, near: NOWHERE, fighting: true })
        assert.notInclude(fighting, "Map")
        assert.notInclude(fighting, "Talk")
    })

    it("follows the beat of a scene", () => {

        assert.deepEqual(labels({ kind: "scene", beat: "trade" }), ["Choose", "Buy", "Leave", "Options"])
        assert.deepEqual(labels({ kind: "scene", beat: "say" }), ["Go on", "Options"])
        assert.deepEqual(labels({ kind: "scene", beat: undefined }), ["Options"])
    })

    it("lets the castle end the day and look around, but not the map over it", () => {

        const castle = labels({ kind: "view", following: false, fighting: false, has3d: true })
        assert.deepEqual(castle, ["Move", "Select", "Map", "End day", "Options", "Look", "Out", "In"])

        const map = labels({ kind: "map", following: false, fighting: false, has3d: true })
        assert.deepEqual(map, ["Move", "Select", "Close map", "End day", "Options"])
    })

    it("has whoever the view follows set the pace of the days", () => {

        const followed = labels({ kind: "view", following: true, fighting: false, has3d: false })
        assert.deepEqual(followed, ["Move", "Select", "To the castle", "Map", "Options"])
        assert.notInclude(labels({ kind: "view", following: false, fighting: true, has3d: false }), "End day")
    })

    it("names the key for gear by what the hero uses", () => {

        const hero = createCampaign(1).heroes[0]
        hero.gear = [{ kind: "dagger", count: 3 }]
        hero.currentGear = 0
        const hints = new Map(keyHints(hero))
        assert.strictEqual(hints.get(KEY_HINTS.use), "Throw")
        assert(!hints.has(KEY_HINTS.pick), "nothing to pick from one piece")

        hero.gear.push({ kind: "axe", count: 1 })
        assert.strictEqual(new Map(keyHints(hero)).get(KEY_HINTS.pick), "Gear")
    })
})
