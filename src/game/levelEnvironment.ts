import type { Campaign } from "./campaign"
import { campaignLevel, gainXp, monsterSkill } from "./campaignLevel"
import { addGear, gearName, spendGear } from "./gear"
import { carryGold, currentGear, loseGear } from "./heroes"
import type { LevelEnvironment } from "./levelScene"

/**
 * What the game page does when a level changed the campaign
 */
export interface CampaignUpdates
{
    /** stores the campaign, for changes the page shows anyway */
    save(): void
    /** stores the campaign and shows it as it is now */
    changed(): void
    /** adds a line to the reports of the day */
    report(line: string): void
}

/**
 * The part of a level's environment that is the campaign, which the page that shows the level completes with how it
 * reacts to heroes leaving or falling, to exits, scenes and exploring
 */
export type CampaignEnvironment = Omit<LevelEnvironment, "left" | "fell" | "exitNearChanged" | "sceneChanged" | "explored">

/**
 * Makes the campaign side of the environment of a level, anew for each level shown
 *
 * @param campaign  the campaign the level is part of
 * @param target    key of the patch the level is at
 * @param updates   what the page does about changes
 */
export function createLevelEnvironment(campaign: Campaign, target: string, { save, changed, report }: CampaignUpdates): CampaignEnvironment
{
    const jobOf = (id: number) => campaign.jobs.find(job => job.heroId === id)
    const heroOf = (id: number) => campaign.heroes.find(hero => hero.id === id)!
    return {
        moved: (id, face) => {
            const moved = jobOf(id)
            if (moved?.inside)
            {
                moved.face = face
                save()
            }
        },
        hpChanged: (id, hp) => {
            jobOf(id)!.hp = hp
            changed()
        },
        looted: (id, gold) => {
            if (gold > 0)
            {
                carryGold(campaign, id, gold)
            }
            changed()
        },
        factsChanged: facts => {
            (campaign.facts ??= {})[target] = facts
            save()
        },
        knows: concept => !!campaign.concepts?.includes(concept),
        learn: concept => {
            const concepts = campaign.concepts ??= []
            if (!concepts.includes(concept))
            {
                concepts.push(concept)
                save()
            }
        },
        monsterSkill: monsterSkill(campaignLevel(campaign.xp)),
        achieve: deed => {
            gainXp(campaign, deed)
            changed()
        },
        gold: id => jobOf(id)?.gold ?? 0,
        pay: (id, gold) => {
            const paying = jobOf(id)!
            paying.gold = (paying.gold ?? 0) - gold
            changed()
        },
        spendGear: (id, index) => {
            const hero = heroOf(id)
            hero.currentGear = spendGear(hero.gear, index, currentGear(hero))
            changed()
        },
        // comes while the view gets rendered, which shows it anyway
        loseGear: (id, kind, count) => {
            loseGear(heroOf(id), kind, count)
            save()
        },
        findGear: (id, gear) => {
            const hero = heroOf(id)
            addGear(hero.gear, gear)
            report(hero.name + " found " + gearName(gear).replace(/^1 /, "a ").toLowerCase())
            changed()
        },
        pickGear: (id, index) => {
            heroOf(id).currentGear = index
            changed()
        }
    }
}
