import { assert, describe, it } from "vitest"

import { createCampaign, overworld } from "../../src/game/campaign"
import { DEED_XP } from "../../src/game/campaignLevel"
import { enterLevel, hasArrived, startJob } from "../../src/game/heroes"
import { createLevelEnvironment } from "../../src/game/levelEnvironment"
import { advanceDay } from "../../src/game/missions"


/**
 * Returns a campaign with a hero inside the level at "1/0", and an environment for that level that counts what it did
 */
function inside()
{
    const campaign = createCampaign(9)
    overworld(campaign).patches["1/0"] = { q: 1, r: 0, kind: "DUNGEON", state: "discovered", parent: "0/0" }
    const hero = campaign.heroes[0]
    startJob(campaign, hero.id, "1/0")
    while (!hasArrived(campaign, campaign.jobs[0]))
    {
        advanceDay(campaign)
    }
    enterLevel(campaign, hero.id)
    const counts = { saves: 0, changes: 0, reports: [] as string[] }
    const environment = createLevelEnvironment(campaign, "1/0", {
        save: () => counts.saves++,
        changed: () => counts.changes++,
        report: line => counts.reports.push(line)
    })
    return { campaign, hero, job: campaign.jobs[0], environment, counts }
}


describe("Level environment", () => {

    it("gives the gold a hero loots to them and takes what they pay", () => {

        const { hero, job, environment, counts } = inside()
        environment.looted(hero.id, 30)
        environment.looted(hero.id, 0)
        environment.pay(hero.id, 12)
        assert.strictEqual(job.gold, 18)
        assert.strictEqual(environment.gold(hero.id), 18)
        assert.strictEqual(counts.changes, 3)
    })

    it("keeps where the hero is and how hurt they are", () => {

        const { hero, job, environment, counts } = inside()
        environment.moved(hero.id, 17)
        environment.hpChanged(hero.id, 3)
        assert.strictEqual(job.face, 17)
        assert.strictEqual(job.hp, 3)
        assert.strictEqual(counts.saves, 1)
        assert.strictEqual(counts.changes, 1)
    })

    it("keeps the facts by the patch of the level", () => {

        const { campaign, environment } = inside()
        environment.factsChanged(["metStranger"])
        assert.deepEqual(campaign.facts?.["1/0"], ["metStranger"])
    })

    it("learns a concept once", () => {

        const { environment, counts } = inside()
        assert(!environment.knows("water"))
        environment.learn("water")
        environment.learn("water")
        assert(environment.knows("water"))
        assert.strictEqual(counts.saves, 1)
    })

    it("gains experience for deeds", () => {

        const { campaign, environment } = inside()
        const before = campaign.xp
        environment.achieve("kill")
        assert.strictEqual(campaign.xp, before + DEED_XP.kill)
    })

    it("reports gear a hero finds", () => {

        const { hero, environment, counts } = inside()
        const daggers = () => hero.gear.reduce((sum, { kind, count }) => kind === "dagger" ? sum + count : sum, 0)
        const had = daggers()
        environment.findGear(hero.id, { kind: "dagger", count: 1 })
        assert.strictEqual(daggers(), had + 1)
        assert.strictEqual(counts.reports.length, 1)
        assert.match(counts.reports[0], new RegExp("^" + hero.name + " found a "))
    })
})
