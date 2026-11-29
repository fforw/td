import { type Campaign, type Explorer, type Hero, type Job, type Mission, overworld } from "./campaign"
import { campaignLevel, levelXp } from "./campaignLevel"
import { jobStatus, kindLabel, missionResult } from "./campaignText"
import { el, present } from "./dom"
import { renderGauge } from "./gauge"
import { isThrown } from "./gear"
import { currentGear, hasArrived, hasFallen } from "./heroes"
import type LevelScene from "./levelScene"
import type Portraits from "./portraits"
import { headImage } from "./portraits"
import { exportSave, importSave } from "./storage"

/**
 * Most report lines and notices shown
 */
const MAX_REPORTS = 5
const MAX_NOTICES = 3

/**
 * What the buttons of the HUD have the game do
 */
export interface HudActions
{
    endDay(): void
    /** opens or closes the map, which is the map of the level while the view is in one */
    toggleMap(): void
    openOptions(): void
    /** starts over with a campaign from a file */
    importCampaign(campaign: Campaign): void
    /** has the view follow an explorer or hero, null for the castle */
    follow(id: number | null): void
    /** closes the map and follows */
    goTo(id: number | null): void
    /** has a hero walk out of the level they are in */
    leave(heroId: number): void
    /** has a hero who got to the target of their job go in */
    enter(job: Job): void
    /** has a hero who got to the target of their job walk back */
    sendHome(job: Job): void
    /** shows what changed in the HUD itself */
    render(): void
}

/**
 * What the HUD shows besides the campaign
 */
export interface HudState
{
    campaign: Campaign
    /** id of the explorer or hero the view follows, null for the castle */
    following: number | null
    /** mission just finished by the explorer the view follows */
    finished: Mission | null
    /** a hero is in the middle of a fight, which holds the days */
    fighting: boolean
    /** job of the hero the view is with in a level */
    viewedJob: Job | undefined
    /** the level last looked at, with the key of its patch */
    level: Pick<LevelScene, "nearExit" | "inFight" | "spent" | "gearOut"> | null
    levelTarget: string | null
    /** there is a 3D view, which it takes to follow someone or walk out of a level */
    has3d: boolean
}

/**
 * The parts of the game page over the 3D view: the bar on top, the gauge of the hero in a level, the missions and reports
 * in a corner and the notices. They are small, so every change renders them all again.
 */
export default class Hud
{
    readonly bar = el("div", { className: "hud" })
    /** the lower left corner while the view is with a hero in a level */
    readonly gauge = el("div", { className: "gauge", hidden: true })
    readonly info = el("div", { className: "info" })
    readonly notices = el("div", { className: "notices" })

    private reports: string[] = []
    /** what happened out of sight and hasn't been dismissed */
    private news: string[] = []

    constructor(private readonly portraits: Portraits, private readonly actions: HudActions)
    {
    }

    /**
     * Adds a line to the reports
     */
    report(day: number, line: string): void
    {
        this.reports.unshift("Day " + day + ": " + line)
        this.reports.length = Math.min(this.reports.length, MAX_REPORTS)
    }

    /**
     * Adds a notice of something that happened out of sight, which stays until dismissed
     */
    tell(line: string): void
    {
        this.news.unshift(line)
        this.news.length = Math.min(this.news.length, MAX_NOTICES)
    }

    /**
     * Forgets the reports and notices, for another campaign
     */
    clear(): void
    {
        this.reports = []
        this.news = []
    }

    render(state: HudState): void
    {
        this.bar.replaceChildren(...present(this.renderBar(state)))
        this.updateGauge(state)
        // in a level only the missions stay, to switch between heroes without the reports covering the dungeon
        const reports = state.viewedJob ? null : this.renderReports()
        this.info.replaceChildren(...present([this.renderMissions(state), reports]))
        this.info.hidden = this.info.childElementCount === 0
        this.notices.replaceChildren(...present([this.renderFollowed(state), ...this.renderArrivals(state), ...this.renderNews()]))
    }

    private renderBar({ campaign, following, fighting }: HudState): (HTMLElement | false)[]
    {
        const { actions } = this
        return [
            el("span", { className: "castle" }, campaign.subtitle),
            el("span", { className: "day" }, "Day " + campaign.day),
            el("span", { className: "gold", title: "Gold" }, "🪙 " + campaign.gold),
            el("span", {
                className: "campaign-level",
                title: "Campaign level, with " + campaign.xp + " of " + levelXp(campaignLevel(campaign.xp) + 1) + " experience for the next"
            }, "⭐ " + campaignLevel(campaign.xp)),
            el("button", {
                type: "button",
                className: "end-day",
                // whoever the view follows sets the pace of the days
                disabled: following !== null || fighting,
                title: fighting ? "Not in the middle of a fight" : "",
                onclick: () => actions.endDay()
            }, "End day"),
            el("button", {
                type: "button",
                className: "pad-start",
                onclick: () => actions.toggleMap()
            }, "🗺️ Map"),
            __DEV && el("span", { className: "dev" },
                el("button", { type: "button", onclick: () => exportSave(campaign) }, "Export"),
                el("button", {
                    type: "button",
                    onclick: () => importSave().then(loaded => actions.importCampaign(loaded), e => alert(e.message))
                }, "Import")
            ),
            el("button", { type: "button", className: "options", title: "Options", onclick: () => actions.openOptions() }, "⚙️")
        ]
    }

    /**
     * Shows the hit points and gear of the hero the view is with in a level, along with the campaign level
     */
    private updateGauge({ campaign, viewedJob, level }: HudState): void
    {
        const { gauge } = this
        gauge.hidden = !viewedJob
        if (!viewedJob)
        {
            return
        }
        const hero = campaign.heroes.find(h => h.id === viewedJob.heroId)!
        const reached = campaignLevel(campaign.xp)
        const from = levelXp(reached)
        gauge.replaceChildren(...renderGauge({
            level: reached,
            xpGained: campaign.xp - from,
            xpNeeded: levelXp(reached + 1) - from,
            hp: viewedJob.hp ?? hero.character.stats.hp,
            maxHp: hero.character.stats.hp,
            gear: hero.gear.map(piece => ({ piece, left: piece.count - (isThrown(piece.kind) ? level?.gearOut(hero.id, piece.kind) ?? 0 : 0) })),
            currentGear: currentGear(hero)
        }))
    }

    /**
     * Returns the orders for a hero who got to the target of their job
     */
    private renderOrders({ campaign, level, has3d }: HudState, job: Job): HTMLElement[]
    {
        const { actions } = this
        if (hasFallen(job))
        {
            return []
        }
        if (job.inside)
        {
            // without a 3D view there is no walking to an exit
            return !has3d || level?.nearExit(job.heroId)
                ? [el("button", { type: "button", className: "enter", onclick: () => actions.leave(job.heroId) }, "Leave")]
                : []
        }
        return [
            el("button", { type: "button", className: "enter", onclick: () => actions.enter(job) }, "Enter"),
            el("button", { type: "button", onclick: () => actions.sendHome(job) }, "Return to " + campaign.castleName)
        ]
    }

    /**
     * Returns a line of the mission list, which binds the view to whoever it is about
     */
    private renderTarget({ campaign, following, has3d }: HudState, text: string, id: number | null, canFollow: boolean, who?: Explorer | Hero): HTMLElement
    {
        const active = following === id
        const head = who ? headImage(this.portraits, campaign.seed, who) : null
        return has3d && canFollow
            ? el("button", {
                type: "button",
                className: "view-target" + (active ? " active" : ""),
                title: active ? "The view is here" : "Go there",
                onclick: () => this.actions.goTo(id)
            }, head, text)
            : el("div", {}, head, text)
    }

    private renderMissions(state: HudState): HTMLElement | null
    {
        const { campaign, following, has3d } = state
        if (campaign.missions.length === 0 && campaign.jobs.length === 0 && following === null)
        {
            return null
        }
        return el("section", { className: "missions" },
            el("h3", {}, "Missions"),
            has3d && this.renderTarget(state, "🏰 " + campaign.castleName, null, true),
            ...campaign.missions.map(({ explorer, target, endDay, way }) => this.renderTarget(
                state,
                "🧭 " + explorer.name + " → " + target + ", gets there in " + (endDay - campaign.day) + "d",
                explorer.id,
                !!way,
                explorer
            )),
            ...campaign.jobs.map(job => {
                const hero = campaign.heroes.find(h => h.id === job.heroId)!
                return this.renderTarget(
                    state,
                    "🛡️ " + hero.name + " → " + (job.returning ? campaign.castleName : job.target) + ", " + jobStatus(campaign, job),
                    job.heroId,
                    !!job.way || !!job.inside,
                    hero
                )
            })
        )
    }

    /**
     * Returns what there is to say about the journey the view follows, and the order to enter once the hero is there
     */
    private renderFollowed(state: HudState): HTMLElement | null
    {
        const { campaign, following, finished, level, levelTarget } = state
        if (finished)
        {
            return el("div", { className: "notice followed" }, "🧭 " + missionResult(campaign, finished))
        }
        const mission = campaign.missions.find(m => m.explorer.id === following)
        if (mission)
        {
            return el("div", { className: "notice followed" },
                "🧭 " + mission.explorer.name + " → " + mission.target + ", gets there in " + (mission.endDay - campaign.day) + "d"
            )
        }
        const job = campaign.jobs.find(j => j.heroId === following)
        if (!job)
        {
            return null
        }
        const { name } = campaign.heroes.find(h => h.id === job.heroId)!
        const place = kindLabel(overworld(campaign).patches[job.target].kind)
        const spent = job.inside && levelTarget === job.target && level?.spent()
        return hasArrived(campaign, job)
            ? el("div", { className: "notice followed" },
                "🛡️ " + name + (hasFallen(job) ? " lies fallen in " : job.inside ? " is in " : " is at ") + place,
                ...spent ? [el("span", { className: "spent" }, "⚠️ All explored, no treasure left")] : [],
                ...this.renderOrders(state, job)
            )
            : el("div", { className: "notice followed" },
                "🛡️ " + name + " → " + (job.returning ? "🏰 " + campaign.castleName : place) + ", " + jobStatus(campaign, job)
            )
    }

    /**
     * Returns the notices of heroes waiting to enter out of sight, which stay until someone goes there
     */
    private renderArrivals(state: HudState): HTMLElement[]
    {
        const { campaign, following, level, has3d } = state
        return campaign.jobs
            .filter(job => hasArrived(campaign, job) && job.heroId !== following)
            .map(job => {
                const { name } = campaign.heroes.find(h => h.id === job.heroId)!
                const where = hasFallen(job) ? " lies fallen in "
                    : job.inside ? level?.inFight(job.heroId) ? " is fighting in " : " is in " : " is at "
                const text = "🛡️ " + name + where + kindLabel(overworld(campaign).patches[job.target].kind)
                return el("div", { className: "notice" },
                    text,
                    ...has3d && (job.way || job.inside)
                        ? [el("button", { type: "button", onclick: () => this.actions.follow(job.heroId) }, "Go there")]
                        : this.renderOrders(state, job)
                )
            })
    }

    private renderNews(): HTMLElement[]
    {
        return this.news.map(line => el("div", { className: "notice" },
            line,
            el("button", {
                type: "button",
                className: "dismiss",
                title: "Dismiss",
                onclick: () => {
                    this.news = this.news.filter(other => other !== line)
                    this.actions.render()
                }
            }, "✕")
        ))
    }

    private renderReports(): HTMLElement | null
    {
        if (this.reports.length === 0)
        {
            return null
        }
        return el("section", { className: "reports" },
            el("h3", {}, "Reports"),
            ...this.reports.map(line => el("div", {}, line))
        )
    }
}
